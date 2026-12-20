import { describe, expect, test } from 'bun:test';
import { BRIMHAVEN_SHIP_FARE, chooseTbwtInitialBank, onKaramjaIsland, SHILO_BANK, tbwtPotionGiven } from './tbwt-agility-potion';

// Journal lines from tbwt_journal.rs2, one component each.
const TIADECHE = '@dre@Tiadeche:| @dbl@He will only return to the village once he has caught a|@dre@Karambwan@dbl@.||';
const TAMAYU_HUNT = '@dre@Tamayu:| @dbl@He will only return to the village once he has slain @dre@Shaikahan@dbl@.| @dbl@He appears to be having difficulty in the hunt.||';

describe('tbwtPotionGiven', () => {
    test('a potion is still owed before Tamayu holds 4 doses', () => {
        expect(tbwtPotionGiven('Level 30 Cooking|Level 15 Agility|Level 5 Fishing|')).toBe(false);
        expect(tbwtPotionGiven(`${TIADECHE} ${TAMAYU_HUNT}`)).toBe(false);
        // tbwt_tamayu_slay_shaikahan (2) comes before the watched hunt (3), when he takes no potion yet.
        expect(tbwtPotionGiven('@dre@Tamayu:| @dbl@He will only return to the village once he has slain @dre@Shaikahan@dbl@.||')).toBe(false);
        expect(tbwtPotionGiven('')).toBeUndefined();
    });
    test('no potion once the journal shows his agility, his kill, his spear reward or the end', () => {
        // Live HaggisIron plan-66: the sweep gave the potion (MILESTONE tamayu), then the retry brewed another.
        expect(tbwtPotionGiven(`${TAMAYU_HUNT} @str@I have increased his agility to match the Shaikahan's.|`)).toBe(true);
        expect(tbwtPotionGiven('@str@Tamayu has given me a Karambwan poisoned rune spear|')).toBe(true);
        expect(tbwtPotionGiven('@str@Tamayu:| @str@He appears to be having difficulty in the hunt.|| @str@Tamayu has slain the Shaikahan!||')).toBe(true);
        expect(tbwtPotionGiven('@red@QUEST COMPLETE!')).toBe(true);
    });
});

describe('chooseTbwtInitialBank', () => {
    test('uses Shilo Village bank without sailing when stranded on Karamja with under 30 coins (s7 50682190233 after sweep totem)', () => {
        const afterTotem = { worldX: 2792, worldZ: 3183, level: 0 };
        expect(onKaramjaIsland(afterTotem)).toBe(true);
        const plan = chooseTbwtInitialBank(afterTotem, 0, true);
        expect(plan.sailToMainlandFirst).toBe(false);
        expect(plan.bank).toEqual(SHILO_BANK);
    });

    test('sails off Karamja to Ardougne North Bank when carrying the 30-coin ship fare', () => {
        const plan = chooseTbwtInitialBank({ worldX: 2792, worldZ: 3183, level: 0 }, BRIMHAVEN_SHIP_FARE, true);
        expect(plan.sailToMainlandFirst).toBe(true);
        expect(plan.bank).toEqual({ x: 2616, z: 3332, level: 0 });
    });

    test('fails clearly when on Karamja with under 30 coins and no Shilo Village access', () => {
        expect(() => chooseTbwtInitialBank({ worldX: 2792, worldZ: 3183, level: 0 }, 29, false)).toThrow(/need 30 coins.*Shilo Village/);
    });

    test('picks nearest mainland bank without sailing when already on the mainland', () => {
        expect(onKaramjaIsland({ worldX: 3201, worldZ: 3169, level: 0 })).toBe(false);
        const plan = chooseTbwtInitialBank({ worldX: 3201, worldZ: 3169, level: 0 }, 0, true);
        expect(plan.sailToMainlandFirst).toBe(false);
        expect(plan.bank).toEqual({ x: 3092, z: 3243, level: 0 });
    });
});

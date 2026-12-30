import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseJm2 } from '../../knowledge/src/jm2';
import { FALADOR_COOK_RANGE } from '../../../scripts/generated/quest-hero';
import { HERO_BLACKARM, HERO_JOURNAL_TITLE, HERO_RESUME_FARES, heroBlackArmPlan, heroBlackArmStage, heroResumeFares, heroResumeKitHeld, heroSarimAirs, inHeroMansion, heroTeleportBill } from '../src/quest/hero-resume';

const counts = (ids: number[]) => (id: number) => ids.filter(i => i === id).length;
// HaggisIron's pack and worn items when plan-39-heroes-quest stopped in the mansion (status file).
const LIVE = [995, 97, 307, 313, 1586, 1511, 590, 1588, 1590, 563, 556, 554, 329, 1165, 1125, 1077, 1580];

describe('heroBlackArmStage', () => {
    test('reads each Black Arm journal stage of hero_journal.rs2 as its %heroquest value', () => {
        const top = '@dre@Achietties@dbl@ will let me into the @dre@Heroes\' Guild@dbl@ if I can get:|';
        const katrine = '@str@I spoke to Katrine about the master thief\'s armband. She| @str@told me I can get one by stealing one of Pete\'s candlesticks.|';
        expect(heroBlackArmStage('@dbl@I can start this quest by speaking to @dre@Achietties@dbl@ at the|')).toBe(HERO_BLACKARM.notStarted);
        expect(heroBlackArmStage(`${top} @dre@Katrine@dbl@ (the leader of the @dre@Black Arm Gang@dbl@ in @dre@south-west|`)).toBe(1);
        expect(heroBlackArmStage(`${top} ${katrine} @dbl@I should say the password she gave me at @dbl@the @dre@Black|`)).toBe(7);
        expect(heroBlackArmStage(`${top} ${katrine} @dbl@I should speak to other gang members in the hideout for`)).toBe(8);
        expect(heroBlackArmStage(`${top} ${katrine} @dbl@I need to disguise myself as @dre@Hartigen the Black Knight@dbl@ in|`)).toBe(9);
        expect(heroBlackArmStage(`${top} ${katrine} @dbl@Now I need to present myself to @dre@Grip@dbl@, the head guard.`)).toBe(10);
        expect(heroBlackArmStage(`${top} ${katrine} @dbl@I can move around the hideout, but now I need @dre@Grip's key|`)).toBe(HERO_BLACKARM.papersGiven);
        expect(heroBlackArmStage(`${top} @str@With the help of a Phoenix Gang member who killed Grip| @dbl@After rewarding the player who assisted me, I should take|`)).toBe(12);
        expect(heroBlackArmStage(`${top} ${katrine} @str@I gave Scarface Pete's candlestick to Katrine, and in|`)).toBe(13);
        expect(heroBlackArmStage('... @dre@QUEST COMPLETE!')).toBe(HERO_BLACKARM.complete);
    });

    // hero_journal.rs2 of content 1567ee552. The item lines stay above the lines of the gang until the armband is held.
    test('reads each Black Arm stage of the journal with the item lines', () => {
        const items = "@dre@Achietties@dbl@ will let me into the @dre@Heroes' Guild@dbl@ if I can get:|@dbl@An @dre@Entranan Firebird Feather@dbl@ - I should check on @dre@Entrana|@dbl@A @dre@cooked lava eel@dbl@ - I should speak to a @dre@fishing expert|@dbl@A @dre@Master Thieves Armband@dbl@ - the @dre@Black Arm Gang can|@dre@help me|";
        const spoke = "@str@I spoke to Katrine about the Master Thieves Armband.|", steal = "@dbl@She told me I can get one by stealing @dre@Pete's Candlestick|";
        const hq = '@str@I managed to pass myself off as Hartigen and enter the HQ.|', password = '@str@I used the Black Arm password to enter the Brimhaven HQ.|';
        const grip = '@str@With the help of a rival gang member who killed Grip for me,|@str@I grabbed the Candlestick from the Treasure Room.|';
        const stages: [string, number][] = [
            [items, 1],
            [`${items}${spoke}${steal}@dbl@I should use the password she gave me at @dre@Brimhaven|`, 7],
            [`${items}${spoke}${steal}${password}@dbl@I should speak to other gang members here for help|`, 8],
            [`${items}${spoke}${steal}${password}@dbl@I need to disguise myself as @dre@Hartigen the Black Knight@dbl@ in|@dbl@order to get inside @dre@Scarface Pete's hideout`, 9],
            [`${items}${spoke}${steal}${hq}@dbl@Now I need to find out how to get into the @dre@Treasure Room`, 10],
            [`${items}${spoke}${steal}${hq}@dbl@I can move around the hideout, but now I need Grips keys|@dbl@to get into the treasure room and get the candlesticks.|`, 11],
            [`${items}${spoke}${hq}${grip}@dbl@After @dre@rewarding the other player@dbl@ I should take this|@dbl@candlestick back to @dre@Katrine`, 12],
            [`${items}${spoke}${hq}${grip}@str@I gave Scarface Pete's candlestick to Katrine and in reward|`, 13],
            ['@str@A Master Thieves Armband - I now have one on me!|@dbl@Now that I have @dre@all required items@dbl@, I should go and speak to|', 13],
        ];
        expect(stages.map(([body]) => heroBlackArmStage(body))).toEqual(stages.map(([, stage]) => stage));
        expect(heroBlackArmStage(items.replace('Black Arm Gang can|@dre@help me', 'Phoenix Gang can help me'))).toBe(-1);
    });

    test('the Phoenix side is -1 and other text is unread', () => {
        expect(heroBlackArmStage('@dbl@I worked with the @dre@Phoenix Gang@dbl@ when I was searching for the|')).toBe(-1);
        expect(heroBlackArmStage('@str@I spoke to Straven about the Master Thieves Armband.| @dbl@As soon as they have given me my @dre@candlestick')).toBe(-1);
        expect(heroBlackArmStage('unrelated journal text')).toBeUndefined();
    });
});

describe('heroBlackArmPlan', () => {
    test('a new run plays every part', () => {
        expect(Object.values(heroBlackArmPlan(0, counts([1165, 1125, 1077, 307, 97]))).every(Boolean)).toBe(true);
    });

    test('the live stop (%heroquest 11, Grip\'s keys, ice gloves worn) goes on at the treasure room without Grip', () => {
        const plan = heroBlackArmPlan(HERO_BLACKARM.papersGiven, counts(LIVE));
        expect(plan).toEqual({
            start: false, katrine: false, iceQueen: false, hideout: false, garv: false, grip: false, gripKill: false,
            treasure: true, armband: true, gerrant: true, entrana: true, eel: true, finish: true,
        });
    });

    test('at %heroquest 11 without Grip\'s keys, Grip dies again; the chest, the armband and the eel items skip their parts', () => {
        expect(heroBlackArmPlan(11, counts(LIVE.filter(id => id !== 1588))).gripKill).toBe(true);
        expect(heroBlackArmPlan(12, counts([1577])).treasure).toBe(false);
        // A death took both candlesticks: the chest gives them again (brimhaven_scarface_mansion.rs2 opencandlechest).
        expect(heroBlackArmPlan(12, counts([1588])).treasure).toBe(true);
        expect(heroBlackArmPlan(12, counts([])).gripKill).toBe(true);
        expect(heroBlackArmPlan(12, counts([])).armband).toBe(true);
        expect(heroBlackArmPlan(13, counts([1579])).armband).toBe(false);
        // Katrine gives a spare armband for a lost one (katrine.rs2), and the mansion stays shut.
        const again = heroBlackArmPlan(13, counts([]));
        expect([again.armband, again.treasure, again.gripKill, again.katrine]).toEqual([true, false, false, false]);
        const late = heroBlackArmPlan(13, counts([1583, 1585]));
        expect([late.iceQueen, late.entrana, late.gerrant, late.eel]).toEqual([false, false, false, true]);
        expect(heroBlackArmPlan(13, counts([2149])).eel).toBe(false);
        expect(heroBlackArmPlan(9, counts([])).hideout).toBe(false);
        expect(heroBlackArmPlan(9, counts([])).garv).toBe(true);
        // Gerrant's slime with a rod and bait: the druids and the oil are on the eel trip.
        expect(heroBlackArmPlan(13, counts([1583, 1581, 307, 313])).gerrant).toBe(false);
        expect(heroBlackArmPlan(13, counts([1583, 1582, 307, 313])).gerrant).toBe(false);
        expect(heroBlackArmPlan(13, counts([1583, 1581, 307])).gerrant).toBe(true);
    });
});

describe('heroResumeKitHeld', () => {
    test('the live stop holds the kit for the rest', () => {
        expect(heroResumeKitHeld(counts(LIVE))).toBe(true);
    });

    test('each missing piece runs the prep again', () => {
        for (const id of [590, 1511, 313, 307]) expect(heroResumeKitHeld(counts(LIVE.filter(i => i !== id)))).toBe(false);
        // Before the mansion the black armour is needed; Grip's keys show the mansion is done.
        const preMansion = LIVE.filter(i => i !== 1588);
        expect(heroResumeKitHeld(counts(preMansion))).toBe(true);
        expect(heroResumeKitHeld(counts(preMansion.filter(i => i !== 1125)))).toBe(false);
        // A cooked or raw lava eel needs no rod, bait, logs or tinderbox (quest-hero falls back to Falador Range 2728).
        expect(heroResumeKitHeld(counts([1588, 2149]))).toBe(true);
        expect(heroResumeKitHeld(counts([1579, 2148]))).toBe(true);
        expect(heroResumeFares(counts([1579, 1583, 2148]))).toBe(0);
        expect(heroResumeFares(counts([1579, 1583, 2149]))).toBe(0);
        expect(heroResumeFares(counts([1579, 2148]))).toBe(HERO_RESUME_FARES);
        expect(heroResumeFares(counts(LIVE))).toBe(HERO_RESUME_FARES);
        expect(heroResumeKitHeld(counts([1588, 2148, 590, 1511]))).toBe(true);
        expect(heroResumeKitHeld(counts([1588, 1585, 590, 1511]))).toBe(false);
        // A deferred-Gerrant kit holds harralander (unf) + >=125 coins (buys rod + bait at Gerrant during quest-hero).
        // A vial in place of the potion: quest-hero hunts the harralander on the eel trip.
        const noPotion = LIVE.filter(i => i !== 97);
        expect(heroResumeKitHeld(counts(noPotion))).toBe(false);
        for (const vial of [227, 229]) expect(heroResumeKitHeld(counts([...noPotion, vial]))).toBe(true);
        const noRodBait = LIVE.filter(i => i !== 307 && i !== 313 && i !== 995);
        expect(heroResumeKitHeld(id => (id === 995 ? 125 : counts(noRodBait)(id)))).toBe(true);
        expect(heroResumeKitHeld(id => (id === 995 ? 124 : counts(noRodBait)(id)))).toBe(false);
    });

    test('quest-hero dismisses level-up modals before firemaking, skips Taverley when holding rawEel, and targets the real Falador Range', () => {
        const map = parseJm2('m46_52.jm2', readFileSync(join(import.meta.dir, '../../../vendor/rs-sdk/server/content/maps/m46_52.jm2'), 'utf8'));
        expect(map.locs.some((l) => l.level === 0 && l.id === FALADOR_COOK_RANGE.id && l.x === FALADOR_COOK_RANGE.x && l.z === FALADOR_COOK_RANGE.z)).toBe(true);
        const src = readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-hero.ts'), 'utf8');
        expect(src).toContain('if (!q.has(ITEM.rawEel)) {');
        const eelIdx = src.indexOf('async function eel(');
        const shutIdx = src.indexOf('if (q.dialogOpen()) await shut(q);', eelIdx);
        const fireIdx = src.indexOf('await q.useOnItem(ITEM.tinderbox, ITEM.logs);', eelIdx);
        expect(shutIdx).toBeGreaterThan(eelIdx);
        expect(shutIdx).toBeLessThan(fireIdx);
        expect(src).toContain("await q.walk('falador range'");
    });
});

test('the journal title of the server matches', () => {
    expect(HERO_JOURNAL_TITLE.test("@dre@Heroes' Quest")).toBe(true);
    expect(HERO_JOURNAL_TITLE.test('@dre@Heroes Quest')).toBe(false);
});

describe('heroSarimAirs', () => {
    const held = (o: Record<number, number>) => (id: number) => o[id] ?? 0;

    test('a pack short of airs takes those of its next teleports at Betty', () => {
        // A pack in Varrock after the armband: 4 airs, 4 laws, 196 coins.
        const want = heroSarimAirs(held({ 556: 4, 563: 4, 995: 196 }), 8);
        expect(want).toBe(15);
        // The Falador cast out of Taverley dungeon, then the Lumbridge and Varrock casts of the Smithing row.
        const bill = heroTeleportBill(['magic:falador_teleport', 'magic:lumbridge_teleport', 'magic:varrock_teleport']);
        expect(want).toBeGreaterThanOrEqual(bill[556]!);
    });

    test('no stop without a law rune, spare coins or a slot, or with the airs held', () => {
        expect(heroSarimAirs(held({ 556: 1, 995: 500 }), 5)).toBe(0);
        expect(heroSarimAirs(held({ 556: 1, 563: 3, 995: 120 }), 5)).toBe(0);
        expect(heroSarimAirs(held({ 563: 3, 995: 500 }), 3)).toBe(0);
        expect(heroSarimAirs(held({ 556: 9, 563: 3, 995: 500 }), 5)).toBe(0);
    });

    test('the coins of Gerrant and his bait stay in the pack', () => {
        expect(heroSarimAirs(held({ 556: 2, 563: 3, 995: 135 }), 1)).toBe(9);
    });
});

test('the jetty of Brimhaven and the ground north of the wall are outside the mansion', () => {
    expect([[2774, 3188], [2775, 3197], [2765, 3199]].map(([x, z]) => inHeroMansion(x!, z!))).toEqual([true, true, true]);
    // A run without Grip's keys stood at 2775,3200 behind the wall and never went to Garv's door.
    expect([[2775, 3234], [2775, 3200], [2774, 3187]].map(([x, z]) => inHeroMansion(x!, z!))).toEqual([false, false, false]);
});

import { describe, expect, test } from 'bun:test';
import {
    buildPhoenixAssistWithdraw,
    HERO_ASSIST_CASTS,
    heroAssistExit,
    heroAssistKitMissing,
    heroAssistStart,
    heroAssistSpell,
    heroCastTarget,
    heroHelperAssists,
    gripLureLapsed,
    inHeroSideRoom,
    heroPhoenixStage,
    heroPickaxeDeposit,
    ICE_LADDERS,
    iceQueenLeg,
    inIceQueenLair,
    isArdougneTeleportUnlocked,
    pickPreEntranaBank,
    shouldTeleCamelotForIceQueen,
    teleLandingNear,
    heroStartQueue,
} from './quest-hero';
import { isTeleportUnlocked } from '../../packages/workers/src/quest/teleport-runes';

test('the two partners take turns at Achietties even when a talk fails', async () => {
    const turn = heroStartQueue(), log: string[] = [];
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    const a = turn(async () => { log.push('main'); await wait; log.push('done'); });
    const b = turn(async () => { log.push('helper'); throw Error('dialog closed'); });
    const failed = b.catch((error: Error) => error.message);
    const c = turn(async () => { log.push('retry'); });
    await Promise.resolve();
    expect(log).toEqual(['main']);
    release();
    await Promise.all([a, c]);
    expect(await failed).toBe('dialog closed');
    expect(log).toEqual(['main', 'done', 'helper', 'retry']);
});

// A crash one tick after the cast left the main at 3211,3404. The resumed run cast again, the player moved less than the
// 21 tiles that tele() waits for, and the retries spent the law runes of the later teleports.
test('a run that goes on beside the landing of a teleport does not cast it again', () => {
    const varrock = { x: 3212, z: 3424 };
    expect(teleLandingNear(varrock, { x: 3211, z: 3404, level: 0 })).toBe(true);
    expect(teleLandingNear(varrock, { x: 3190, z: 3384, level: 0 })).toBe(false);
    expect(teleLandingNear(varrock, { x: 3211, z: 3404, level: 1 })).toBe(false);
    expect(teleLandingNear(varrock, { x: 3211, z: 9804, level: 0 })).toBe(false);
});

test('before the furnace, Black Arm banks only the bronze pickaxe and keeps the ship fare and quest kit', () => {
    const kit = [995, 1265, 1165, 1125, 1077, 563];
    expect(heroPickaxeDeposit(true, 91, kit)).toEqual(new Set([995, 1165, 1125, 1077, 563]));
    expect(heroPickaxeDeposit(false, 91, kit)).toBeUndefined();
    expect(heroPickaxeDeposit(true, 99, kit)).toBeUndefined();
    expect(heroPickaxeDeposit(true, 91, [995])).toBeUndefined();
});

describe('heroCastTarget', () => {
    test('skips an NPC that another nearby player targets, read from the world state, not the session', () => {
        const state = {
            player: { name: 'hero' },
            nearbyPlayers: [{ name: 'rival', combatTargetType: 'npc', combatTargetIndex: 11 }],
        };
        const q = { st: () => state, s: { name: 'hero', tick: () => 1 } };
        const candidates = [{ index: 11 }, { index: 12 }];
        expect(heroCastTarget(q, candidates)?.index).toBe(12);
        expect(heroCastTarget(q, [{ index: 11 }])?.index).toBe(11);
        expect(heroCastTarget(q, [])).toBeUndefined();
    });
});

describe('heroAssistStart', () => {
    test('with Grip dead the helper leaves, also from the bank with no kit', () => {
        // After Grip the helper banks its kit at Varrock. The main stopped later, in the treasure room, and went on.
        const after = { stage: 5, staged: false, prepared: true };
        expect(heroAssistStart({ ...after, gripDead: true })).toBe('leave');
        expect(heroAssistStart({ ...after, gripDead: false })).toBe('not staged');
        expect(heroAssistStart({ ...after, gripDead: false, prepared: false })).toBe('assist');
        expect(heroAssistStart({ ...after, gripDead: false, staged: true })).toBe('assist');
        expect(heroAssistStart({ gripDead: false, stage: -1, staged: false, prepared: false })).toBe('black arm');
    });
});

describe('heroPhoenixStage', () => {
    test('parses every RS2 Phoenix journal stage and refuses Black Arm', () => {
        expect(heroPhoenixStage('... @dre@QUEST COMPLETE!')).toBe(14);
        expect(heroPhoenixStage('@dre@Katrine@dbl@ (the leader of the Black Arm Gang)')).toBe(-1);
        expect(heroPhoenixStage("@str@I spoke to Katrine about the master thief's armband.")).toBe(-1);
        expect(heroPhoenixStage("@str@I gave Straven Scarface Pete's candlestick, and in reward")).toBe(6);
        expect(heroPhoenixStage('@dbl@As soon as they have given me my @dre@candlestick@dbl@ I should')).toBe(5);
        expect(heroPhoenixStage('@dbl@Maybe @dre@another player@dbl@ can help me get through this @dre@door@dbl@?')).toBe(4);
        expect(heroPhoenixStage('@dbl@He said I should speak to @dre@Charlie@dbl@ round the back')).toBe(3);
        expect(heroPhoenixStage("@dbl@He told me that I can get one by stealing @dre@Pete's Candlestick")).toBe(2);
        expect(heroPhoenixStage('@dbl@I worked with the @dre@Phoenix Gang@dbl@ when I was searching')).toBe(1);
        expect(heroPhoenixStage('@dbl@I can start this quest by speaking to @dre@Achietties@dbl@')).toBe(0);
        expect(heroPhoenixStage('@dbl@A @dre@Master Thieves Armband@dbl@ - the @dre@Phoenix Gang can help me|')).toBe(1);
        expect(heroPhoenixStage('@dbl@A @dre@Master Thieves Armband@dbl@ - the @dre@Black Arm Gang can|@dre@help me|')).toBe(-1);
        expect(heroPhoenixStage('@str@A Master Thieves Armband - I now have one on me!|@str@I spoke to Katrine about the Master Thieves Armband.|')).toBe(-1);
        expect(heroPhoenixStage('unrelated journal text')).toBeUndefined();
    });
});

describe('iceQueenLeg', () => {
    const from = (reached: { x: number; z: number }) => iceQueenLeg(t => t.x === reached.x && t.z === reached.z);
    test('a run that stopped in the maze goes on at the ladder that it can reach', () => {
        expect(ICE_LADDERS.map(l => from(l.stand))).toEqual([0, 1, 2, 3, 4]);
    });
    test('a run that stopped beside the Ice Queen takes no ladder', () => {
        expect(from({ x: 2860, z: 9919 })).toBe(5);
    });
    test('a run outside the maze takes the rockslide', () => {
        expect(iceQueenLeg(() => false)).toBeUndefined();
        expect(iceQueenLeg(() => null)).toBeUndefined();
    });
});

describe('inIceQueenLair', () => {
    test('detects White Wolf Mountain underground lair coordinates', () => {
        expect(inIceQueenLair({ worldX: 2863, worldZ: 9953 })).toBe(true);
        expect(inIceQueenLair({ worldX: 2849, worldZ: 9913 })).toBe(true);
        expect(inIceQueenLair({ worldX: 2849, worldZ: 3513 })).toBe(false);
        expect(inIceQueenLair({ worldX: 2890, worldZ: 9767 })).toBe(false);
        expect(inIceQueenLair(undefined)).toBe(false);
    });
});

describe('isArdougneTeleportUnlocked', () => {
    test('blocks Ardougne teleport until Plague City is complete', () => {
        expect(isArdougneTeleportUnlocked([{ name: 'Plague City', state: 'not started' }])).toBe(false);
        expect(isArdougneTeleportUnlocked([{ name: 'Plague City', state: 'started' }])).toBe(false);
        expect(isArdougneTeleportUnlocked([{ name: 'Plague City', state: 'complete' }])).toBe(true);
        expect(isArdougneTeleportUnlocked([{ name: 'Plague City', state: 'unknown' }])).toBe(true);
        expect(isArdougneTeleportUnlocked(undefined)).toBe(true);
    });
});

describe('isTeleportUnlocked', () => {
    test('blocks the Trollheim teleport until Eadgar\'s Ruse is complete', () => {
        const spell = 'magic:trollheim_teleport';
        expect(isTeleportUnlocked(spell, [{ name: "Eadgar's Ruse", state: 'not started' }])).toBe(false);
        expect(isTeleportUnlocked(spell, [{ name: "Eadgar's Ruse", state: 'complete' }])).toBe(true);
        expect(isTeleportUnlocked(spell, undefined)).toBe(true);
        expect(isTeleportUnlocked('magic:camelot_teleport', [{ name: "Eadgar's Ruse", state: 'not started' }])).toBe(true);
    });
});

describe('buildPhoenixAssistWithdraw', () => {
    test('chooses Fire Wave, Staff of fire, and Misc key when Magic >= 75 and stocked', () => {
        const plan = buildPhoenixAssistWithdraw(
            {
                1387: 1,
                1586: 1,
                556: 825,
                555: 45,
                563: 8,
                565: 394,
                995: 1116,
                385: 221,
            },
            99,
        );
        expect(plan.spellComp).toBe('magic:fire_wave');
        expect(plan.requests).toEqual([
            { id: 1387, amount: 1 },
            { id: 1586, amount: 1 },
            { id: 556, amount: 200 },
            { id: 555, amount: 20 },
            { id: 563, amount: 8 },
            { id: 995, amount: 300 },
            { id: 385, amount: 6 },
            { id: 565, amount: 40 },
        ]);
    });

    test('falls back to Fire Blast with fire runes when no Staff of fire or blood runes exist', () => {
        const plan = buildPhoenixAssistWithdraw(
            {
                556: 100,
                555: 10,
                554: 250,
                560: 25,
                563: 5,
                995: 100,
                379: 10,
            },
            65,
        );
        expect(plan.spellComp).toBe('magic:fire_blast');
        expect(plan.requests).toEqual([
            { id: 556, amount: 100 },
            { id: 555, amount: 10 },
            { id: 563, amount: 5 },
            { id: 995, amount: 100 },
            { id: 379, amount: 6 },
            { id: 560, amount: 25 },
            { id: 554, amount: 200 },
        ]);
    });
});

describe('Phoenix helper pre-stage', () => {
    // Mightyrod's kit after a Varrock withdraw (buildPhoenixAssistWithdraw on its bank): staff of fire worn, misc key,
    // 200 air, 40 blood, 2 law runes.
    const kit = { 1387: 1, 1586: 1, 556: 200, 565: 40, 563: 2, 385: 6 };

    test('a full kit casts Fire Wave at Magic 75 and Fire Blast below it with death runes', () => {
        expect(heroAssistSpell(kit, 99)).toBe('magic:fire_wave');
        expect(heroAssistSpell({ ...kit, 565: 0, 560: 40 }, 70)).toBe('magic:fire_blast');
        expect(heroAssistSpell(kit, 70)).toBeUndefined();
    });

    test('the casts count: air for every cast plus the exit teleport, fire runes without a staff', () => {
        expect(heroAssistSpell({ ...kit, 565: HERO_ASSIST_CASTS - 1 }, 99)).toBeUndefined();
        expect(heroAssistSpell({ ...kit, 556: HERO_ASSIST_CASTS * 5 + 3 }, 99)).toBe('magic:fire_wave');
        expect(heroAssistSpell({ ...kit, 556: HERO_ASSIST_CASTS * 5 + 2 }, 99)).toBeUndefined();
        const noStaff = { ...kit, 1387: 0 };
        expect(heroAssistSpell(noStaff, 99)).toBeUndefined();
        expect(heroAssistSpell({ ...noStaff, 554: HERO_ASSIST_CASTS * 7 + 1 }, 99)).toBe('magic:fire_wave');
    });

    test('the kit check names the key only when the side room needs it; law runes are optional', () => {
        expect(heroAssistKitMissing(kit, 99, true)).toEqual([]);
        expect(heroAssistKitMissing({ ...kit, 563: 0 }, 99, true)).toEqual([]);
        expect(heroAssistKitMissing({ ...kit, 1586: 0 }, 99, true)).toEqual(['Miscellaneous key']);
        expect(heroAssistKitMissing({ ...kit, 1586: 0 }, 99, false)).toEqual([]);
        expect(heroAssistKitMissing({ ...kit, 565: 0 }, 99, false)).toEqual([`Fire Wave or Fire Blast runes for ${HERO_ASSIST_CASTS} casts`]);
    });

    test('the staged spot is the side room behind the side door, on the ground floor', () => {
        expect(inHeroSideRoom({ worldX: 2780, worldZ: 3198, level: 0 })).toBe(true);
        expect(inHeroSideRoom({ worldX: 2781, worldZ: 3196, level: 0 })).toBe(false);
        expect(inHeroSideRoom({ worldX: 2779, worldZ: 3198, level: 0 })).toBe(false);
        expect(inHeroSideRoom({ worldX: 2780, worldZ: 3198, level: 1 })).toBe(false);
        expect(inHeroSideRoom(undefined)).toBe(false);
    });

    test('a started or finished Phoenix helper assists; a new one plays its side', () => {
        expect(heroHelperAssists(false, 'started')).toBe(true);
        expect(heroHelperAssists(false, 'complete')).toBe(true);
        expect(heroHelperAssists(false, 'not started')).toBe(false);
        expect(heroHelperAssists(false, undefined)).toBe(false);
        expect(heroHelperAssists(true, undefined)).toBe(true);
    });
});

describe('heroAssistExit', () => {
    const STAFF_OF_FIRE = 1387;
    test('live Mightyrod (190 air, no law, staff of fire worn) logs out at the arrow slit', () => {
        expect(heroAssistExit({ 556: 190, 565: 38, 1586: 1 }, [STAFF_OF_FIRE], 99)).toBe('logout');
    });

    test('one law rune and three air with the staff teleport; without the staff a fire rune is needed', () => {
        expect(heroAssistExit({ 556: 190, 563: 1 }, [STAFF_OF_FIRE], 99)).toBe('teleport');
        expect(heroAssistExit({ 556: 3, 563: 1 }, [], 99)).toBe('logout');
        expect(heroAssistExit({ 556: 3, 563: 1, 554: 1 }, [], 99)).toBe('teleport');
        expect(heroAssistExit({ 556: 2, 563: 1, 554: 1 }, [], 99)).toBe('logout');
        expect(heroAssistExit({ 556: 3, 563: 1, 554: 1 }, [], 24)).toBe('logout');
    });
});

test('a Grip lure lapses only after Grip reached the lure tile and left it alive (route chain 50373523891 seed 8)', () => {
    expect(gripLureLapsed(false, { x: 2775, z: 3193 })).toBe(false);
    expect(gripLureLapsed(true, { x: 2777, z: 3198 })).toBe(false);
    for (let x = 2774; x <= 2779; x++) expect(gripLureLapsed(true, { x, z: 3198 })).toBe(false);
    expect(gripLureLapsed(true, { x: 2773, z: 3198 })).toBe(true);
    expect(gripLureLapsed(true, { x: 2780, z: 3198 })).toBe(true);
    expect(gripLureLapsed(true, { x: 2776, z: 3197 }, true)).toBe(false);
    expect(gripLureLapsed(true, { x: 2776, z: 3197 })).toBe(true);
    expect(gripLureLapsed(true, { x: 2776, z: 3197, hp: 0 })).toBe(false);
    expect(gripLureLapsed(true, undefined)).toBe(false);
});

test('heroArdougneDepositPlan banks Ice Queen melee weapon alongside bronze pickaxe before Entrana', () => {
    const { heroArdougneDepositPlan, heroIceWeaponId } = require('../../packages/workers/src/quest/hero-resume');
    expect(heroIceWeaponId((id: number) => (id === 1329 || id === 35 ? 1 : 0), 99)).toBe(1329);
    expect(heroIceWeaponId((id: number) => (id === 1333 || id === 1329 ? 1 : 0), 30)).toBe(1329);
    expect(heroIceWeaponId((id: number) => (id === 1329 ? 1 : 0), 10)).toBeUndefined();
    // Smithing < 99 with worn Mithril scimitar: unequips scimitar and deposits both scimitar + pickaxe.
    const both = heroArdougneDepositPlan(true, 67, [995, 1265, 1165, 563], [1329, 1580]);
    expect(both?.unequipIds).toEqual([1329]);
    expect(both?.depositIds.sort((a: number, b: number) => a - b)).toEqual([1265, 1329]);
    expect(both?.keep).toEqual(new Set([995, 1165, 563, 1580]));
    // Smithing 99 with worn Mithril scimitar: still banks scimitar (never dropped before Entrana), drops pickaxe as before.
    const wepOnly = heroArdougneDepositPlan(true, 99, [995, 1265], [1329]);
    expect(wepOnly?.unequipIds).toEqual([1329]);
    expect(wepOnly?.depositIds).toEqual([1329]);
    expect(wepOnly?.keep).toEqual(new Set([995, 1265]));
    // Phoenix helper never deposits via Black Arm Ardougne stop.
    expect(heroArdougneDepositPlan(false, 67, [995, 1265], [1329])).toBeUndefined();
});

test('shouldTeleCamelotForIceQueen skips Camelot Teleport from Achietties and casts from Varrock or underground', () => {
    expect(shouldTeleCamelotForIceQueen({ worldX: 2903, worldZ: 3510 })).toBe(false);
    expect(shouldTeleCamelotForIceQueen({ worldX: 3186, worldZ: 3385 })).toBe(true);
    expect(shouldTeleCamelotForIceQueen({ worldX: 2863, worldZ: 9953 })).toBe(true);
    expect(shouldTeleCamelotForIceQueen(undefined)).toBe(true);
});

test('pickPreEntranaBank prefers Seers Bank right after Camelot Teleport and Ardougne South Bank near Ardougne', () => {
    expect(pickPreEntranaBank({ worldX: 2757, worldZ: 3477, level: 0 })).toEqual({ x: 2725, z: 3493, level: 0 });
    expect(pickPreEntranaBank({ worldX: 2662, worldZ: 3305, level: 0 })).toEqual({ x: 2655, z: 3283, level: 0 });
    expect(pickPreEntranaBank(undefined)).toEqual({ x: 2655, z: 3283, level: 0 });
});

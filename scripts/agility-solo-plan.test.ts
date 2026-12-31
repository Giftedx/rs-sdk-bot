import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { xpForLevel } from '../packages/core/src/xp-curve';
import {
    AGILITY_99_XP,
    BRIMHAVEN_PILLAR_CYCLE_TICKS,
    BRIMHAVEN_TEN_TICKET_XP,
    BRIMHAVEN_TICKET_XP,
    DESERTED_KEEP_TO_WILDY_WAY,
    SOLO_COINS,
    SOLO_EAT_ORDER,
    SOLO_FOOD_STATS,
    SOLO_ITEMS,
    SOLO_TILES,
    SOLO_WILDY_FOOD_TARGET_HP,
    WILDY_ENTRY_LEVEL,
    WILDY_ENTRY_XP,
    brimhavenRedeemClicks,
    brimhavenTargetMet,
    chooseBrimhavenIdleActivity,
    chooseSoloFoodToEat,
    chooseSoloPhase,
    estimateBettyRuneValue,
    foodHpInPack,
    generalStorePays,
    hasWebSlashItem,
    longbowsNeededForCoins,
    pickWildernessResumeStep,
    soloEatThreshold,
    soloRegionOf,
    soloShopCoinsNeeded,
    ticketRedeemXp,
    type SoloAccountState,
} from './agility-solo-plan';

const ROOT = resolve(import.meta.dir, '..');

function baseState(overrides: Partial<SoloAccountState> = {}): SoloAccountState {
    return {
        pos: { worldX: 3222, worldZ: 3218, level: 0 },
        agilityLevel: 1,
        agilityXp: 0,
        thievingLevel: 1,
        hp: 10,
        maxHp: 10,
        coins: 0,
        brimhavenPaid: false,
        inventory: [],
        equipment: [{ id: SOLO_ITEMS.bronzeSword, count: 1 }],
        ...overrides,
    };
}

describe('Solo Agility item IDs and server-verified constants', () => {
    const items = JSON.parse(readFileSync(join(ROOT, 'knowledge/items.json'), 'utf8')) as {
        id: number; name: string; cost?: number;
    }[];
    const byId = new Map(items.map(i => [i.id, i]));

    test('every SOLO_ITEMS and SOLO_EAT_ORDER entry exists in knowledge/items.json', () => {
        for (const [k, id] of Object.entries(SOLO_ITEMS)) {
            expect(byId.get(id), `SOLO_ITEMS.${k} (${id})`).toBeDefined();
        }
        for (const id of SOLO_EAT_ORDER) {
            expect(SOLO_FOOD_STATS[id], `SOLO_FOOD_STATS[${id}]`).toBeDefined();
            expect(byId.get(id), `eat item ${id}`).toBeDefined();
        }
        expect(WILDY_ENTRY_LEVEL).toBe(52);
        expect(WILDY_ENTRY_XP).toBe(37_616);
        expect(AGILITY_99_XP).toBe(998_458);
        expect(BRIMHAVEN_TICKET_XP).toBe(6_000);
        expect(BRIMHAVEN_TEN_TICKET_XP).toBe(62_000);
        expect(BRIMHAVEN_PILLAR_CYCLE_TICKS).toBe(98);
    });
});

describe('Brimhaven Agility Arena ticket math and idle obstacle decisions', () => {
    test('redeems 10-ticket bundles before singles and detects level 52 exit threshold', () => {
        expect(ticketRedeemXp(0)).toBe(0);
        expect(ticketRedeemXp(4)).toBe(24_000);
        expect(ticketRedeemXp(10)).toBe(62_000);
        expect(ticketRedeemXp(12)).toBe(74_000);
        expect(brimhavenRedeemClicks(4)).toEqual({ tens: 0, ones: 4 });
        expect(brimhavenRedeemClicks(12)).toEqual({ tens: 1, ones: 2 });

        expect(brimhavenTargetMet(13_615, 4)).toBe(false);
        expect(brimhavenTargetMet(13_616, 4)).toBe(true);
        expect(brimhavenTargetMet(xpForLevel(52), 0)).toBe(true);
    });

    test('uses zero-damage low walls below 20 or at low HP, floor spikes at 20+ when safe, and waits when next ticket finishes 52', () => {
        expect(chooseBrimhavenIdleActivity({ agilityLevel: 1, hp: 10, foodHp: 20, currentXp: 0, tickets: 0, ticksToNextPillar: 60 })).toBe('low_wall');
        expect(chooseBrimhavenIdleActivity({ agilityLevel: 19, hp: 10, foodHp: 20, currentXp: 2_800, tickets: 0, ticksToNextPillar: 60 })).toBe('low_wall');
        expect(chooseBrimhavenIdleActivity({ agilityLevel: 20, hp: 10, foodHp: 20, currentXp: 3_200, tickets: 1, ticksToNextPillar: 60 })).toBe('spikes');
        expect(chooseBrimhavenIdleActivity({ agilityLevel: 35, hp: 4, foodHp: 20, currentXp: 11_000, tickets: 2, ticksToNextPillar: 60 })).toBe('low_wall');
        expect(chooseBrimhavenIdleActivity({ agilityLevel: 35, hp: 6, foodHp: 0, currentXp: 11_000, tickets: 2, ticksToNextPillar: 60 })).toBe('low_wall');
        expect(chooseBrimhavenIdleActivity({ agilityLevel: 35, hp: 7, foodHp: 0, currentXp: 11_000, tickets: 2, ticksToNextPillar: 60 })).toBe('spikes');
        // 15,000 XP + 3 tickets (18,000) = 33,000 < 37,616; 1 more ticket hits 39,000 >= 37,616 within 20t -> wait for pillar.
        expect(chooseBrimhavenIdleActivity({ agilityLevel: 40, hp: 10, foodHp: 12, currentXp: 15_000, tickets: 3, ticksToNextPillar: 20 })).toBe('wait_pillar');
    });
});

describe('Coins, Betty rune sale, and general store bow math', () => {
    test('computes exact Betty rune sale with shop_delta=10 and longbow general-store decay', () => {
        const starterRunes = [
            { id: SOLO_ITEMS.airRune, count: 25 },
            { id: SOLO_ITEMS.mindRune, count: 15 },
            { id: SOLO_ITEMS.waterRune, count: 6 },
            { id: SOLO_ITEMS.earthRune, count: 4 },
            { id: SOLO_ITEMS.bodyRune, count: 2 },
        ];
        // 25 air (11*2 + 14*1 = 36) + 15 mind (15) + 6 water (12) + 4 earth (8) + 2 body (2) = 73 gp
        expect(estimateBettyRuneValue(starterRunes)).toBe(73);
        expect(generalStorePays(60, 6, 0)).toBe(24 + 22 + 20 + 18 + 16 + 15);
        expect(longbowsNeededForCoins(115, 0)).toBe(6);
        expect(longbowsNeededForCoins(115, 5)).toBeGreaterThan(6);
    });

    test('computes remaining coins needed cleanly across regions and paid status', () => {
        expect(soloShopCoinsNeeded({ region: 'mainland', agilityLevel: 1, agilityXp: 0, tickets: 0, brimhavenPaid: false, includeWydinFood: false }))
            .toBe(SOLO_COINS.boatFare * 2 + SOLO_COINS.brimhavenFee);
        expect(soloShopCoinsNeeded({ region: 'mainland', agilityLevel: 1, agilityXp: 0, tickets: 0, brimhavenPaid: false, includeWydinFood: true }))
            .toBe(SOLO_COINS.boatFare * 2 + SOLO_COINS.brimhavenFee + SOLO_COINS.wydinFoodReserve);
        expect(soloShopCoinsNeeded({ region: 'karamja', agilityLevel: 30, agilityXp: 7_400, tickets: 1, brimhavenPaid: true }))
            .toBe(SOLO_COINS.boatFare);
        expect(soloShopCoinsNeeded({ region: 'ardougne', agilityLevel: 52, agilityXp: WILDY_ENTRY_XP, tickets: 0, brimhavenPaid: true }))
            .toBe(0);
    });
});

describe('10 HP food thresholds and eating priority', () => {
    test('eats 4-HP cake bites at <= 6 HP (heals to 10/10 with zero waste) and clears partial pieces first', () => {
        expect(soloEatThreshold(10, true)).toBe(6);
        expect(soloEatThreshold(10, false)).toBe(5);
        expect(soloEatThreshold(50, true)).toBe(27);

        const pack = [
            { id: SOLO_ITEMS.cake, count: 1, slot: 0 },
            { id: SOLO_ITEMS.cake23, count: 1, slot: 1 },
            { id: SOLO_ITEMS.cakeSlice, count: 1, slot: 2 },
            { id: SOLO_ITEMS.bread, count: 1, slot: 3 },
        ];
        expect(foodHpInPack(pack)).toBe(12 + 8 + 4 + 5);
        expect(chooseSoloFoodToEat(pack, 7, 10)).toBeUndefined();
        expect(chooseSoloFoodToEat(pack, 6, 10)?.id).toBe(SOLO_ITEMS.cakeSlice);
        expect(chooseSoloFoodToEat(pack.filter(i => i.id !== SOLO_ITEMS.cakeSlice), 6, 10)?.id).toBe(SOLO_ITEMS.cake23);
        expect(chooseSoloFoodToEat([{ id: SOLO_ITEMS.bread, count: 1, slot: 0 }], 6, 10)).toBeUndefined();
        expect(chooseSoloFoodToEat([{ id: SOLO_ITEMS.bread, count: 1, slot: 0 }], 5, 10)?.id).toBe(SOLO_ITEMS.bread);
    });
});

describe('Relog-resumable solo phase machine and Wilderness resume step', () => {
    test('classifies every region accurately', () => {
        expect(soloRegionOf({ worldX: 3094, worldZ: 3106, level: 0 })).toBe('tutorial');
        expect(soloRegionOf({ worldX: 3222, worldZ: 3218, level: 0 })).toBe('mainland');
        expect(soloRegionOf({ worldX: 2808, worldZ: 3191, level: 0 })).toBe('karamja');
        expect(soloRegionOf({ worldX: 2805, worldZ: 9590, level: 3 })).toBe('brimhaven_arena');
        expect(soloRegionOf({ worldX: 2805, worldZ: 9590, level: 0 })).toBe('brimhaven_pit');
        expect(soloRegionOf({ worldX: 2669, worldZ: 3310, level: 0 })).toBe('ardougne');
        expect(soloRegionOf({ worldX: 3154, worldZ: 3924, level: 0 })).toBe('wilderness_way');
        expect(soloRegionOf({ worldX: 3004, worldZ: 3950, level: 0 })).toBe('wilderness_course');
        expect(soloRegionOf({ worldX: 3004, worldZ: 10357, level: 0 })).toBe('wilderness_pit');
    });

    test('walks cleanly through every phase and resumes mid-run after a relog at any state', () => {
        expect(chooseSoloPhase(baseState({ pos: { worldX: 3094, worldZ: 3106, level: 0 } }))).toBe('tutorial');
        expect(chooseSoloPhase(baseState({ coins: 50 }))).toBe('earn_coins');
        // 190 coins + 73 gp starter runes at Betty = 263 >= 260 bare coins -> ready to travel!
        expect(chooseSoloPhase(baseState({
            coins: 190,
            inventory: [
                { id: SOLO_ITEMS.airRune, count: 25 },
                { id: SOLO_ITEMS.mindRune, count: 15 },
                { id: SOLO_ITEMS.waterRune, count: 6 },
                { id: SOLO_ITEMS.earthRune, count: 4 },
                { id: SOLO_ITEMS.bodyRune, count: 2 },
            ],
        }))).toBe('travel_to_brimhaven');
        expect(chooseSoloPhase(baseState({ pos: { worldX: 2808, worldZ: 3191, level: 0 }, coins: 230 }))).toBe('brimhaven_arena');
        // Relogged inside Brimhaven Arena at Agility 35 with 2 tickets (not enough for 52 yet)
        expect(chooseSoloPhase(baseState({
            pos: { worldX: 2783, worldZ: 9568, level: 3 },
            agilityLevel: 35,
            agilityXp: 11_000,
            brimhavenPaid: true,
            inventory: [{ id: SOLO_ITEMS.ticket, count: 2 }],
        }))).toBe('brimhaven_arena');
        // Relogged inside Brimhaven Arena once XP + tickets >= 37,616 -> climb out
        expect(chooseSoloPhase(baseState({
            pos: { worldX: 2783, worldZ: 9568, level: 3 },
            agilityLevel: 38,
            agilityXp: 14_000,
            brimhavenPaid: true,
            inventory: [{ id: SOLO_ITEMS.ticket, count: 4 }],
        }))).toBe('leave_brimhaven');
        // Relogged outside ladder with 4 tickets -> redeem with Pirate Jackie
        expect(chooseSoloPhase(baseState({
            pos: { worldX: 2809, worldZ: 3192, level: 0 },
            agilityLevel: 38,
            agilityXp: 14_000,
            coins: 30,
            inventory: [{ id: SOLO_ITEMS.ticket, count: 4 }],
        }))).toBe('redeem_tickets');
        // Agility 52 on Karamja -> sail to Ardougne
        expect(chooseSoloPhase(baseState({
            pos: { worldX: 2809, worldZ: 3192, level: 0 },
            agilityLevel: 52,
            agilityXp: WILDY_ENTRY_XP,
            coins: 30,
        }))).toBe('travel_karamja_to_ardougne');
        // In Ardougne with Thieving 1 -> pickpocket Men to 5
        expect(chooseSoloPhase(baseState({
            pos: { worldX: 2683, worldZ: 3275, level: 0 },
            agilityLevel: 52,
            agilityXp: WILDY_ENTRY_XP,
            thievingLevel: 1,
        }))).toBe('thieve_to_5');
        // In Ardougne with Thieving 5 and < 150 HP food -> steal cakes
        expect(chooseSoloPhase(baseState({
            pos: { worldX: 2669, worldZ: 3310, level: 0 },
            agilityLevel: 52,
            agilityXp: WILDY_ENTRY_XP,
            thievingLevel: 5,
            inventory: [{ id: SOLO_ITEMS.cake, count: 4 }],
        }))).toBe('steal_cakes');
        // In Ardougne with 15 cakes (180 HP >= 150) and no slash item -> get_slash_item
        const cakes15 = Array.from({ length: 15 }, () => ({ id: SOLO_ITEMS.cake, count: 1 }));
        expect(chooseSoloPhase(baseState({
            pos: { worldX: 2669, worldZ: 3310, level: 0 },
            agilityLevel: 52,
            agilityXp: WILDY_ENTRY_XP,
            thievingLevel: 10,
            equipment: [],
            inventory: cakes15,
        }))).toBe('get_slash_item');
        // With Bronze sword worn (or Knife carried) and >= 150 HP food -> pull Ardougne lever
        expect(hasWebSlashItem(cakes15, [{ id: SOLO_ITEMS.bronzeSword, count: 1 }])).toBe(true);
        expect(hasWebSlashItem([...cakes15, { id: SOLO_ITEMS.knife, count: 1 }], [])).toBe(true);
        expect(chooseSoloPhase(baseState({
            pos: { worldX: 2669, worldZ: 3310, level: 0 },
            agilityLevel: 52,
            agilityXp: WILDY_ENTRY_XP,
            thievingLevel: 10,
            inventory: cakes15,
        }))).toBe('pull_ardy_lever');
        // At Deserted Keep after lever pull -> slash web and walk to Wildy Gate
        const toWorld = (t: { x: number; z: number; level: number }) => ({ worldX: t.x, worldZ: t.z, level: t.level });
        expect(soloRegionOf(toWorld(SOLO_TILES.desertedKeepLand))).toBe('wilderness_way');
        expect(chooseSoloPhase(baseState({
            pos: toWorld(SOLO_TILES.desertedKeepLand),
            agilityLevel: 52,
            agilityXp: WILDY_ENTRY_XP,
            inventory: cakes15,
        }))).toBe('wilderness_walk_in');
        // At Wildy Course Gate with food -> wilderness_laps
        expect(soloRegionOf(toWorld(SOLO_TILES.wildyCourseGate))).toBe('wilderness_way');
        expect(chooseSoloPhase(baseState({
            pos: toWorld(SOLO_TILES.wildyCourseGate),
            agilityLevel: 52,
            agilityXp: WILDY_ENTRY_XP,
            inventory: cakes15,
        }))).toBe('wilderness_laps');
        // Relogged mid-course or in pit at Agility 80 -> resume wilderness_laps immediately
        expect(chooseSoloPhase(baseState({
            pos: { worldX: 3004, worldZ: 3950, level: 0 },
            agilityLevel: 80,
            agilityXp: xpForLevel(80),
            inventory: [{ id: SOLO_ITEMS.cake, count: 5 }],
        }))).toBe('wilderness_laps');
        expect(chooseSoloPhase(baseState({
            pos: { worldX: 3004, worldZ: 10357, level: 0 },
            agilityLevel: 80,
            agilityXp: xpForLevel(80),
            inventory: [{ id: SOLO_ITEMS.cake, count: 5 }],
        }))).toBe('wilderness_laps');
    });

    test('picks the exact Wilderness course obstacle index when resuming mid-course or in the pit', () => {
        expect(pickWildernessResumeStep({ worldX: 3004, worldZ: 3937, level: 0 })).toBe(0); // pipe
        expect(pickWildernessResumeStep({ worldX: 3004, worldZ: 3950, level: 0 })).toBe(1); // ropeswing
        expect(pickWildernessResumeStep({ worldX: 3005, worldZ: 3958, level: 0 })).toBe(2); // stones
        expect(pickWildernessResumeStep({ worldX: 2996, worldZ: 3960, level: 0 })).toBe(3); // log
        expect(pickWildernessResumeStep({ worldX: 2994, worldZ: 3945, level: 0 })).toBe(4); // rocks
        expect(pickWildernessResumeStep({ worldX: 3004, worldZ: 10357, level: 0 })).toBe(3); // pit -> log after ladder
        expect(DESERTED_KEEP_TO_WILDY_WAY.at(-1)).toEqual({ x: 2998, z: 3916, tol: 1 });
        expect(SOLO_WILDY_FOOD_TARGET_HP).toBeGreaterThanOrEqual(150);
    });
});

describe('Wiring and bench case registration checks', () => {
    test('registers solo: true bench cases in specialist-gathering-cases.ts and AGI_ROUTE=solo in agility-specialist.ts', () => {
        const casesSrc = readFileSync(join(ROOT, 'scripts/measure/specialist-gathering-cases.ts'), 'utf8');
        expect(casesSrc).toContain("key: 'extra:iron-agility-solo'");
        expect(casesSrc).toContain("script: 'scripts/agility-specialist.ts'");
        expect(casesSrc).toContain("'AGI_ROUTE=solo'");
        expect(casesSrc).toContain('solo: true');
        expect(casesSrc).toContain("key: 'extra:iron-agility-solo-resume'");

        const specSrc = readFileSync(join(ROOT, 'scripts/agility-specialist.ts'), 'utf8');
        expect(specSrc).toContain("export type AgilityRoute = 'camp' | 'tourist' | 'monkeybars' | 'gnome' | 'laps' | 'solo';");
        expect(specSrc).toContain("if (cfg.route === 'solo')");
        expect(specSrc).toContain('pickWildernessResumeStep(pInit)');
        expect(specSrc).toContain('chooseSoloFoodToEat(');
        expect(specSrc).toContain('attachOwnKillLootGuard');
        expect(specSrc).toContain('attachIronmanShopGuard');
    });
});

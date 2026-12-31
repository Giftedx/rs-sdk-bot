import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { xpForLevel } from '../packages/core/src/xp-curve';
import {
    AGILITY_99_XP,
    BRIMHAVEN_ARENA_EDGES,
    BRIMHAVEN_OBSTACLES,
    BRIMHAVEN_PILLAR_CYCLE_TICKS,
    BRIMHAVEN_TEN_TICKET_XP,
    BRIMHAVEN_TICKET_XP,
    DESERTED_KEEP_TO_WILDY_WAY,
    SOLO_ARENA_ENTER_MIN_FOOD_HP,
    SOLO_BANANAS,
    SOLO_COINS,
    SOLO_FOOD_STATS,
    SOLO_ITEMS,
    SOLO_PRE_ARENA_FOOD_TARGET_HP,
    SOLO_PRE_ARENA_MAX_SLOTS,
    SOLO_TILES,
    SOLO_WILDY_FOOD_TARGET_HP,
    WILDY_ENTRY_LEVEL,
    WILDY_ENTRY_XP,
    brimhavenBestHub,
    brimhavenEdgeKey,
    brimhavenFailDamage,
    brimhavenObstacleSuccessChance,
    brimhavenRedeemClicks,
    brimhavenTargetMet,
    chooseBrimhavenIdleActivity,
    chooseBrimhavenStep,
    chooseSoloFoodToEat,
    chooseSoloPhase,
    estimateBettyRuneValue,
    evaluateBrimhavenEdge,
    foodHpInPack,
    generalStorePays,
    hasWebSlashItem,
    isBrimhavenSafeOnlyHp,
    longbowsNeededForCoins,
    pickWildernessResumeStep,
    planBrimhavenPath,
    shouldLeaveBrimhavenForFood,
    simulateBrimhavenArena,
    soloEatThreshold,
    soloRegionOf,
    soloShopCoinsNeeded,
    statRandomChance,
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

    test('every SOLO_ITEMS and SOLO_FOOD_STATS entry exists in knowledge/items.json', () => {
        for (const [k, id] of Object.entries(SOLO_ITEMS)) {
            expect(byId.get(id), `SOLO_ITEMS.${k} (${id})`).toBeDefined();
        }
        for (const id of Object.keys(SOLO_FOOD_STATS).map(Number)) {
            expect(SOLO_FOOD_STATS[id], `SOLO_FOOD_STATS[${id}]`).toBeDefined();
            expect(byId.get(id), `eat item ${id}`).toBeDefined();
        }
        expect(WILDY_ENTRY_LEVEL).toBe(52);
        expect(WILDY_ENTRY_XP).toBe(37_616);
        expect(AGILITY_99_XP).toBe(998_458);
        expect(BRIMHAVEN_TICKET_XP).toBe(6_000);
        expect(BRIMHAVEN_TEN_TICKET_XP).toBe(62_000);
        expect(BRIMHAVEN_PILLAR_CYCLE_TICKS).toBe(98);
        expect(SOLO_PRE_ARENA_FOOD_TARGET_HP).toBe(132);
        expect(SOLO_ARENA_ENTER_MIN_FOOD_HP).toBe(30);
        expect(SOLO_PRE_ARENA_MAX_SLOTS).toBe(26);
    });

    test('maps all 40 edges of the 5x5 Brimhaven Arena and matches rev-289 stat_random and fail damage formulas', () => {
        expect(Object.keys(BRIMHAVEN_ARENA_EDGES).length).toBe(40);
        for (let gx = 0; gx < 5; gx++) {
            for (let gz = 0; gz < 5; gz++) {
                if (gx < 4) expect(BRIMHAVEN_ARENA_EDGES[brimhavenEdgeKey(gx, gz, gx + 1, gz)]).toBeDefined();
                if (gz < 4) expect(BRIMHAVEN_ARENA_EDGES[brimhavenEdgeKey(gx, gz, gx, gz + 1)]).toBeDefined();
            }
        }
        // Exact PlayerOps.ts:601-609 STAT_RANDOM checks:
        expect(statRandomChance(1, 220, 460)).toBeCloseTo(221 / 256, 6);
        expect(brimhavenObstacleSuccessChance('lowwall', 16)).toBe(1);
        expect(brimhavenObstacleSuccessChance('ropebalance', 1)).toBeCloseTo(201 / 256, 6);
        expect(brimhavenObstacleSuccessChance('ropebalance', 24)).toBe(1);
        expect(brimhavenObstacleSuccessChance('log', 32)).toBe(1);
        expect(brimhavenObstacleSuccessChance('monkeybars', 40)).toBe(1);
        expect(brimhavenObstacleSuccessChance('floorspikes', 19)).toBe(0);
        expect(brimhavenObstacleSuccessChance('floorspikes', 20)).toBeCloseTo(97 / 256, 6);
        expect(brimhavenObstacleSuccessChance('pressurepad', 20)).toBeCloseTo(77 / 256, 6);
        expect(brimhavenObstacleSuccessChance('sawblades', 39)).toBe(0);
        expect(brimhavenObstacleSuccessChance('sawblades', 40)).toBeCloseTo(102 / 256, 6);
        expect(brimhavenObstacleSuccessChance('poisondarts', 39)).toBe(0);
        expect(brimhavenObstacleSuccessChance('poisondarts', 40)).toBeCloseTo(88 / 256, 6);
        expect(brimhavenObstacleSuccessChance('plank', 1)).toBe(1);
        expect(brimhavenObstacleSuccessChance('timedblade', 1)).toBe(1);

        // calc((stat(hitpoints) * 5 / 100) + 2) = 2 at 10 HP, 6 at 80 HP.
        expect(brimhavenFailDamage(10)).toBe(2);
        expect(brimhavenFailDamage(4)).toBe(2);
        expect(brimhavenFailDamage(80)).toBe(6);

        // Zero-damage checks: lowwall never hurts even at L1; ropebalance stops hurting at L24+.
        expect(evaluateBrimhavenEdge('lowwall', 1, 10).canHurt).toBe(false);
        expect(evaluateBrimhavenEdge('plank', 1, 10).canHurt).toBe(false);
        expect(evaluateBrimhavenEdge('timedblade', 1, 10).canHurt).toBe(false);
        expect(evaluateBrimhavenEdge('ropebalance', 1, 10).canHurt).toBe(true);
        expect(evaluateBrimhavenEdge('ropebalance', 24, 10).canHurt).toBe(false);
        expect(evaluateBrimhavenEdge('floorspikes', 19, 10).passable).toBe(false);
    });
});

describe('Brimhaven Agility Arena ticket math, pathfinding, and pure step decisions', () => {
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

    test('plans valid paths from (4,4) to all 24 pillars at Agility 1 without touching L20/L40 obstacles', () => {
        for (let gz = 0; gz < 5; gz++) {
            for (let gx = 0; gx < 5; gx++) {
                if (gx === 4 && gz === 4) continue;
                const plan = planBrimhavenPath(4, 4, gx, gz, { agilityLevel: 1, hp: 10, foodHp: 220 });
                expect(plan, `L1 path to (${gx},${gz})`).toBeDefined();
                let cx = 4, cz = 4;
                for (const step of plan!.path) {
                    const kind = BRIMHAVEN_ARENA_EDGES[brimhavenEdgeKey(cx, cz, step.gx, step.gz)]!;
                    expect(BRIMHAVEN_OBSTACLES[kind].minLevel).toBe(1);
                    cx = step.gx;
                    cz = step.gz;
                }
            }
        }
        // At Agility 30, L40 sawblades/poisondarts are still excluded.
        const p30 = planBrimhavenPath(1, 2, 2, 2, { agilityLevel: 30, hp: 10, foodHp: 220 });
        expect(p30).toBeDefined();
        expect(p30!.next).not.toEqual({ nx: 2, nz: 2 }); // direct 1,2-2,2 is L40 poisondarts
    });

    test('restricts strictly to zero-damage edges below safe HP and balances ticks vs damage when fed', () => {
        expect(isBrimhavenSafeOnlyHp(6, 0)).toBe(true);
        expect(isBrimhavenSafeOnlyHp(4, 100)).toBe(true);
        expect(isBrimhavenSafeOnlyHp(8, 0)).toBe(true);
        expect(isBrimhavenSafeOnlyHp(9, 0)).toBe(false);
        expect(isBrimhavenSafeOnlyHp(6, 20)).toBe(false);

        // Safe-only path from (3,4) to (4,4) uses intact Plank (0 dmg) even at Agility 1, 6 HP, 0 food.
        const safePlank = planBrimhavenPath(3, 4, 4, 4, { agilityLevel: 1, hp: 6, foodHp: 0 });
        expect(safePlank?.safeOnly).toBe(true);
        expect(safePlank?.expectedDamage).toBe(0);
        expect(safePlank?.next).toEqual({ nx: 4, nz: 4 });

        // Safe-only path from (3,4) to (3,3) does NOT exist at Agility 1 (Log can fail for 2 dmg),
        // but succeeds at Agility 32 when Log hits 100% pass (0 dmg).
        expect(planBrimhavenPath(3, 4, 3, 3, { agilityLevel: 1, hp: 6, foodHp: 0 })).toBeUndefined();
        const safeLog32 = planBrimhavenPath(3, 4, 3, 3, { agilityLevel: 32, hp: 6, foodHp: 0 });
        expect(safeLog32?.expectedDamage).toBe(0);
        expect(safeLog32?.next).toEqual({ nx: 3, nz: 3 });

        // Damage-weight tradeoff: from (4,4) to (4,2) at L1, direct ropeswing+pillar (2 hops, high fail dmg) vs
        // low-damage weight vs high-damage weight favors safer path as damage weight increases.
        const fast = planBrimhavenPath(4, 4, 2, 4, { agilityLevel: 20, hp: 10, foodHp: 220, damageWeight: 1.0 })!;
        const safe = planBrimhavenPath(4, 4, 2, 4, { agilityLevel: 20, hp: 10, foodHp: 8, damageWeight: 25.0 })!;
        expect(safe.expectedDamage).toBeLessThanOrEqual(fast.expectedDamage);
    });

    test('chooseBrimhavenStep prioritizes pillar tags, leaves when food runs out, and stays safe below HP floor', () => {
        expect(brimhavenBestHub(1)).toEqual({ gx: 2, gz: 4 });
        expect(brimhavenBestHub(20)).toEqual({ gx: 1, gz: 1 });
        expect(brimhavenBestHub(40)).toEqual({ gx: 2, gz: 2 });

        // An exit before the target strands the account without the entry fee, so only nearly empty Hitpoints allow it.
        expect(shouldLeaveBrimhavenForFood({ hp: 3, foodHp: 0, currentXp: 5_000, tickets: 1 })).toBe(true);
        expect(shouldLeaveBrimhavenForFood({ hp: 7, foodHp: 6, currentXp: 16_950, tickets: 3 })).toBe(false);
        expect(shouldLeaveBrimhavenForFood({ hp: 8, foodHp: 0, currentXp: 5_000, tickets: 1 })).toBe(false);
        expect(shouldLeaveBrimhavenForFood({ hp: 10, foodHp: 120, currentXp: 5_000, tickets: 1 })).toBe(false);
        // Once target is already met, never trigger food restock exit.
        expect(shouldLeaveBrimhavenForFood({ hp: 6, foodHp: 0, currentXp: 15_000, tickets: 4 })).toBe(false);

        expect(chooseBrimhavenStep({
            gx: 2, gz: 2, agilityLevel: 25, hp: 3, foodHp: 0, currentXp: 5_000, tickets: 1,
            eligible: true, currentTagged: false, pillar: { gx: 2, gz: 2 }, ticksToNextPillar: 50,
        })).toEqual({ kind: 'leave_for_food' });

        // Standing on active untagged pillar with food -> tag_pillar immediately.
        expect(chooseBrimhavenStep({
            gx: 1, gz: 1, agilityLevel: 25, hp: 10, foodHp: 180, currentXp: 5_000, tickets: 1,
            eligible: true, currentTagged: false, pillar: { gx: 1, gz: 1 }, ticksToNextPillar: 50,
        })).toEqual({ kind: 'tag_pillar' });

        // Below safe HP (4 HP) with food still on cooldown -> never crosses a damaging edge; hops adjacent safe Low Wall.
        const lowHpStep = chooseBrimhavenStep({
            gx: 2, gz: 4, agilityLevel: 10, hp: 4, foodHp: 40, currentXp: 1_000, tickets: 0,
            eligible: false, currentTagged: false, pillar: { gx: 0, gz: 0 }, ticksToNextPillar: 80,
        });
        expect(lowHpStep).toEqual({ kind: 'step_edge', nx: 1, nz: 4, reason: 'idle_wall', inPlace: true });

        // Idle at L25 on (1,1) with abundant cakes -> farms hub Floor Spikes (1,1)-(1,0).
        const idleSpikes = chooseBrimhavenStep({
            gx: 1, gz: 1, agilityLevel: 25, hp: 10, foodHp: 180, currentXp: 5_000, tickets: 1,
            eligible: true, currentTagged: true, pillar: { gx: 1, gz: 1 }, ticksToNextPillar: 55,
        });
        expect(idleSpikes).toEqual({ kind: 'step_edge', nx: 1, nz: 0, reason: 'idle_spikes', inPlace: true });

        // Legacy idle helper remains consistent.
        expect(chooseBrimhavenIdleActivity({ agilityLevel: 1, hp: 10, foodHp: 20, currentXp: 0, tickets: 0, ticksToNextPillar: 60 })).toBe('low_wall');
        expect(chooseBrimhavenIdleActivity({ agilityLevel: 20, hp: 10, foodHp: 20, currentXp: 3_200, tickets: 1, ticksToNextPillar: 60 })).toBe('spikes');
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

    test('computes exact 320 gp coin target for 4 boat fares + 200 gp Brimhaven entry across regions', () => {
        // Default pre-arena Ardougne cakes route: 4x30 boat fares + 200 fee = 320 gp (0 Wydin).
        expect(soloShopCoinsNeeded({ region: 'mainland', agilityLevel: 1, agilityXp: 0, tickets: 0, brimhavenPaid: false }))
            .toBe(SOLO_COINS.boatFare * 4 + SOLO_COINS.brimhavenFee);
        // Legacy Wydin comparison option: 2x30 boat fares + 200 fee + 18 Wydin = 278 gp.
        expect(soloShopCoinsNeeded({ region: 'mainland', agilityLevel: 1, agilityXp: 0, tickets: 0, brimhavenPaid: false, includePreArenaCakes: false, includeWydinFood: true }))
            .toBe(SOLO_COINS.boatFare * 2 + SOLO_COINS.brimhavenFee + SOLO_COINS.wydinFoodReserve);
        expect(soloShopCoinsNeeded({ region: 'ardougne', agilityLevel: 1, agilityXp: 0, tickets: 0, brimhavenPaid: false }))
            .toBe(SOLO_COINS.boatFare * 2 + SOLO_COINS.brimhavenFee);
        expect(soloShopCoinsNeeded({ region: 'karamja', agilityLevel: 52, agilityXp: WILDY_ENTRY_XP, tickets: 0, brimhavenPaid: true }))
            .toBe(SOLO_COINS.boatFare);
        expect(soloShopCoinsNeeded({ region: 'ardougne', agilityLevel: 52, agilityXp: WILDY_ENTRY_XP, tickets: 0, brimhavenPaid: true }))
            .toBe(0);
    });
});

describe('10 HP food thresholds and eating priority', () => {
    test('eats 4-HP cake bites at <= 6 HP (heals to 10/10 with zero waste) and clears partial pieces first', () => {
        expect(soloEatThreshold(10, true)).toBe(6);
        expect(soloEatThreshold(10, false)).toBe(8);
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
        expect(chooseSoloFoodToEat([{ id: SOLO_ITEMS.bread, count: 1, slot: 0 }], 9, 10)).toBeUndefined();
        expect(chooseSoloFoodToEat([{ id: SOLO_ITEMS.bread, count: 1, slot: 0 }], 5, 10)?.id).toBe(SOLO_ITEMS.bread);
        // At 8 of 10 only the banana fits: bread would waste 3 of its 5.
        const road = [{ id: SOLO_ITEMS.bread, count: 1, slot: 0 }, { id: SOLO_ITEMS.banana, count: 1, slot: 1 }];
        expect(chooseSoloFoodToEat(road, 8, 10)?.id).toBe(SOLO_ITEMS.banana);
        expect(chooseSoloFoodToEat(road, 5, 10)?.id).toBe(SOLO_ITEMS.bread);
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

    test('walks through pre-arena Ardougne cakes, Brimhaven Arena, emergency restock, and Wilderness laps', () => {
        const starterRunes = [
            { id: SOLO_ITEMS.airRune, count: 25 },
            { id: SOLO_ITEMS.mindRune, count: 15 },
            { id: SOLO_ITEMS.waterRune, count: 6 },
            { id: SOLO_ITEMS.earthRune, count: 4 },
            { id: SOLO_ITEMS.bodyRune, count: 2 },
        ];
        const cakes19 = Array.from({ length: 19 }, () => ({ id: SOLO_ITEMS.cake, count: 1 })); // 228 HP >= 220
        const cakes15 = Array.from({ length: 15 }, () => ({ id: SOLO_ITEMS.cake, count: 1 })); // 180 HP >= 150

        expect(chooseSoloPhase(baseState({ pos: { worldX: 3094, worldZ: 3106, level: 0 } }))).toBe('tutorial');
        // 180 coins + 73 runes = 253 < 260 -> stay in earn_coins: two boat fares and the arena fee.
        expect(chooseSoloPhase(baseState({ coins: 180, inventory: starterRunes }))).toBe('earn_coins');
        // 190 coins + 73 runes = 263 >= 260 -> travel to Port Sarim -> Karamja.
        expect(chooseSoloPhase(baseState({ coins: 190, inventory: starterRunes }))).toBe('travel_to_brimhaven');
        // Fresh arrival at Musa Point with 290 gp and 8 HP food -> pick bananas beside the road.
        expect(chooseSoloPhase(baseState({
            pos: { worldX: 2956, worldZ: 3146, level: 0 },
            coins: 290,
            inventory: [{ id: SOLO_ITEMS.shrimps, count: 1 }, { id: SOLO_ITEMS.bread, count: 1 }],
        }))).toBe('pick_bananas');
        // The bananas are in the pack -> enter the arena, with no detour to Ardougne.
        expect(chooseSoloPhase(baseState({
            pos: { worldX: 2900, worldZ: 3160, level: 0 },
            coins: 236,
            inventory: Array.from({ length: SOLO_BANANAS }, () => ({ id: SOLO_ITEMS.banana, count: 1 })),
        }))).toBe('brimhaven_arena');
        // In Ardougne pre-52: pickpocket Men to Thieving 5, steal 132 HP of cakes, then sail back to Brimhaven.
        expect(chooseSoloPhase(baseState({ pos: { worldX: 2683, worldZ: 3268, level: 0 }, coins: 260, thievingLevel: 1 }))).toBe('thieve_to_5');
        expect(chooseSoloPhase(baseState({ pos: { worldX: 2669, worldZ: 3310, level: 0 }, coins: 260, thievingLevel: 5, inventory: cakes15.slice(0, 10) }))).toBe('steal_cakes');
        expect(chooseSoloPhase(baseState({ pos: { worldX: 2669, worldZ: 3310, level: 0 }, coins: 260, thievingLevel: 5, inventory: cakes19 }))).toBe('travel_to_brimhaven');
        // Back on Karamja with 228 HP cakes and 230 gp -> enter Brimhaven Arena.
        expect(chooseSoloPhase(baseState({ pos: { worldX: 2775, worldZ: 3234, level: 0 }, coins: 230, inventory: cakes19 }))).toBe('brimhaven_arena');
        // Relogged inside Brimhaven Arena with cakes and < 52 -> continue brimhaven_arena.
        expect(chooseSoloPhase(baseState({
            pos: { worldX: 2783, worldZ: 9568, level: 3 },
            agilityLevel: 35,
            agilityXp: 11_000,
            brimhavenPaid: true,
            inventory: [...cakes15, { id: SOLO_ITEMS.ticket, count: 2 }],
        }))).toBe('brimhaven_arena');
        // Emergency mid-arena food depletion -> leave_brimhaven -> travel_karamja_to_ardougne -> steal_cakes -> return.
        expect(chooseSoloPhase(baseState({
            pos: { worldX: 2783, worldZ: 9568, level: 3 },
            agilityLevel: 25,
            agilityXp: 5_000,
            hp: 3,
            brimhavenPaid: true,
            inventory: [{ id: SOLO_ITEMS.ticket, count: 1 }],
        }))).toBe('leave_brimhaven');
        // Low food alone keeps the account in the arena: its coins do not pay the fee a second time.
        expect(chooseSoloPhase(baseState({
            pos: { worldX: 2783, worldZ: 9568, level: 3 },
            agilityLevel: 40,
            agilityXp: 16_950,
            hp: 7,
            coins: 36,
            brimhavenPaid: true,
            inventory: [{ id: SOLO_ITEMS.ticket, count: 3 }, { id: SOLO_ITEMS.banana, count: 1 }],
        }))).toBe('brimhaven_arena');
        expect(chooseSoloPhase(baseState({
            pos: { worldX: 2809, worldZ: 3192, level: 0 },
            agilityLevel: 25,
            agilityXp: 5_000,
            coins: 30,
            brimhavenPaid: true,
            inventory: [],
        }))).toBe('travel_karamja_to_ardougne');
        // Relogged inside Brimhaven Arena once XP + tickets >= 37,616 -> climb out.
        expect(chooseSoloPhase(baseState({
            pos: { worldX: 2783, worldZ: 9568, level: 3 },
            agilityLevel: 38,
            agilityXp: 14_000,
            brimhavenPaid: true,
            inventory: [{ id: SOLO_ITEMS.ticket, count: 4 }],
        }))).toBe('leave_brimhaven');
        // Relogged outside ladder with 4 tickets -> redeem with Pirate Jackie.
        expect(chooseSoloPhase(baseState({
            pos: { worldX: 2809, worldZ: 3192, level: 0 },
            agilityLevel: 38,
            agilityXp: 14_000,
            coins: 30,
            inventory: [{ id: SOLO_ITEMS.ticket, count: 4 }],
        }))).toBe('redeem_tickets');
        // Agility 52 on Karamja -> sail to Ardougne.
        expect(chooseSoloPhase(baseState({
            pos: { worldX: 2809, worldZ: 3192, level: 0 },
            agilityLevel: 52,
            agilityXp: WILDY_ENTRY_XP,
            coins: 30,
            inventory: cakes15,
        }))).toBe('travel_karamja_to_ardougne');
        // Agility 52 in Ardougne with at least 112 HP leftover cakes -> skip baker and pull lever directly!
        expect(chooseSoloPhase(baseState({
            pos: { worldX: 2683, worldZ: 3268, level: 0 },
            agilityLevel: 52,
            agilityXp: WILDY_ENTRY_XP,
            thievingLevel: 10,
            inventory: cakes15,
        }))).toBe('pull_ardy_lever');
        // Agility 52 in Ardougne with below 112 HP cakes -> top up at baker first.
        expect(chooseSoloPhase(baseState({
            pos: { worldX: 2669, worldZ: 3310, level: 0 },
            agilityLevel: 52,
            agilityXp: WILDY_ENTRY_XP,
            thievingLevel: 10,
            inventory: [{ id: SOLO_ITEMS.cake, count: 4 }],
        }))).toBe('steal_cakes');
        // In Ardougne with at least 112 HP cakes and no slash item -> get_slash_item.
        expect(chooseSoloPhase(baseState({
            pos: { worldX: 2669, worldZ: 3310, level: 0 },
            agilityLevel: 52,
            agilityXp: WILDY_ENTRY_XP,
            thievingLevel: 10,
            equipment: [],
            inventory: cakes15,
        }))).toBe('get_slash_item');
        expect(hasWebSlashItem(cakes15, [{ id: SOLO_ITEMS.bronzeSword, count: 1 }])).toBe(true);
        expect(hasWebSlashItem([...cakes15, { id: SOLO_ITEMS.knife, count: 1 }], [])).toBe(true);
        // Deserted Keep -> wilderness_walk_in; Wildy Gate / course / pit -> wilderness_laps.
        const toWorld = (t: { x: number; z: number; level: number }) => ({ worldX: t.x, worldZ: t.z, level: t.level });
        expect(chooseSoloPhase(baseState({ pos: toWorld(SOLO_TILES.desertedKeepLand), agilityLevel: 52, agilityXp: WILDY_ENTRY_XP, inventory: cakes15 }))).toBe('wilderness_walk_in');
        expect(chooseSoloPhase(baseState({ pos: toWorld(SOLO_TILES.wildyCourseGate), agilityLevel: 52, agilityXp: WILDY_ENTRY_XP, inventory: cakes15 }))).toBe('wilderness_laps');
        expect(chooseSoloPhase(baseState({ pos: { worldX: 3004, worldZ: 3950, level: 0 }, agilityLevel: 80, agilityXp: xpForLevel(80), inventory: [{ id: SOLO_ITEMS.cake, count: 5 }] }))).toBe('wilderness_laps');
        expect(chooseSoloPhase(baseState({ pos: { worldX: 3004, worldZ: 10357, level: 0 }, agilityLevel: 80, agilityXp: xpForLevel(80), inventory: [{ id: SOLO_ITEMS.cake, count: 5 }] }))).toBe('wilderness_laps');
    });

    test('picks the exact Wilderness course obstacle index when resuming mid-course or in the pit', () => {
        expect(pickWildernessResumeStep({ worldX: 3004, worldZ: 3937, level: 0 })).toBe(0);
        expect(pickWildernessResumeStep({ worldX: 3004, worldZ: 3950, level: 0 })).toBe(1);
        expect(pickWildernessResumeStep({ worldX: 3005, worldZ: 3958, level: 0 })).toBe(2);
        expect(pickWildernessResumeStep({ worldX: 2996, worldZ: 3960, level: 0 })).toBe(3);
        expect(pickWildernessResumeStep({ worldX: 2994, worldZ: 3945, level: 0 })).toBe(4);
        expect(pickWildernessResumeStep({ worldX: 3004, worldZ: 10357, level: 0 })).toBe(3);
        expect(DESERTED_KEEP_TO_WILDY_WAY.at(-1)).toEqual({ x: 2998, z: 3916, tol: 1 });
        expect(SOLO_WILDY_FOOD_TARGET_HP).toBeGreaterThanOrEqual(112);
    });
});

describe('Brimhaven Agility Arena 200-seed true-chance Monte Carlo simulation', () => {
    test('reaches Agility 52 across 200 seeds within 1,100 ticks with 0 HP_FLOOR stops and 0 food-outs (pre-arena cakes)', () => {
        const SEEDS = 200;
        const results = [];
        for (let seed = 1; seed <= SEEDS; seed++) {
            results.push(simulateBrimhavenArena(seed, {
                startFoodHp: SOLO_PRE_ARENA_FOOD_TARGET_HP,
                biteHp: 4,
                idleMode: 'spikes_at_20',
                chaseAllPillarsFromLevel: 20,
                opportunisticMaxTicks: 35,
            }));
        }
        const sortedTicks = results.map(r => r.ticks).sort((a, b) => a - b);
        const meanTicks = sortedTicks.reduce((a, b) => a + b, 0) / SEEDS;
        const p50Ticks = sortedTicks[Math.floor(SEEDS * 0.5)]!;
        const p90Ticks = sortedTicks[Math.ceil(SEEDS * 0.9) - 1]!;
        const maxTicks = sortedTicks[SEEDS - 1]!;
        const meanDmg = results.reduce((a, r) => a + r.damageTaken, 0) / SEEDS;
        const meanTix = results.reduce((a, r) => a + r.tickets, 0) / SEEDS;
        const minFood = Math.min(...results.map(r => r.foodRemaining));
        const restocks = results.filter(r => r.restocks > 0).length;
        const hpStops = results.filter(r => r.hpFloorStopped).length;
        const reached = results.filter(r => r.reached52).length;

        console.log(
            `BRIMHAVEN_SIM_200 seeds=${SEEDS} reached=${reached}/${SEEDS} mean=${meanTicks.toFixed(1)} p50=${p50Ticks} p90=${p90Ticks} max=${maxTicks} meanDmg=${meanDmg.toFixed(1)} meanTickets=${meanTix.toFixed(2)} minFoodLeft=${minFood} restocks=${restocks} hpFloorStops=${hpStops}`,
        );

        expect(reached).toBe(SEEDS);
        expect(hpStops).toBe(0);
        expect(restocks).toBe(0);
        expect(meanTicks).toBeLessThanOrEqual(1100);
        expect(p90Ticks).toBeLessThanOrEqual(1100);
        expect(minFood).toBeGreaterThan(0);
    });

    test('reaches Agility 52 on edges that cannot hurt when it starts low on food, with no exit', () => {
        const results = [];
        for (let seed = 1; seed <= 40; seed++) {
            results.push(simulateBrimhavenArena(seed, {
                startFoodHp: 16,
                biteHp: 4,
                idleMode: 'low_wall',
                chaseAllPillarsFromLevel: 20,
                restockRoundTripTicks: 240,
                restockFoodHp: 180,
            }));
        }
        expect(results.every(r => r.reached52)).toBe(true);
        expect(results.every(r => !r.hpFloorStopped)).toBe(true);
        expect(results.every(r => r.restocks === 0)).toBe(true);
    });
});

describe('Wiring and bench case registration checks', () => {
    test('registers solo: true bench cases and wires SOLO_ARENA, reachable checks, and level-aware pathing', () => {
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

        const routeSrc = readFileSync(join(ROOT, 'scripts/agility-solo-route.ts'), 'utf8');
        expect(routeSrc).toContain('SOLO_ARENA t=');
        expect(routeSrc).toContain('chooseBrimhavenStep(');
        expect(routeSrc).toContain('planBrimhavenPath(');
        expect(routeSrc).toContain('pillar.reachable !== false');
        expect(routeSrc).not.toContain('bfsNextPlatform');
    });
});

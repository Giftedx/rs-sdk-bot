import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { leaveBank } from '../../packages/core/src/bank-trip';
import { componentId } from '../../packages/core/src/logout';
import { LIVE_SERVER } from '../../packages/core/src/websocket-proxy';
import { MSB_SPECIAL_COST } from '../../packages/workers/src/combat/cannon';
import { noTargetReason } from '../../packages/workers/src/combat/tick-combat';
import { CANDLE_COINS } from '../../packages/workers/src/market/iron-arrow-supply';
import { coinRepairStep } from '../ironman-live-run/plan-row-live';
import { ikovRootsSpent, CANDLE_PRICE, candleCoins, candleLack, prepSharks, firedArrowsKill, huntRefusalStep, refusedTargetTicks, huntsOnInPlace, HUNT_MEALS, mealWhileWaiting, waitsForAttack, turnsBackForDrop, wantsArrowPile, wearsPickedArrows, HUNT_ARROW_PILE, HOBGOBLIN_HITPOINTS, ikovPrepDone, hunterBuysSword, HOBGOBLIN_TBWT_SPEARS, canPrepMiscLumbridgeTele, castTeleportTo, goldRingMenu, HOBGOBLIN_SITES, hobgoblinCrowd, hobgoblinInBounds, ICE_HOBGOBLIN_SPAWNS, pickHobgoblinSite, PENINSULA_HOBGOBLIN_SPAWNS, idleRecenterTile, ikovBigBonesTarget, ikovBowStringReserve, ikovResumeBank, ikovSouthWall, magicShortbowMakeable, peninsulaHobgoblinInBounds, shouldFireMsbSpec, questRanarrs, shouldPrelootForQuest, shouldWaitForKillDrop } from './frem-ikov-misc-prep';
import { amuletMenu, DOMMIK_SHOP, planAmulet } from '../../packages/workers/src/bank-artisan/amulet-trip';

const PENINSULA_SPOT = { x: 2911, z: 3281 };

test('the shark step does nothing in the house of the Seer: the pack is in the bank, and the trial has no way to it', async () => {
    // Any other member of the session throws.
    const s = { sdk: { getState: () => ({ player: { worldX: 2629, worldZ: 3661, level: 2 } }) } } as unknown as Parameters<typeof prepSharks>[0];
    expect(await prepSharks(s, 100)).toBeUndefined();
});

test('a purse of 17 coins pays for the ikov candle, which costs 4 at most', () => {
    expect(CANDLE_PRICE).toBe(4);
    expect(candleCoins(0, 17)).toBe(17);
    expect(candleCoins(0, 500)).toBe(20);
    expect(candleCoins(5, 500)).toBe(15);
    expect(candleCoins(20, 0)).toBe(0);
    expect(candleCoins(4, 0)).toBe(0);
    expect(candleCoins(1, 2)).toBeUndefined();
    // The arrow purchase of the row before keeps this price.
    expect(CANDLE_COINS).toBe(CANDLE_PRICE);
});

test('a purse that does not pay for the ikov candle gets a coin farm, and the step plays again', () => {
    const view = { skills: { Thieving: 13_034_431 }, completeQuests: new Set<string>(), coins: 3 };
    const farm = coinRepairStep('scripts/route/frem-ikov-misc-prep.ts ikov', `RESULT fail frem-ikov-misc-prep Error: ${candleLack(3)}`, view);
    expect(farm).toContain('thieving knights TARGET_COINS=');
});

test('the peninsula hobgoblin bounds hold every spawn, and the spot sees every spawn', () => {
    for (const sp of PENINSULA_HOBGOBLIN_SPAWNS) {
        expect(peninsulaHobgoblinInBounds(sp)).toBe(true);
        expect(Math.max(Math.abs(sp.x - PENINSULA_SPOT.x), Math.abs(sp.z - PENINSULA_SPOT.z))).toBeLessThanOrEqual(15);
    }
    // The old bounds (x 2900-2916, z 3272-3296) left out the two south spawns.
    expect(peninsulaHobgoblinInBounds({ x: 2917, z: 3269 })).toBe(true);
    expect(peninsulaHobgoblinInBounds({ x: 2920, z: 3266 })).toBe(true);
    expect(peninsulaHobgoblinInBounds({ x: 2946, z: 3368 })).toBe(false);
});

test('the peninsula spawn list matches the server map square m45_51', () => {
    const map = join(import.meta.dir, '../../vendor/rs-sdk/server/content/maps/m45_51.jm2');
    if (!existsSync(map)) return;
    const npcSection = readFileSync(map, 'utf8').split('==== NPC ====')[1]!.split('====')[0]!;
    const spawns = npcSection
        .split(/\r?\n/)
        .map(line => /^0 (\d+) (\d+): (122|123)$/.exec(line.trim()))
        .filter((m): m is RegExpExecArray => m !== null)
        .map(m => ({ x: 45 * 64 + Number(m[1]), z: 51 * 64 + Number(m[2]) }));
    expect(spawns.sort((a, b) => a.x - b.x || a.z - b.z)).toEqual([...PENINSULA_HOBGOBLIN_SPAWNS].sort((a, b) => a.x - b.x || a.z - b.z));
});

test('the ice dungeon spawn list matches the server map square m47_149, and its spot sees every spawn', () => {
    const { spot } = HOBGOBLIN_SITES['ice-dungeon'];
    for (const sp of ICE_HOBGOBLIN_SPAWNS) {
        expect(hobgoblinInBounds('ice-dungeon', sp)).toBe(true);
        expect(Math.max(Math.abs(sp.x - spot.x), Math.abs(sp.z - spot.z))).toBeLessThanOrEqual(15);
    }
    // The pirates east of the hobgoblins.
    expect(hobgoblinInBounds('ice-dungeon', { x: 3044, z: 9581 })).toBe(false);
    const map = join(import.meta.dir, '../../vendor/rs-sdk/server/content/maps/m47_149.jm2');
    if (!existsSync(map)) return;
    const spawns = readFileSync(map, 'utf8').split('==== NPC ====')[1]!.split('====')[0]!.split(/\r?\n/)
        .map(line => /^0 (\d+) (\d+): (122|123)$/.exec(line.trim()))
        .filter((m): m is RegExpExecArray => m !== null)
        .map(m => ({ x: 47 * 64 + Number(m[1]), z: 149 * 64 + Number(m[2]) }));
    expect(spawns).toEqual([...ICE_HOBGOBLIN_SPAWNS]);
});

test('the farm leaves the peninsula for the ice dungeon when three or more players share it', () => {
    const at = (peninsula: number, ice: number) => pickHobgoblinSite({ peninsula, 'ice-dungeon': ice }, 20);
    expect(at(0, 0)).toBe('peninsula');
    expect(at(1, 0)).toBe('peninsula');
    expect(at(2, 0)).toBe('peninsula');
    expect(at(3, 0)).toBe('ice-dungeon');
    expect(at(4, 0)).toBe('ice-dungeon');
    expect(at(4, 1)).toBe('peninsula');
    // Too few roots left to pay for the longer walk.
    expect(pickHobgoblinSite({ peninsula: 3, 'ice-dungeon': 0 }, 0.5)).toBe('peninsula');
});

test('the census counts the other players at each site on the live server only', async () => {
    const rows = [[1, 'Steve044', 2917, 3270, 0, 60], [2, 'NotHaggis', 2911, 3281, 0, 123], [3, 'Icy', 3012, 9580, 0, 60], [4, 'Upstairs', 2911, 3281, 1, 60]] as never;
    expect(await hobgoblinCrowd('NotHaggis', LIVE_SERVER, async () => rows)).toEqual({ peninsula: 1, 'ice-dungeon': 1 });
    expect(await hobgoblinCrowd('NotHaggis', 'localhost', async () => rows)).toBeNull();
    expect(await hobgoblinCrowd('NotHaggis', LIVE_SERVER, async () => { throw Error('feed'); })).toBeNull();
});

test('a tick with no target names its reason', () => {
    const npc = { hp: 29, reachable: true, distance: 4, taken: false, failed: false };
    expect(noTargetReason([])).toBe('none-in-view');
    expect(noTargetReason([{ ...npc, hp: 0 }])).toBe('dying');
    expect(noTargetReason([{ ...npc, taken: true }, { ...npc, hp: 0 }])).toBe('other-player');
    expect(noTargetReason([{ ...npc, taken: true }, { ...npc, failed: true }])).toBe('retry-later');
    expect(noTargetReason([{ ...npc, reachable: false }])).toBe('out-of-reach');
});

test('idleRecenterTile walks back to the spot only from beyond the radius', () => {
    expect(idleRecenterTile({ worldX: 2911, worldZ: 3283 }, PENINSULA_SPOT, 2)).toBeUndefined();
    expect(idleRecenterTile({ worldX: 2907, worldZ: 3291 }, PENINSULA_SPOT, 2)).toEqual(PENINSULA_SPOT);
    expect(idleRecenterTile(null, PENINSULA_SPOT, 2)).toBeUndefined();
});

test('Ikov returns to the mapped giant room from the final bone using world coordinates', () => {
    const drop = { x: 48, z: 53, worldX: 3112, worldZ: 9829, level: 0 };
    expect(ikovSouthWall(drop)).toBe(true);
    expect(ikovSouthWall({ ...drop, worldZ: 9830 })).toBe(false);
    expect(ikovSouthWall({ ...drop, worldX: 2835 })).toBe(false);
    expect(ikovSouthWall({ ...drop, level: 1 })).toBe(false);
    expect(ikovSouthWall(null)).toBe(false);
});

test('ikovBowStringReserve keeps 1 bow string reserved until Magic shortbow (861) is owned', () => {
    expect(ikovBowStringReserve(0)).toBe(1);
    expect(ikovBowStringReserve(1)).toBe(0);
});

test('quest-ikov retains the player knife after picking up Boots of Lightness', () => {
    const src = readFileSync(join(import.meta.dir, '../generated/quest-ikov.ts'), 'utf8');
    expect(src).toContain('await drop([ITEM.candle]);');
    expect(src).not.toContain('await drop([ITEM.knife, ITEM.candle]);');
});

test('magicShortbowMakeable needs Fletching 80, a bow string, and a log with a knife or an unstrung bow', () => {
    const kit = { fletching: 99, owned: 0, unstrung: 0, logs: 1, strings: 1, knife: 1 };
    expect(magicShortbowMakeable(kit)).toBe(true);
    expect(magicShortbowMakeable({ ...kit, fletching: 79 })).toBe(false);
    expect(magicShortbowMakeable({ ...kit, owned: 1 })).toBe(false);
    expect(magicShortbowMakeable({ ...kit, strings: 0 })).toBe(false);
    expect(magicShortbowMakeable({ ...kit, knife: 0 })).toBe(false);
    expect(magicShortbowMakeable({ ...kit, logs: 0 })).toBe(false);
    expect(magicShortbowMakeable({ ...kit, logs: 0, knife: 0, unstrung: 1 })).toBe(true);
});

test('a session that ended on the hobgoblin peninsula resumes at Falador West, not Seers', () => {
    // Live IronKilt plan-44: the session dropped at (2909,3287) mid-kills; the Seers bank walk from there failed to plan.
    expect(ikovResumeBank({ worldX: 2909, worldZ: 3287, level: 0 })).toEqual({ x: 2946, z: 3368, level: 0 });
    expect(ikovResumeBank({ worldX: 3012, worldZ: 9580, level: 0 })).toEqual({ x: 2946, z: 3368, level: 0 });
    expect(ikovResumeBank({ worldX: 2948, worldZ: 3370, level: 0 })).toEqual({ x: 2946, z: 3368, level: 0 });
    expect(ikovResumeBank({ worldX: 3094, worldZ: 3493, level: 0 })).toEqual({ x: 3094, z: 3491, level: 0 });
    // A fresh arrival from Rellekka, and a player upstairs, go to Seers.
    expect(ikovResumeBank({ worldX: 2643, worldZ: 3676, level: 0 })).toBeUndefined();
    expect(ikovResumeBank({ worldX: 2909, worldZ: 3287, level: 1 })).toBeUndefined();
    expect(ikovResumeBank(undefined)).toBeUndefined();
    // Live HaggisNew: a stop file ended the hunt on the Falador Teleport tile with 8 roots in the pack.
    expect(ikovResumeBank({ worldX: 2965, worldZ: 3380, level: 0 }, 8)).toEqual({ x: 2946, z: 3368, level: 0 });
    expect(ikovResumeBank({ worldX: 2965, worldZ: 3380, level: 0 })).toBeUndefined();
    expect(ikovResumeBank({ worldX: 2643, worldZ: 3676, level: 0 }, 8)).toBeUndefined();
});

test('the ring mould walk ends beside Dommik in Al Kharid (his spawn 3322,3194, maps/m51_49.jm2)', () => {
    expect(Math.max(Math.abs(DOMMIK_SHOP.x - 3322), Math.abs(DOMMIK_SHOP.z - 3194))).toBeLessThanOrEqual(2);
    expect(DOMMIK_SHOP.level).toBe(0);
});

test('the gold ring is Make 1 on slot 0 of the furnace ring menu, a component the interface pack holds', () => {
    expect(goldRingMenu()).toEqual({ component: 'crafting_jewelry:rings_inv', slot: 0, option: 1 });
    expect(componentId(goldRingMenu().component)).toBeGreaterThan(0);
});

test('shouldFireMsbSpec enforces Rev 289 35% energy, >=2 arrows, MSB worn, fresh target HP, and 3t cooldown', () => {
    const base = { weaponId: 861, ammoCount: 100, energy: MSB_SPECIAL_COST, enabled: 0, targetHp: 29, now: 100, lastSpecAt: 90 };
    expect(shouldFireMsbSpec(base)).toBe(true);
    expect(shouldFireMsbSpec({ ...base, targetHp: null })).toBe(true);
    expect(shouldFireMsbSpec({ ...base, energy: 349 })).toBe(false);
    expect(shouldFireMsbSpec({ ...base, enabled: 1 })).toBe(false);
    expect(shouldFireMsbSpec({ ...base, ammoCount: 1 })).toBe(false);
    expect(shouldFireMsbSpec({ ...base, weaponId: 857 })).toBe(false);
    expect(shouldFireMsbSpec({ ...base, targetHp: 11 })).toBe(false);
    expect(shouldFireMsbSpec({ ...base, lastSpecAt: 98 })).toBe(false);
});

test('the walk to the next hobgoblin turns back for a drop only while the target is unhurt and farther from it', () => {
    // Live HaggisNew: the root of (3006,9593) showed with the player at (3009,9595) on the way to a hobgoblin at (3021,9591).
    expect(turnsBackForDrop({ targetHurt: false, playerToDrop: 3, targetToDrop: 15 })).toBe(true);
    // The root of (3007,9578) showed at (3011,9580) on the way to (3017,9595).
    expect(turnsBackForDrop({ targetHurt: false, playerToDrop: 4, targetToDrop: 17 })).toBe(true);
    expect(turnsBackForDrop({ targetHurt: true, playerToDrop: 3, targetToDrop: 15 })).toBe(false);
    expect(turnsBackForDrop({ targetHurt: false, playerToDrop: 1, targetToDrop: 3 })).toBe(false);
    expect(turnsBackForDrop({ targetHurt: false, playerToDrop: 9, targetToDrop: 6 })).toBe(false);
});

test('a session that ended at a hobgoblin site hunts on in place with the sword worn and room for the roots', () => {
    const at = { site: 'ice-dungeon' as const, weapon: 1331, freeSlots: 18, limps: 8 };
    expect(huntsOnInPlace(at)).toBe(true);
    expect(huntsOnInPlace({ ...at, site: undefined })).toBe(false);
    expect(huntsOnInPlace({ ...at, weapon: 861 })).toBe(false);
    expect(huntsOnInPlace({ ...at, weapon: undefined })).toBe(false);
    expect(huntsOnInPlace({ ...at, freeSlots: 11 })).toBe(false);
    expect(huntsOnInPlace({ ...at, limps: 20 })).toBe(false);
});

test('shouldWaitForKillDrop skips intermediate death-anim stalls until final drop or full pack', () => {
    expect(shouldWaitForKillDrop({ expectsDropOnKill: true, nearFinalDrop: false, invLength: 10 })).toBe(false);
    expect(shouldWaitForKillDrop({ expectsDropOnKill: true, nearFinalDrop: false, invLength: 27 })).toBe(true);
    expect(shouldWaitForKillDrop({ expectsDropOnKill: true, nearFinalDrop: true, invLength: 5 })).toBe(true);
    expect(shouldWaitForKillDrop({ expectsDropOnKill: false, nearFinalDrop: true, invLength: 5 })).toBe(true);
    expect(shouldWaitForKillDrop({ expectsDropOnKill: false, nearFinalDrop: false, invLength: 27 })).toBe(false);
});

test('ikovBigBonesTarget skips Edgeville Hill Giants when downstream Prayer XP covers 99 and computes exact shortfall otherwise', () => {
    const base = {
        prayerXp: 303_125,
        rangedXp: 195_400,
        ikovComplete: false,
        priestInPerilComplete: false,
        legendsComplete: false,
    };
    // MoreHaggis plan-47 state: 303,125 + 49*1,800 (ranged-dragons) + 35,150 (Priest in Peril) + 573,750 (Legends 3x) = 1,000,225 >= 998,458.
    expect(ikovBigBonesTarget(base)).toBe(0);
    // Already 99 Prayer -> 0.
    expect(ikovBigBonesTarget({ ...base, prayerXp: 998_458, rangedXp: 998_458, ikovComplete: true, priestInPerilComplete: true, legendsComplete: true })).toBe(0);
    // Missing 7,500 Prayer XP -> ceil((998,458 - (294,000 + 88,200 + 35,150 + 573,750)) / 375) = ceil(7,358 / 375) = 20 Big bones.
    expect(ikovBigBonesTarget({ ...base, prayerXp: 294_000 })).toBe(20);
    // Ranged already 99 (no blue dragons to bury) -> capped at MIN_BIG_BONES (35).
    expect(ikovBigBonesTarget({ ...base, rangedXp: 998_458 })).toBe(35);
    // Priest in Peril or Legends already done -> needs Big bones (capped at 35).
    expect(ikovBigBonesTarget({ ...base, priestInPerilComplete: true })).toBe(35);
    expect(ikovBigBonesTarget({ ...base, legendsComplete: true })).toBe(35);

    const src = readFileSync(join(import.meta.dir, './frem-ikov-misc-prep.ts'), 'utf8');
    expect(src).toContain('ikovBigBonesTarget(');
    expect(src).toContain('VARROCK_AND_FALADOR_TELE_RUNES');
    expect(src).toContain("comp: 'magic:falador_teleport'");
});

test('the amulet menus target Make 1 on the gem slots of crafting_jewelry:amulets_inv', () => {
    expect(amuletMenu('amulet_of_power')).toEqual({ component: 'crafting_jewelry:amulets_inv', slot: 4, option: 1 });
    expect(amuletMenu('amulet_of_strength')).toEqual({ component: 'crafting_jewelry:amulets_inv', slot: 3, option: 1 });
    expect(componentId('magic:enchant_lvl3')).toBeGreaterThan(0);
    expect(componentId('magic:enchant_lvl4')).toBeGreaterThan(0);
});

test('planAmulet preserves Legends, Watch Tower, Family Crest, and Runecraft reserves', () => {
    // Exact MoreHaggis plan-47 state (post-horror 99 earths, post-plan-46 5 cosmics, 4 diamonds, 4 gold bars).
    const base = {
        needGoldRing: true,
        ownedAsGood: 0,
        craftingLevel: 99,
        magicLevel: 94,
        runecraftLevel: 50,
        gems: 4,
        cosmics: 5,
        runes: 99,
        goldBars: 4,
        amuletMoulds: 0,
        ballsOfWool: 0,
        shears: 1,
        hasPickaxe: true,
        legendsDone: false,
        watchtowerDone: false,
        familyCrestDone: false,
    };
    expect(planAmulet('amulet_of_power', base)).toEqual({
        craft: true,
        goldBarsToWithdraw: 1,
        goldOresToMine: 1,
        needAmuletMould: true,
        needShearWool: true,
        reason: 'ok',
    });
    // With >= 5 gold bars banked, withdraws 2 bars and skips mining gold ore.
    expect(planAmulet('amulet_of_power', { ...base, goldBars: 5, ballsOfWool: 1 })).toEqual({
        craft: true,
        goldBarsToWithdraw: 2,
        goldOresToMine: 0,
        needAmuletMould: true,
        needShearWool: false,
        reason: 'ok',
    });
    // Strict reserve gates: must not steal Legends/RC cosmics, Legends diamond, or Family Crest earths.
    expect(planAmulet('amulet_of_power', { ...base, cosmics: 4 }).craft).toBe(false);
    expect(planAmulet('amulet_of_power', { ...base, cosmics: 4, runecraftLevel: 99 }).craft).toBe(true);
    expect(planAmulet('amulet_of_power', { ...base, gems: 1 }).craft).toBe(false);
    expect(planAmulet('amulet_of_power', { ...base, gems: 1, legendsDone: true }).craft).toBe(true);
    expect(planAmulet('amulet_of_power', { ...base, runes: 24 }).craft).toBe(false);
    expect(planAmulet('amulet_of_power', { ...base, runes: 25 }).craft).toBe(true);
    expect(planAmulet('amulet_of_power', { ...base, ownedAsGood: 1 }).craft).toBe(false);
    expect(planAmulet('amulet_of_power', { ...base, craftingLevel: 69 }).craft).toBe(false);
    expect(planAmulet('amulet_of_power', { ...base, magicLevel: 56 }).craft).toBe(false);
    expect(planAmulet('amulet_of_power', { ...base, shears: 0, ballsOfWool: 0 }).craft).toBe(false);
    expect(planAmulet('amulet_of_power', { ...base, hasPickaxe: false }).craft).toBe(false);
    // Strength takes a ruby and 5 fire runes. The earth runes of Family Crest do not count.
    expect(planAmulet('amulet_of_strength', { ...base, runes: 5 }).craft).toBe(true);
    expect(planAmulet('amulet_of_strength', { ...base, runes: 4 }).craft).toBe(false);
});

test('canPrepMiscLumbridgeTele teleports from Seers when runes and law reserves are met', () => {
    const base = {
        pos: { worldX: 2727, worldZ: 3493, level: 0 },
        magicLevel: 94,
        coins: 28000,
        laws: 79,
        airs: 100,
        earths: 99,
        reservedEarths: 25,
    };
    expect(canPrepMiscLumbridgeTele(base)).toBe(true);
    expect(canPrepMiscLumbridgeTele({ ...base, pos: { worldX: 3269, worldZ: 3167, level: 0 } })).toBe(false);
    expect(canPrepMiscLumbridgeTele({ ...base, laws: 10 })).toBe(false);
    expect(canPrepMiscLumbridgeTele({ ...base, earths: 25 })).toBe(false);
    expect(canPrepMiscLumbridgeTele({ ...base, magicLevel: 30 })).toBe(false);
});

test('a hobgoblin hunt takes 1 spear and 1 guam for later quests without forcing an extra bank trip', () => {
    expect(HOBGOBLIN_TBWT_SPEARS).toEqual([1239, 1241]);
    // Standard peninsula trip: 1 food + 3 Falador tele rune stacks = 24 free slots > 20 limpwurts -> loot 1 spear.
    expect(shouldPrelootForQuest({ questComplete: false, owned: 0, freeSlots: 24, remainingRequiredSlots: 20 })).toBe(true);
    // Still room when 2 free slots remain for 1 remaining limpwurt root.
    expect(shouldPrelootForQuest({ questComplete: false, owned: 0, freeSlots: 2, remainingRequiredSlots: 1 })).toBe(true);
    // Never steal the final slot needed for required limpwurts/law rune.
    expect(shouldPrelootForQuest({ questComplete: false, owned: 0, freeSlots: 20, remainingRequiredSlots: 20 })).toBe(false);
    expect(shouldPrelootForQuest({ questComplete: false, owned: 0, freeSlots: 1, remainingRequiredSlots: 1 })).toBe(false);
    // Never loot once one is owned or the quest is complete.
    expect(shouldPrelootForQuest({ questComplete: false, owned: 1, freeSlots: 24, remainingRequiredSlots: 20 })).toBe(false);
    expect(shouldPrelootForQuest({ questComplete: true, owned: 0, freeSlots: 24, remainingRequiredSlots: 20 })).toBe(false);
});

test("the hobgoblin hunt keeps a ranarr for Eadgar's Ruse and one for Legends' Quest, and never in a slot of a root", () => {
    const want = questRanarrs(() => false), take = (owned: number, freeSlots: number, n = want) => shouldPrelootForQuest({ questComplete: false, owned, want: n, freeSlots, remainingRequiredSlots: 20 });
    expect(want).toBe(2);
    expect([take(0, 24), take(1, 24), take(2, 24)]).toEqual([true, true, false]);
    expect(take(0, 20)).toBe(false);
    expect(questRanarrs(q => q === "Eadgar's Ruse")).toBe(1);
    expect(take(0, 24, questRanarrs(() => true))).toBe(false);
});

test('castTeleportTo waits for bankShut after leaveBank instead of sending same-tick IfButton while modal=5', async () => {
    const makeSession = () => {
        let tick = 4830;
        let bankOpen = true;
        let pos = { worldX: 2727, worldZ: 3493, level: 0 };
        const listeners = new Set<() => void>();
        const sent: Array<{ tick: number; type: string; bankOpen: boolean }> = [];
        const s: any = {
            tick: () => tick,
            onTick: (cb: () => void) => {
                listeners.add(cb);
                return () => listeners.delete(cb);
            },
            sdk: {
                getState: () => ({ tick, bank: { isOpen: bankOpen }, player: pos }),
                getInventory: () => [],
            },
            direct: async (action: { type: string }) => {
                sent.push({ tick, type: action.type, bankOpen });
                if (action.type === 'closeModal') {
                    queueMicrotask(() => {
                        tick++;
                        bankOpen = false;
                        for (const cb of [...listeners]) cb();
                    });
                } else if (action.type === 'clickComponent' && !bankOpen) {
                    queueMicrotask(() => {
                        tick += 3;
                        pos = { worldX: 3222, worldZ: 3218, level: 0 };
                        for (const cb of [...listeners]) cb();
                    });
                }
            },
        };
        return { s, sent };
    };

    // Case 1: leaveBank already fired on tick 4830 — must not send a second closeModal, and must wait until bankOpen=false.
    const a = makeSession();
    await leaveBank(a.s);
    const okA = await castTeleportTo(a.s, 'magic:lumbridge_teleport', { x: 3222, z: 3218 });
    expect(okA).toBe(true);
    expect(a.sent).toEqual([
        { tick: 4830, type: 'closeModal', bankOpen: true },
        { tick: 4831, type: 'clickComponent', bankOpen: false },
    ]);

    // Case 2: bank still open without prior leaveBank — closes once, waits for !bankOpen, then casts.
    const b = makeSession();
    const okB = await castTeleportTo(b.s, 'magic:lumbridge_teleport', { x: 3222, z: 3218 });
    expect(okB).toBe(true);
    expect(b.sent).toEqual([
        { tick: 4830, type: 'closeModal', bankOpen: true },
        { tick: 4831, type: 'clickComponent', bankOpen: false },
    ]);
});

test('a bow hunt buys no sword', () => {
    expect(hunterBuysSword({ style: 'ranged', ownsFastMelee: false, coins: 9000 })).toBe(false);
    expect(hunterBuysSword({ style: 'melee', ownsFastMelee: false, coins: 9000 })).toBe(true);
    expect(hunterBuysSword({ style: 'melee', ownsFastMelee: true, coins: 9000 })).toBe(false);
    expect(hunterBuysSword({ style: 'melee', ownsFastMelee: false, coins: 2149 })).toBe(false);
});

test('a session that ended inside the Temple of Ikov with the kit has no prep left', () => {
    // Live NotHaggis plan-48: the prep ran again at (2654,9767) and found no route to Seers.
    const kit = (id: number) => (id === 225 ? 20 : [86, 946, 33].includes(id) ? 1 : 0);
    expect(ikovPrepDone({ worldX: 2654, worldZ: 9767, level: 0 }, kit)).toBe(true);
    expect(ikovPrepDone({ worldX: 2654, worldZ: 9767, level: 0 }, () => 0)).toBe(false);
    expect(ikovPrepDone({ worldX: 2727, worldZ: 3492, level: 0 }, kit)).toBe(false);
    expect(ikovPrepDone(null, kit)).toBe(false);
});

test('the hobgoblin hitpoints match the server NPC config', () => {
    const file = join(import.meta.dir, '../../vendor/rs-sdk/server/content/scripts/_unpack/225/all.npc');
    if (!existsSync(file)) return;
    const text = readFileSync(file, 'utf8');
    for (const [id, name] of [[122, 'hobgoblin_unarmed'], [123, 'hobgoblin_armed']] as const) {
        const block = text.split(`[${name}]`)[1]!.split(/\r?\n\[/)[0]!;
        expect(HOBGOBLIN_HITPOINTS[id]).toBe(Number(/^hitpoints=(\d+)/m.exec(block)![1]));
    }
});

test('a bow hunt leaves a target once the XP of its fired arrows covers the hitpoints', () => {
    expect(firedArrowsKill({ hitpoints: 29, rangedXpGained: 2_800 })).toBe(false);
    expect(firedArrowsKill({ hitpoints: 29, rangedXpGained: 2_900 })).toBe(true);
    // A target that other fire already hurt starts at its own hitpoints.
    expect(firedArrowsKill({ hitpoints: 4, rangedXpGained: 400 })).toBe(true);
    expect(firedArrowsKill({ hitpoints: undefined, rangedXpGained: 9_999 })).toBe(false);
    expect(firedArrowsKill({ hitpoints: 0, rangedXpGained: 0 })).toBe(false);
});

test('a refused attack of the hunt ends the wait for that fight', () => {
    const refusal = (text: string, observationId = 490, sender = '') => [{ type: sender ? 2 : 0, text, sender, tick: 362, observationId }];
    const at = { cursor: 480, stateTick: 362, lastDamageTick: 361 };
    // The dying hobgoblin hit at tick 361, so the game refuses each other target up to tick 369.
    expect(huntRefusalStep({ ...at, messages: refusal("I'm already under attack!") })).toEqual({ kind: 'wait', ticks: 7 });
    expect(huntRefusalStep({ ...at, stateTick: 375, messages: refusal("I'm already under attack!") })).toEqual({ kind: 'wait', ticks: 1 });
    expect(huntRefusalStep({ ...at, attackerIndex: 5788, messages: refusal("I'm already under attack!") })).toEqual({ kind: 'fight-attacker', npcIndex: 5788 });
    expect(huntRefusalStep({ ...at, messages: refusal('Someone else is fighting that.') })).toEqual({ kind: 'block', ticks: 8 });
    // An old message, another message and the words of a player are no refusal.
    expect(huntRefusalStep({ ...at, messages: refusal("I'm already under attack!", 480) })).toBeNull();
    expect(huntRefusalStep({ ...at, messages: refusal('Oh dear, you are low on arrows.') })).toBeNull();
    expect(huntRefusalStep({ ...at, messages: refusal("I'm already under attack!", 490, 'Someone') })).toBeNull();
});

test('a refused target leaves the choice while the NPC that hit the player is fought', () => {
    expect(refusedTargetTicks({ kind: 'fight-attacker', npcIndex: 5790 })).toBe(8);
    expect(refusedTargetTicks({ kind: 'block', ticks: 5 })).toBe(5);
    // The clicked target stays the next one when only the combat window of a dead NPC holds the attack back.
    expect(refusedTargetTicks({ kind: 'wait', ticks: 7 })).toBe(0);
});

test('a refused attack goes out again when the killed hobgoblin falls, not 8 ticks after its last hit', () => {
    const at = { now: 914, until: 919, fallen: 5788 };
    expect(waitsForAttack({ ...at, npcs: [{ index: 5788, hp: 6 }] })).toBe(true);
    expect(waitsForAttack({ ...at, npcs: [{ index: 5788, hp: 0 }] })).toBe(false);
    expect(waitsForAttack({ ...at, npcs: [{ index: 5790, hp: 29 }] })).toBe(false);
    // The hit came from another NPC than a killed one: the 8 ticks hold.
    expect(waitsForAttack({ ...at, fallen: undefined, npcs: [] })).toBe(true);
    expect(waitsForAttack({ ...at, now: 919, npcs: [{ index: 5788, hp: 6 }] })).toBe(false);
});

test('the hunt takes four meals and eats one in a refused attack only when it heals in full', () => {
    // 20 roots, the three runes of the teleport and one spare slot for the item of a later quest.
    expect(28 - 20 - 3 - HUNT_MEALS).toBe(1);
    const items = [{ id: 225, slot: 0 }, { id: 329, slot: 5 }];
    // A salmon heals 9.
    expect(mealWhileWaiting({ hp: 70, maxHp: 79, items })).toBe(5);
    expect(mealWhileWaiting({ hp: 71, maxHp: 79, items })).toBeUndefined();
    expect(mealWhileWaiting({ hp: 50, maxHp: 79, items: [{ id: 225, slot: 0 }] })).toBeUndefined();
});

test('a bow hunt picks up its own arrows and wears them before the quiver is empty', () => {
    const kit = { arrow: 884, least: HUNT_ARROW_PILE, room: true };
    expect(wantsArrowPile({ id: 884, count: 5, distance: 4 }, kit)).toBe(true);
    // A small or far pile, a full pack, another arrow and a melee hunt.
    expect([{ id: 884, count: 3, distance: 1 }, { id: 884, count: 9, distance: 9 }, { id: 882, count: 9, distance: 1 }].map(g => wantsArrowPile(g, kit))).toEqual([false, false, false]);
    expect(wantsArrowPile({ id: 884, count: 9, distance: 1 }, { ...kit, room: false })).toBe(false);
    expect(wantsArrowPile({ id: 884, count: 9, distance: 1 }, { ...kit, arrow: undefined })).toBe(false);
    expect(wantsArrowPile({ id: 884, count: 9, distance: 1 }, { ...kit, least: 0 })).toBe(false);
    expect(wearsPickedArrows({ quiver: 19, pack: 40, freeSlots: 5 })).toBe(true);
    expect(wearsPickedArrows({ quiver: 0, pack: 0, freeSlots: 5 })).toBe(false);
    expect(wearsPickedArrows({ quiver: 300, pack: 40, freeSlots: 5 })).toBe(false);
    expect(wearsPickedArrows({ quiver: 300, pack: 40, freeSlots: 0 })).toBe(true);
});

test('the roots and the candle are asked for until Winelda has them', () => {
    expect([0, 10, 20, 40, 50, 60, 70].map(ikovRootsSpent)).toEqual([false, false, false, false, false, true, true]);
});

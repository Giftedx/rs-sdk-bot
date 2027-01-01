// Turael and Vannaka task tables, slayer_category and corresponding server map NPC spawns.
// The master and gem dialogues expose the assignment. The two permanent Slayer varps do not transmit.
import { shelfClock } from '../../../core/src/shop-memory';
import { hasIronmanLossGate } from '../../../core/src/ironman-loss-gate';
import { attachIronmanShopGuard } from '../market/ironman-shop-guard';
import { accountOf, errorNamesDeath, finish, getWorld, isRelogEnded, openBot, relogAllowed, relogSession, sessionDied } from '../../../core/src/bot';
import { runDustyKey } from '../quest/helpers';
import { altarAllowed, PRAYER_ALTARS, type PrayerAltar } from '../../../core/src/altar-catalog';
import { ensureBankOpen, findNearestBank } from '../../../core/src/bank-trip';
import { inWilderness } from '../../../core/src/danger';
import { depositPack } from '../../../core/src/deposit';
import { PLAIN_FOOD } from '../../../core/src/eat-guard';
import { hpFloorOf } from '../../../core/src/hp-floor';
import type { Session } from '../../../core/src/inprocess';
import { accountForSdk } from '../../../core/src/door-policy';
import { planTripOffThreadOutcome } from '../../../core/src/route-plan';
import { countById } from '../../../core/src/inventory-count';
import { canSessionLootGroundItem } from '../../../core/src/loot';
import { componentId } from '../../../core/src/logout';
import { applyOpenBoardStyle } from '../../../core/src/open-board-style';
import { poisonSplat } from '../../../core/src/own-hitsplats';
import { wornWeaponStyle } from '../../../core/src/opponent';
import { accountServer } from '../../../core/src/quest-complete';
import { readShopSeenFor, shelfNow } from '../../../core/src/shop-seen';
import { playersIn, readWorldRoster, type SiteBox } from '../../../core/src/site-census';
import { stopFilePaths } from '../../../core/src/practice-paths';
import { createProtectPulse, hasSessionPrayerGuard, holdSessionPrayer, prayerLevelOf, PROTECT, protectSessionPrayer, swungNpcs } from '../../../core/src/prayer-guard';
import { splatReader } from '../../../core/src/own-hitsplats';
import { npcAttackStyles } from '../../../knowledge/src/npc-attack-styles';
import { npcThreat } from '../../../knowledge/src/npc-threat';
import { questFlags } from '../../../core/src/quest-status';
import { bankStock, inShiloVillage, isMorytaniaSurfaceTile } from '../../../core/src/trip';
import { isInputDelayed, observeSpecialAttackInputDelay, restoreSessionEater } from '../../../core/src/sustain';
import { inferWeaponSpeedTicks } from '../../../core/src/weapon-speed';
import { isLevelUpDialog } from '../../../core/src/tick-burst';
import { locWhenShown, waitTicks, waitUntil } from '../../../core/src/ticks';
import { clearWaits, growingWait, nextWait, offlineClock, waitOfflineText, waitRestockText } from '../../../core/src/wait-offline';
import { isLiveWorld } from '../../../core/src/websocket-proxy';
import { canBankStop, eatBeforeWalk, expandPath, goTo, sessionWalker, walkerServer, walkPath, withoutJewelry, withoutTeleports, type PathDeps } from '../../../core/src/walk';
import { xpForLevel } from '../../../core/src/xp-curve';
import type { CombatEvent, NearbyNpc } from '../../../../vendor/rs-sdk/sdk/types';
import { isStopFilePresent, watchWorkerStop } from '../stop';
import { CHAELDAR_TILE, inZanarisRealm } from '../../../core/src/zanaris';
import { PROFILES } from '../market/preflight';
import { KNIGHT_SPOT, pickKnightCoins } from '../gather/thieving';
import { guildShelfTooFew, runGuildRunes, type GuildRunesOrder } from '../market/spare-alch';
import { LUNDAIL_SHELF } from '../market/lundail-shelf';
import { mostShopPrice, shopUnitPrice } from '../market/shop-price';
import { AEMAD_NPC, AEMAD_SHOP, AL_KHARID_FURNACE, amuletMenu, amuletSpec, AMULET_MOULD, ARDOUGNE_GEM_MERCHANT, ARDOUGNE_GEM_MERCHANT_NPC, ardougneRubyGone, BALL_OF_WOOL, buyFromDommik, CHISEL, COSMIC_RUNE, DOMMIK_SHOP, GOLD_BAR, joinItems, lastArdougneRubyOpen, makeAmuletAtFurnace, NECKLACE_MOULD, planAmulet, RUBY, runAmuletTrip, SHEARS, type MeleeAmulet } from '../bank-artisan/amulet-trip';
import { GAMES_NECKLACE_IDS } from '../shared/specialist-common';
import { gearById, prayerRobes, reconcileCombatLoadout } from './gear';
import { crossBasaltRocks, inMorytania, leaveLighthouse, leaveMorytania, onMorytaniaSurface, reachStart } from '../quest/sweep-travel';
import { nearestBanks } from '../quest/sweep-plan';
import { TAVERLEY_ROUTE } from './melee-gather';
import { reclaimAntiDragonShieldFromDuke } from './ranged-dragons';
import { slayerBones } from './slayer-bones';
import { crowdLeaves, isCrowdStall, meanOthers, pickSlayerSite, slayerKillTicks, waitCrowdGone, type CrowdWait } from './slayer-crowd';
import { watchFightTicks } from './swing-gaps';
import { killWalk, watchNpcRespawns } from './npc-spot';
import { ATOLL_GUARD_CAMP, atollGuardsPay, GREEGREE, GUARD_HEAL_HP, guardDodge, guardNearTrapdoor, inAtollVillage, leaveAtoll, MSPEAK_AMULET, prayAtAtollStatue, statueDue, type AtollTrip } from './atoll-guards';
import { attackNpcNonBlocking, equipBatchFastOrBot, findAttackOp, isNpcTargetingMe, isNpcTargetingOtherPlayer, noTargetReason, rechargeCombatAltarIfLow, resolveSelfSlot, withdrawFastOrBot, type NoTargetReason } from './tick-combat';

type Point = { x: number; z: number; level: number };

/** A nearby quest bank can be across a closed gate. Rank open alternatives with the actor's teleports and ferries. */
export function slayerBank(p: { worldX: number; worldZ: number; level: number }, actor: () => ReturnType<typeof accountOf>): Point {
    const at = { x: p.worldX, z: p.worldZ, level: p.level };
    const bank = findNearestBank(at);
    const gate = bank.name === 'Shilo Village' && !inShiloVillage(at) ? 'complete:zombiequeen'
        : bank.name === 'Canifis' && !isMorytaniaSurfaceTile(at) ? 'complete:priestperil' : undefined;
    if (!gate) return bank.coord;
    const account = actor();
    if (account.unlocks?.includes(gate)) return bank.coord;
    return nearestBanks(at, account)[0] ?? findNearestBank(at, { exclude: ['Shilo Village', 'Canifis'] }).coord;
}

/** `first` goes before the others of the camp. `spare` is not pulled while others stand, but it is killed once it attacks. */
type Camp = Point & { ids: readonly number[]; first?: readonly number[]; spare?: readonly number[] };
type MasterKey = 'turael' | 'vannaka' | 'chaeldar';
const camp = (x: number, z: number, ids: number[], level = 0): Camp => ({ x, z, ids, level });
const TURAEL = { x: 2931, z: 3536, level: 0 };
/** The ground between the spirit tree and the Grand Tree. The quest script takes an upper floor for the floor of the tree. */
const STRONGHOLD_GROUND = { x: 2461, z: 3443, level: 0 };
// Vannaka spawns at 3147,9914 (m49_154.jm2); stand at 3145,9914 inside survivability.ts inKnownEdgeDungeon (x<=3145).
const VANNAKA = { x: 3145, z: 9914, level: 0 };
// Chaeldar stands in Zanaris (m38_69.jm2), west of the diamond toll door. She needs combat 70 and gives 55 to 85 kills.
const MASTERS: Record<MasterKey, { id: number; name: string; pos: Point }> = {
    turael: { id: 70, name: 'Turael', pos: TURAEL },
    vannaka: { id: 1597, name: 'Vannaka', pos: VANNAKA },
    chaeldar: { id: 1598, name: 'Chaeldar', pos: CHAELDAR_TILE },
};
const SUPERHUMAN_STRENGTH = 4, ULTIMATE_STRENGTH = 10, INCREDIBLE_REFLEXES = 11;
const AMULET_OF_STRENGTH = 1725;
const GEM = 4155, EARMUFFS = 4166, NOSE_PEG = 4168, MIRROR_SHIELD = 4156, LEAF_BLADED_SPEAR = 4158, ROPE = 954, PASS = 1854, ANTIDOTE = 175;
const LEAF_BLADED_SPEAR_MIN_COINS = 31_100;
const MIRROR_SHIELD_MIN_COINS = 5_100;
/** Coins that the pack carries between tasks: fares, the mirror shield and the Aubury runes. */
const SLAYER_PACK_COINS = 15_000;
export const DRAGON_DAGGER_COINS = 30_500;
const GLARIAL_PEBBLE = 294, GLARIAL_AMULET = 295;
const DUSTY_KEY = TAVERLEY_ROUTE.DUSTY_KEY_ID, ANTI_DRAGON_SHIELD = TAVERLEY_ROUTE.ANTI_DRAGON_SHIELD_ID;
const DRAMEN_STAFF = 772, DIAMOND = 1601, UNCUT_DIAMOND = 1617;
const ADAMANT_SWORD = 1287, RUNE_SWORD = 1289, RUNE_SCIMITAR = 1333, DRAGON_SCIMITAR = 4587, WHIP = 4151, DRAGON_DAGGER = 1215, DRAGON_DAGGER_P = 1231, WEAPON_POISON = 187;
const VARROCK_SWORDS = { x: 3205, z: 3399, level: 0 };
const CHAMP_GUILD_OUTSIDE = { x: 3191, z: 3363, level: 0 };
const CHAMP_GUILD_DOOR = { id: 1805, x: 3191, z: 3363 };
const CHAMP_GUILD_STAIRS_UP = { id: 1722, x: 3188, z: 3355 };
const CHAMP_GUILD_STAIRS_DOWN = { id: 1723, x: 3188, z: 3355 };
const AUBURY_RUNES = { x: 3253, z: 3401, level: 0 };
const TIER1_MELEE_WEAPONS: ReadonlySet<number> = new Set([
    1215, 1231, 5698, // dragon dagger variants (4t + 25% double-hit spec)
    1305, // dragon longsword
    1333, // rune scimitar
    4151, 4587, // whip / dragon scimitar
]);
const RUNE_OR_BETTER_WEAPONS: ReadonlySet<number> = new Set([
    ...TIER1_MELEE_WEAPONS,
    1289, 1303, 1373, 1319, 1432, // rune weapons
    1377, 1434, 3204, // dragon battleaxe / mace / halberd
]);
const STRONG_MELEE_WEAPONS: ReadonlySet<number> = new Set([
    1287, 1331, 1301, 1371, 1317, 1430, // adamant
    4170, // slayer staff
    ...RUNE_OR_BETTER_WEAPONS,
]);
export const SLAYER_CAMPS = {
    monkeys: camp(2920, 3027, [132]),
    spiders: camp(3167, 3247, [59, 61]),
    dwarves: camp(3016, 3448, [118, 206]),
    // small_bat has a dedicated ai_spawn that skips the generic combat XP multiplier.
    bats: camp(2586, 3475, [78]),
    // Nine brown bears east of Ardougne, with a four-tile wander range.
    bears: camp(2703, 3337, [105]),
    // Taverley Dungeon west of the dusty gate: six 25 HP ghosts respawn in 80 ticks. The ladder needs no key. Case extra:slayer-site-ghosts.
    ghosts: camp(2905, 9849, [103]),
    kalphite: camp(3493, 9510, [1153], 2),
    dogs: camp(2659, 3478, [99]),
    goblins: camp(2954, 3500, [298, 299]),
    // Six wolves on the same side of the battlefield, away from White Wolf Mountain's switchbacks.
    wolves: camp(2470, 3274, [95]),
    // Six short-roaming skeletons south of the Edgeville Wilderness gate respawn in 70 ticks.
    skeletons: camp(3096, 9900, [91]),
    'crawling hands': camp(3417, 3570, [1648, 1653, 1654]),
    banshees: camp(3433, 3552, [1612]),
    werewolves: camp(3485, 3489, [1024, 1025, 1026, 1027, 1028, 1029, 1030, 1031, 1032, 1033, 1034, 1035]),
    // Lumbridge, 20 tiles from the teleport: six rats that respawn in 4 ticks, all within 2 steps. A rat gives little XP, so the
    // task only has to end soon. The rats west of the wall are 100 steps away and look near. Case extra:slayer-site-rats.
    rats: camp(3206, 3204, [47]),
    // East of Lumbridge: eight cow and calf spawns within 15 tiles, 11.3-tick respawn interval and 85 tiles from Lumbridge Teleport.
    cows: camp(3255, 3274, [81, 397, 1766]),
    birds: camp(3018, 3294, [41]),
    scorpions: camp(3292, 3297, [107]),
    // West Ardougne needs a quest crossing. The four armed zombies in m48_154 are south of the Wilderness gate.
    zombies: camp(3124, 9861, [75]),
    'cave crawlers': camp(2784, 9998, [1600, 1601, 1602, 1603]),
};
// Non-Turael Vannaka camps (all melee-protected, non-Wilderness, verified against server maps & combat scripts).
// Pyrefiends and Jellies use damagetype=^magic_style for accuracy roll but playerhit_n_melee for prayer (Protect from Melee).
export const VANNAKA_CAMPS = {
    // Waterfall Dungeon east room (7 of the 10 spawns, 111 HP; shadow spiders cb 52 are passive at cb >= 105). CAMP_ROOMS has the west one.
    'fire giants': camp(2577, 9893, [110]),
    'ice giants': camp(3059, 9568, [111]),
    'ice warriors': camp(3051, 9574, [125]),
    'lesser demons': camp(2838, 9559, [82]),
    // Singular in task_name.enum: val=^slayer_mossgiant,Moss Giant.
    'moss giant': camp(2555, 3405, [112]),
    // Inside Edgeville Dungeon (same dungeon as Vannaka, 10 spawns, south of Wilderness gate).
    'hill giants': camp(3112, 9837, [117]),
    'ogres': camp(2507, 3097, [114, 115]),
    'basilisks': camp(2742, 10009, [1616]),
    'cockatrice': camp(2792, 10034, [1620]),
    'pyrefiends': camp(2761, 10005, [1633, 1634, 1635, 1636]),
    'jellies': camp(2705, 10028, [1637, 1638, 1639, 1640, 1641, 1642]),
    // Slayer Tower level 1 NW room (7 spawns, 120 HP, 30 def, magic_style accuracy / Protect from Melee; no gear needed).
    'bloodveld': camp(3417, 3565, [1618, 1619], 1),
    // Legends' Guild basement (11 spawns, 67 HP, 36 def, pure melee, zero hostile bystanders; requires Legends' Quest).
    'shadow warriors': camp(2701, 9775, [158]),
    // Trollheim plateau (8 Mountain Troll spawns on m44_57, 90 HP, 40 def, pure melee, zero Thrower Trolls; entered by Trollheim teleport or on foot from Burthorpe).
    // The best XP a tick of all tasks: 51,300 XP in 2,320 ticks live, against 14 XP a tick for a whole run.
    // Cases extra:slayer-trolls-on-foot and extra:slayer-trolls-on-foot-short.
    'trolls': camp(2848, 3678, [1106, 1107, 1108, 1109, 1110, 1111, 1112]),
    // Taverley Dungeon south baby-dragon room (3 isolated pure-melee Baby blue dragon spawns on m45_152, 50 HP, zero dragonfire; Dusty key + Anti-dragon shield for crossing).
    // The six babies behind the dusty gate stand among three blue dragons (105 HP) that attack first: a fight with one ran past
    // 125 ticks, and the task took no fewer ticks there. Case extra:slayer-site-blue-dragons. GROWN_DRAGON_CAMP is for the bones.
    'blue dragons': camp(2896, 9766, [52]),
    // Taverley Dungeon NW chamber (13 pure-melee Hellhound spawns on m44_153, 116 HP; Dusty key + Anti-dragon shield for crossing).
    'hellhounds': camp(2860, 9840, [49]),
    // Fremennik Slayer Cave (22 Turoth spawns on m42_156, 76-81 HP, pure melee; Leaf-bladed spear required).
    'turoth': camp(2722, 10008, [1627, 1628, 1629, 1630]),
    // Fremennik Slayer Cave (5 Kurask spawns on m42_156, 97 HP, pure melee; Leaf-bladed spear required).
    'kurask': camp(2694, 9997, [1608, 1609]),
    // Lighthouse cavern (22 spawns on m39_156, multi-combat; needs Horror from the Deep). Three or more ranged ones (70 HP)
    // shoot at once, so this camp uses Protect from Missiles and kills the melee ones (120 HP) first.
    'dagannoth': { ...camp(2515, 10020, [1338, 1339, 1340, 1341, 1342, 1343]), first: [1341, 1342, 1343] },
    // Slayer Tower level 1 NE room (9 spawns, 60 HP). They cast from up to 8 tiles, and Protect from Magic stops all of it.
    // The way from the stairs passes no specter. Case extra:slayer-site-infernal-mages.
    'infernal mages': camp(3440, 3565, [1643, 1644, 1645, 1646, 1647], 1),
    // Taverley Dungeon behind the dusty gate, west of the baby dragons (4 spawns, 157 HP, melee). Case extra:slayer-site-black-demons.
    'black demons': camp(2862, 9776, [84]),
};
/**
 * The three blue dragons (105 HP, dragon bones) behind the dusty gate. A kill takes about 73 ticks and pays twice the
 * Slayer XP of a baby, so the camp serves an account that buries the bones (slayer-bones.ts). Protect from Melee stops
 * their bite, and the anti-dragon shield leaves up to 5 of the fire: about 11 HP a kill. With the food gone the hunt goes
 * on at the babies, who cannot hit through the prayer. Case extra:slayer-bones-blue-dragons.
 */
export const GROWN_DRAGON_CAMP: Camp = { ...camp(2901, 9800, [55, 52]), first: [55] };
/** HP at which a hunt with no food left moves from the grown dragons to the babies: three fires and the walk out. */
export const GROWN_DRAGON_LEAVE_HP = 45;
/** Antifire potion (4),(3),(2),(1). A dose lasts 600 ticks and takes 15 from the largest fire hit (dragon.rs2), so with the anti-dragon shield
 *  the fire does no damage. */
export const ANTIFIRE_IDS = [2452, 2454, 2456, 2458] as const;
const FALADOR_WEST_BANK: Point = { x: 2946, z: 3368, level: 0 };
const ANTIFIRE_NEXT: Record<number, number> = { 2452: 2454, 2454: 2456, 2456: 2458, 2458: 229 }, ANTIFIRE_TICKS = 600, ANTIFIRE_VIALS = 2, ANTIFIRE_LOW = 4;
export const antifireDoses = (rows: Stock): number => ANTIFIRE_IDS.reduce((n, id, i) => n + countById(rows, id) * (4 - i), 0);
/** With SLAYER_GROWN_DRAGONS=1 a whip and Antifire potions take the blue dragon tasks to the grown dragons: 77 rows gave 15 Slayer XP a tick at
 *  the babies, against 19 for the whole row. Without a dose the task goes on at the babies. */
export const grownDragonsPay = (o: { on?: boolean; whip: boolean; doses: number; proofTicks?: number }): boolean =>
    (o.on ?? process.env.SLAYER_GROWN_DRAGONS === '1') && o.whip && (o.doses > 0 || (o.proofTicks ?? 0) > 0);
/** The next dose is due: before the way through the gate, early between two kills because a drink ends the attack, and in a fight with time for a
 *  second click after a lost one. */
export const antifireDue = (proofTicks: number, at: 'gate' | 'idle' | 'fight'): boolean => proofTicks <= { gate: 200, idle: 40, fight: 14 }[at];
export const ALL_SLAYER_CAMPS = { ...SLAYER_CAMPS, ...VANNAKA_CAMPS };
// A task fixes the number of kills, and a kill gives 10 XP per hitpoint. So a stronger monster of the same slayer_category
// turns a short task that gives almost no XP into a task at the normal rate. A strong account uses these camps.
// Jungle spiders (50 HP, melee, no poison): 14 spawns north of the monkey camp. Terrorbirds (34 HP, melee): 9 spawns.
// Bench cases: extra:slayer-strong-spiders and extra:slayer-strong-birds.
// Kalphite soldiers (90 HP) are no strong camp: poison_severity 20 passes Protect from Melee, and practice seed 7 fell from
// 99 to 8 HP before 30 kills.
export const STRONG_SLAYER_CAMPS: Partial<Record<keyof typeof SLAYER_CAMPS, Camp>> = {
    spiders: camp(2914, 3046, [62]),
    birds: camp(2375, 3432, [136]),
};
const STRONG_CAMP_LEVELS = { Attack: 70, Strength: 70, Defence: 70, Hitpoints: 70, Prayer: 43 } as const;
export function slayerCamp(name: SlayerTaskName, baseLevel: (skill: string) => number): Camp {
    return slayerCamps(name, baseLevel)[0]!;
}
/** Every camp of a task that the levels allow, the usual one first. */
export function slayerCamps(name: SlayerTaskName, baseLevel: (skill: string) => number): Camp[] {
    const strong = STRONG_SLAYER_CAMPS[name as keyof typeof SLAYER_CAMPS];
    return strong && Object.entries(STRONG_CAMP_LEVELS).every(([skill, level]) => baseLevel(skill) >= level) ? [strong, ALL_SLAYER_CAMPS[name]] : [ALL_SLAYER_CAMPS[name]];
}
// Non-Turael tasks from task_name.enum that are intentionally Turael-skipped (Wilderness, dragonfire, salt/quest/ranged-multi).
// Elves (NPC 1183 and 1184 in Tirannwn, 105 HP) can be served after Regicide, but a skip is faster. In the Iron Man row from
// Slayer 1 to 99 (practice, 12 hosted seeds an arm) an elf task of 70 kills gives 73,111 XP in 5,219 ticks, 14.0 XP a tick:
// 884 ticks from Vannaka to the camp, 612 of them in the Underground Pass, and 62 ticks a kill with the dragon dagger. A skip
// gives 10,776 XP in 1,090 ticks, and the row makes the other 62,335 XP at its mean of 16.4 XP a tick: 4,900 ticks in all.
// The whole row takes 61,808 ticks with elves and 61,121 without (standard error 1,251 and 1,062). Elves pay when the mean of
// the row is below 15.1 XP a tick, or when a kill takes less than 58 ticks.
// Aberrant specters hit through Protect from Magic (aberrant_specter.rs2 has no prayer check): with the nose peg on, 189 to 207
// ticks took 80 HP. Nechryael and their death spawns took 80 HP in 49 to 53 kills (practice, 3 seeds each).
const SKIPPABLE_SLAYER_TASKS: ReadonlySet<string> = new Set([
    'rockslugs', 'hobgoblins', 'ghouls', 'green dragons', 'red dragons', 'black dragons',
    'greater demons', 'vampires', 'aberrant specters', 'abyssal demons', 'gargoyles', 'dust devils',
    'nechryael', 'earth warriors', 'otherworldly beings', 'elves', 'bronze dragons', 'iron dragons', 'steel dragons',
    // Lumbridge Swamp caves: a light source is needed there, and a wall beast needs a spiny helmet (slayer_equipment.rs2).
    'wall beasts', 'cave slime', 'cave bugs',
]);
const FREMENNIK_CAVE_TASKS: ReadonlySet<string> = new Set(['cave crawlers', 'cockatrice', 'pyrefiends', 'basilisks', 'jellies', 'turoth', 'kurask']);
const TAVERLEY_TASKS: ReadonlySet<string> = new Set(['blue dragons', 'hellhounds', 'black demons']);
/** Slayer Tower level 1. Below this Slayer level a hit deals no damage (slayer_req.enum). */
const TOWER_SLAYER_LEVEL: Readonly<Record<string, number>> = { 'infernal mages': 45, bloodveld: 50 };
const MIRROR_TASKS: ReadonlySet<string> = new Set(['basilisks', 'cockatrice']);
const LEAF_BLADE_TASKS: ReadonlySet<string> = new Set(['turoth', 'kurask']);
const HIGH_HP_TASKS: ReadonlySet<string> = new Set([
    'infernal mages', 'black demons',
    'fire giants', 'blue dragons', 'bloodveld', 'hellhounds', 'werewolves', 'trolls', 'ice giants', 'ice warriors', 'lesser demons', 'shadow warriors', 'moss giant', 'ogres', 'basilisks', 'jellies', 'wolves', 'turoth', 'kurask', 'dagannoth',
]);
const BOOST_TASKS: ReadonlySet<string> = new Set([
    ...HIGH_HP_TASKS, 'blue dragons', 'kalphite', 'pyrefiends', 'cockatrice',
]);
const POTION_KIT_BOOST_TASKS: ReadonlySet<string> = new Set(['jellies', 'spiders', 'dogs', 'cave crawlers', 'bats']);
export const SUPER_ATTACK_IDS = [2436, 145, 147, 149] as const; // (4),(3),(2),(1)
export const SUPER_STRENGTH_IDS = [2440, 157, 159, 161] as const; // (4),(3),(2),(1)
const SUPER_ATTACK_DRINK_ORDER = [149, 147, 145, 2436] as const;
const SUPER_STRENGTH_DRINK_ORDER = [161, 159, 157, 2440] as const;
const BOOST_POTION_IDS: ReadonlySet<number> = new Set([...SUPER_ATTACK_IDS, ...SUPER_STRENGTH_IDS]);
const BOOST_POTION_NEXT: Record<number, number> = {
    2436: 145, 145: 147, 147: 149, 149: 229,
    2440: 157, 157: 159, 159: 161, 161: 229,
};
/** (4),(3),(2),(1), and the drink order from the smallest. */
export const PRAYER_POTION_IDS = [2434, 139, 141, 143] as const;
const PRAYER_POTION_DRINK_ORDER = [143, 141, 139, 2434] as const;
const PRAYER_POTION_NEXT: Record<number, number> = { 2434: 139, 139: 141, 141: 143, 143: 229 };
/** Prayer potions pay from this XP to the goal: one bank stop takes about 80 ticks. */
const SLAYER_POTION_MIN_XP = 60_000;
/** With SLAYER_VIALS_FIRST=1: four last tasks with no dose gave 0 to 28% less XP a tick (hosted seeds 7 and 23), so the stop pays from here. */
const VIALS_FIRST_MIN_XP = 15_000;
/** A pack with fewer doses goes to the bank before the next assignment. A long task takes about 12. */
const SLAYER_LOW_PRAYER_DOSES = 8;
const SLAYER_PRAYER_VIALS = 7, SLAYER_POTION_PACK = 26;
/** The kit of quests can fill the pack, and then one vial or none goes in: two of five Maxed rows played half their tasks with no dose,
 *  6,000 ticks slower. With SLAYER_VIALS_FIRST=1 the vials go in before the boosts, up to this many slots. The new Slayer row keeps the pack that it was measured with. */
const VIALS_FIRST_PACK = 26, VIALS_FIRST = 5, vialsFirst = () => process.env.SLAYER_VIALS_FIRST === '1';
/** Points of one dose (consume_effects.dbrow prayer_potion_effect: 7 and 25%). */
export const prayerDosePoints = (base: number): number => 7 + Math.floor(base / 4);
export const prayerDoses = (rows: Stock): number => PRAYER_POTION_IDS.reduce((n, id, i) => n + countById(rows, id) * (4 - i), 0);
/** With potions the hunt drinks between two kills when a whole dose fits, and in a fight only when the points are nearly out. */
export const slayerPrayerDrinkDue = (points: number, base: number, fighting: boolean): boolean =>
    points < (fighting ? 10 : base - prayerDosePoints(base) + 1);
/** The pack is short of Prayer doses and the bank has vials: worth a bank stop before the next assignment. */
export const slayerPotionStopDue = (pack: Stock, bank: Stock, remainingXp: number): boolean =>
    remainingXp >= (vialsFirst() ? VIALS_FIRST_MIN_XP : SLAYER_POTION_MIN_XP) && prayerDoses(pack) < SLAYER_LOW_PRAYER_DOSES && prayerDoses(bank) >= SLAYER_LOW_PRAYER_DOSES;
const SLAYER_BOOST_REDRINK_DELTA = 6;
const SLAYER_MAX_AIR_RUNES = 450;
const SLAYER_MAX_WATER_RUNES = 60;
const SLAYER_LOOT_LAW_AIR_BUFFER = 20;
export type SlayerTaskName = keyof typeof ALL_SLAYER_CAMPS;
type Task = { name: string; left: number };

/** Coins that a purchase leaves for Chaeldar's tasks: four bottles of antipoison and the fares. */
export const CHAELDAR_MIN_COINS = 2_800;
/** Coins that each purchase of the row leaves: the fares (ships, carts, the Shantay pass) and one bottle at 432, because
 *  Turael gives cave crawlers too, and he does not replace his own tasks. */
const SLAYER_FARE_COINS = 700;
/** The most cave crawlers that Chaeldar gives (chaeldar_cavecrawlers in slayer_tasks.dbrow). */
export const CHAELDAR_MOST_CRAWLERS = 85;
/** Coins with which the next task comes from Chaeldar. Turael refuses to replace cave crawlers, so the largest crawler task
 *  must be payable: the bottles that the owned doses do not cover, and the fares. The first crawler task buys for the next
 *  ones too. A floor that ignores those bottles sends the rest of the row to Vannaka. */
export const chaeldarCoins = (owned: Stock): number => SLAYER_FARE_COINS
    + Math.ceil(Math.max(0, crawlerBudget(CHAELDAR_MOST_CRAWLERS) - cover(owned)) / bottle) * ANTIDOTE_MAX_PRICE;
/** Bottles to buy when a task lacks `deficit`: more for the crawler tasks to come, as far as the coins stay above the floor
 *  of the next Chaeldar task. */
export const crawlerBottles = (deficit: number, coins: number): number =>
    Math.max(deficit, Math.min(CRAWLER_BOTTLES, Math.floor((coins - SLAYER_FARE_COINS - ANTIDOTE_MAX_PRICE) / ANTIDOTE_MAX_PRICE)));
/** The owned doses and the coins pay the hellhound task: the spiders of the corridor poison on each way in, and a task has one
 *  altar trip for each 14 kills at most (hosted run 52621299191, seed 8: five trips and six doses in 57 kills). */
export const houndDosesPaid = (left: number, coins: number, owned: Stock): boolean =>
    cover(owned) + Math.max(0, Math.floor((coins - SLAYER_FARE_COINS) / ANTIDOTE_MAX_PRICE)) * bottle >= (1 + Math.ceil(left / 14)) * DOSE;
/** No dose is owned and the coins pay no bottle at Jiminua (432 coins, and her counter keeps 60 for a fare). Turael gives cave
 *  crawlers too and does not replace them, so the knights fill the purse first. When they cannot, the task goes on: food
 *  carries the 8 HP that the poison takes each 30 ticks. Case extra:slayer-crawlers-no-coins. */
export const crawlersOnFood = (coins: number, owned: Stock): boolean => coins < 432 + 60 && cover(owned) === 0;
/** The coins of an own kill to pick up (about 2 ticks): a purse below SLAYER_COIN_STOCK runs out of antipoison and of Chaeldar's
 *  tasks before level 99. A larger pile first. Case extra:slayer-row-few-laws. */
export const SLAYER_COIN_STOCK = 3_000, SLAYER_LEAST_DROP = 40;
export const slayerCoinDrop = <T extends { id: number; count?: number; distance: number }>(ground: readonly T[], coins: number): T | undefined =>
    coins >= SLAYER_COIN_STOCK ? undefined
        : ground.filter(g => g.id === 995 && (g.count ?? 0) >= SLAYER_LEAST_DROP && g.distance <= 5).sort((a, b) => (b.count ?? 0) - (a.count ?? 0))[0];
/** With less, and with the skill for it, the coins come from the knights of Ardougne: a trip takes about 160 ticks and 1,000 coins
 *  about 50. One skip at Turael loses about 380. */
export const purseTripDue = (coins: number, thieving: number): boolean => coins < SLAYER_FARE_COINS && thieving >= 90;
export const SLAYER_HIGH_STAGE_TARGET = 80;
export const SLAYER_PURSE_GOAL = 5_000;
export const SLAYER_STAGE_PURSE_CAP = 12_000;
export const SLAYER_TURAEL_FINISH_XP = 9_200;
export const MIRROR_EARLY_MIN_XP = 150_000;

/** Zanaris shed door (quest_zanaris.rs2:89-99) requires wearing a Dramen staff and triggers quest completion only when started. */
export function canReachChaeldar(
    carriesStaff: boolean,
    flags: readonly { name: string; state: string }[] | null | undefined,
): boolean {
    if (!carriesStaff) return false;
    const lostCity = flags?.find(f => /lost city|zanaris/i.test(f.name));
    return !lostCity || lostCity.state !== 'started';
}

/** One-trip Ardougne Knight purse target for a high Slayer stage at Thieving 99 (mirror shield, Chaeldar, runes, food). */
export function slayerStagePurseGoal(o: {
    remainingXp: number;
    thieving: number;
    ownsMirror: boolean;
    foodHeal: number;
    laws: number;
    magic: number;
}): number {
    if (o.thieving < 99 || o.remainingXp < 150_000) return 0;
    const mirror = o.ownsMirror ? 0 : 5_000;
    const food = o.foodHeal < 60 ? MEAL_COINS : 0;
    const needLaws = o.magic >= 66 ? Math.max(0, Math.ceil(o.remainingXp / SLAYER_XP_PER_LAW) - o.laws) : 0;
    const lawCoins = Math.min(3_000, needLaws * SLAYER_LAW_PRICE);
    return Math.min(SLAYER_STAGE_PURSE_CAP, SLAYER_PURSE_GOAL + mirror + food + lawCoins);
}

/** Coin target and reason for a knight purse trip, covering full-stage prep, the 700..1,739 Chaeldar gap, and bare fares. */
export function slayerPurseGoal(o: {
    coins: number;
    thieving: number;
    reachesChaeldar: boolean;
    owned: Stock;
    remainingXp: number;
    ownsMirror: boolean;
    foodHeal: number;
    laws: number;
    magic: number;
    hp?: number;
    stageDone?: boolean;
    highStage?: boolean;
}): { goal: number; reason: 'stage' | 'chaeldar' | 'fare' } | null {
    if (o.thieving < 90) return null;
    if (o.highStage && !o.stageDone && o.thieving >= 99 && (o.hp ?? 99) >= 60) {
        const goal = slayerStagePurseGoal(o);
        if (goal > 0 && o.coins < goal) return { goal, reason: 'stage' };
    }
    if (o.reachesChaeldar && o.coins < chaeldarCoins(o.owned)) {
        return { goal: Math.max(SLAYER_PURSE_GOAL, chaeldarCoins(o.owned) + 1_000), reason: 'chaeldar' };
    }
    if (purseTripDue(o.coins, o.thieving)) {
        return { goal: SLAYER_PURSE_GOAL, reason: 'fare' };
    }
    return null;
}

/** True when buying the Mirror shield immediately beside a master keeps basilisks and cockatrices without depleting coin reserves. */
export function shouldBuyMirrorShieldEarly(o: {
    highStage: boolean;
    remainingXp: number;
    defenceLevel: number;
    slayerLevel: number;
    ownsMirror: boolean;
    packLen: number;
    coins: number;
    keepCoins: number;
    tried?: boolean;
}): boolean {
    if (!o.highStage || o.tried || o.ownsMirror) return false;
    if (o.remainingXp < MIRROR_EARLY_MIN_XP || o.defenceLevel < 20 || o.slayerLevel < 25) return false;
    if (o.packLen >= 27) return false;
    return o.coins >= MIRROR_SHIELD_MIN_COINS + Math.max(SLAYER_LAW_KEEP_COINS, o.keepCoins);
}

export function chooseSlayerMaster(remainingXp: number, reachesChaeldar = false, coins = Infinity, owned: Stock = [], finishXp = 3_000): MasterKey {
    // Use Turael near the goal (3,000 XP default, 9,200 XP on high Slayer stages): zero skip risk.
    if (remainingXp <= finishXp) return 'turael';
    // Chaeldar gives 55 to 85 kills a task against Vannaka's 10 to 60, so fewer trips and laws carry the same XP.
    return reachesChaeldar && coins >= chaeldarCoins(owned) ? 'chaeldar' : 'vannaka';
}

/** Slayer XP a tick of the row with trips, skips and the walks to the master. The draw odds of Chaeldar's table and
 *  TASK_PACE give it (slayer-task-odds.test.ts). */
export const SLAYER_ROW_PACE = 13.4;
/** The replacement that Turael gives after a skip, from the last kill to the end of his task, `way` ticks of them outside
 *  the fights (141 tasks). */
export const TURAEL_SKIP = { xp: 7_956, ticks: 971, way: 413 } as const;
/** Slayer XP a kill, ticks a kill with the altar trips, and ticks of the way to the master and to the camp. Dragon dagger(p),
 *  combat levels 99, row slayer-99 on practice (21 rows, hosted runs 52599797153, 52601797504, 52618517761, 52609891624,
 *  52600651523, 52598859617 and 52598475502). Jellies also count one live task (83 kills in 3,891 ticks). */
export const TASK_PACE: Readonly<Record<string, { xp: number; kill: number; way: number; tasks: number }>> = {
    'blue dragons': { xp: 500, kill: 35.8, way: 430, tasks: 37 },
    'fire giants': { xp: 1_110, kill: 63.2, way: 477, tasks: 35 },
    bloodveld: { xp: 1_200, kill: 60.5, way: 653, tasks: 35 },
    'shadow warriors': { xp: 670, kill: 38.5, way: 306, tasks: 31 },
    hellhounds: { xp: 1_160, kill: 81.4, way: 639, tasks: 29 },
    trolls: { xp: 900, kill: 45.4, way: 254, tasks: 23 },
    'lesser demons': { xp: 790, kill: 47.7, way: 298, tasks: 23 },
    'ice giants': { xp: 700, kill: 40.2, way: 293, tasks: 14 },
    'crawling hands': { xp: 175, kill: 11.1, way: 427, tasks: 11 },
    'moss giant': { xp: 600, kill: 32.9, way: 240, tasks: 10 },
    pyrefiends: { xp: 450, kill: 21.3, way: 462, tasks: 9 },
    'cave crawlers': { xp: 220, kill: 13.6, way: 547, tasks: 8 },
    banshees: { xp: 220, kill: 17, way: 403, tasks: 6 },
    jellies: { xp: 750, kill: 51, way: 886, tasks: 5 },
    'infernal mages': { xp: 600, kill: 47.9, way: 1_114, tasks: 3 },
    'black demons': { xp: 1_570, kill: 144.9, way: 513, tasks: 2 },
    werewolves: { xp: 1_000, kill: 52.1, way: 536, tasks: 2 },
    kalphite: { xp: 400, kill: 26.9, way: 289, tasks: 1 },
};
/** Ticks that a skip must save. Below them the measured paces do not tell the two choices apart, and the skip casts 2 laws. */
export const SLAYER_SKIP_MARGIN = 300;
/** Ticks to the goal that a skip to Turael saves against `left` kills of this task, null for a task with no measured pace. */
export function slayerSkipGain(name: string, left: number, remainingXp = Infinity): number | null {
    const pace = Object.hasOwn(TASK_PACE, name) ? TASK_PACE[name]! : null;
    if (!pace) return null;
    const kills = Math.min(left, Math.ceil(remainingXp / pace.xp));
    const keep = kills * pace.kill + pace.way, skip = TURAEL_SKIP.way + (TURAEL_SKIP.ticks - TURAEL_SKIP.way) * Math.min(1, remainingXp / TURAEL_SKIP.xp);
    return keep - skip - (Math.min(kills * pace.xp, remainingXp) - Math.min(TURAEL_SKIP.xp, remainingXp)) / SLAYER_ROW_PACE;
}

export function shouldSkipSlayerTask(
    name: string,
    opts: {
        hasWaterfallAccess: boolean;
        hasMirrorShield: boolean;
        defenceLevel?: number;
        coins: number;
        slayerLevel?: number;
        hasLegendsAccess?: boolean;
        hasLighthouseAccess?: boolean;
        hasTrollAccess?: boolean;
        hasDustyKey?: boolean;
        hasAntiDragonShield?: boolean;
        hasLeafBladedSpear?: boolean;
        whipReady?: boolean;
        attackLevel?: number;
        totalCoins?: number;
        /** Coins that a mirror shield must leave (slayerCoinReserve). */
        keepCoins?: number;
        /** A dragon scimitar or a whip is owned: it kills a basilisk fast enough to beat a task of Turael. */
        scimitar?: boolean;
        /** The bot stands at a camp: the trip is paid. */
        atCamp?: boolean;
        /** The antipoison of a hellhound task is owned or affordable (houndDosesPaid). */
        antipoisonPaid?: boolean;
        /** Kills of the task and Slayer XP to the goal: with them a slow task goes to Turael (slayerSkipGain). */
        left?: number;
        remainingXp?: number;
    },
): boolean {
    if (Object.hasOwn(SLAYER_CAMPS, name)) return false; // Turael cannot skip his own table (~has_turael_task).
    if (!Object.hasOwn(VANNAKA_CAMPS, name)) return true;
    if (opts.left !== undefined && !opts.atCamp && (slayerSkipGain(name, opts.left, opts.remainingXp) ?? 0) > SLAYER_SKIP_MARGIN) return true;
    // Four live basilisk tasks gave 13.0 Slayer XP a tick, the 117 live tasks 15.9 and a Turael task after a skip 10.2 with
    // half the ticks: a skip saves about 293 ticks (extra:slayer-basilisks-skipped). At the camp the trip is paid, and the fight alone gives the mean rate.
    if (name === 'basilisks' && !opts.atCamp && !opts.scimitar) return true;
    if (name === 'fire giants') return !opts.hasWaterfallAccess;
    if ((opts.slayerLevel ?? 1) < (TOWER_SLAYER_LEVEL[name] ?? 0)) return true;
    if (name === 'shadow warriors') return !opts.hasLegendsAccess;
    if (name === 'dagannoth') return !opts.hasLighthouseAccess;
    if (name === 'trolls') return !opts.hasTrollAccess;
    if (name === 'hellhounds' && opts.antipoisonPaid === false && !opts.atCamp) return true;
    if (TAVERLEY_TASKS.has(name)) return !opts.hasDustyKey || !opts.hasAntiDragonShield;
    // slayer.obj:864 sets slayer_mirror_shield cost=5000 (overrides line 853 cost=1000).
    if (MIRROR_TASKS.has(name)) {
        // slayer_equipment.rs2 checks both base levels even when the shield is already in the pack.
        if (opts.defenceLevel !== undefined && opts.defenceLevel < 20 || opts.slayerLevel !== undefined && opts.slayerLevel < 25) return true;
        return !opts.hasMirrorShield && (opts.totalCoins ?? opts.coins) < MIRROR_SHIELD_MIN_COINS + (opts.keepCoins ?? 0);
    }
    if (LEAF_BLADE_TASKS.has(name)) {
        // extra:slayer-haggis-join-cash, seeds 10–15. Turael saves 1665–8263 worker ticks to 99 with the whip
        // (runs 52079910574 and 52079919426). Keep the task if the trip to the cave is already paid.
        if (opts.whipReady && !opts.atCamp) return true;
        const reqSlayer = name === 'kurask' ? 70 : 55;
        const cash = opts.totalCoins ?? opts.coins;
        return (opts.slayerLevel ?? 1) < reqSlayer
            || (opts.attackLevel ?? 50) < 50
            || (!opts.hasLeafBladedSpear && cash < LEAF_BLADED_SPEAR_MIN_COINS);
    }
    return false;
}

/** The teleports of a whole row took 2.8 to 3.0 air runes a law (hosted run 51705098341, 3 rows, 78 to 95 laws). */
const SLAYER_AIRS_PER_LAW = 3.5;
/** A hellhound task takes up to 12 teleports. Below this stock it can end with no way out but the walk: 54 of 70 such tasks from
 *  Slayer 1 did, at 50 ticks a kill more (hosted runs 52634297304, 52634304395 and 52634310882).
 *  Case extra:slayer-hellhounds-low-airs. */
const SLAYER_LOW_AIRS = 60;
const SLAYER_EARTH_RUNES = 40;

export function shouldBuyTeleportRunes(
    remainingXp: number,
    magic: number,
    laws: number,
    airs: number,
    waters: number,
    coins: number,
    earths = Infinity,
): { air: number; water: number; earth?: number } | null {
    if (magic < 45 || laws < 8) return null;
    const wantedEarths = Math.min(SLAYER_EARTH_RUNES, laws), earth = earths < 10 && earths < wantedEarths ? { earth: wantedEarths - earths } : {};
    if (remainingXp >= 150_000 && coins >= 7_000) {
        // Cover all starting Laws plus looted-Law teleports across the full 1-99 grind in one shop visit.
        const targetAirs = Math.min(SLAYER_MAX_AIR_RUNES, Math.ceil((laws + SLAYER_LOOT_LAW_AIR_BUFFER) * SLAYER_AIRS_PER_LAW));
        const targetWaters = Math.min(SLAYER_MAX_WATER_RUNES, laws + 15);
        if (airs >= targetAirs && waters >= targetWaters) return null;
        const air = airs < targetAirs ? Math.min(SLAYER_MAX_AIR_RUNES, targetAirs - airs + 15) : 0;
        const water = waters < targetWaters ? Math.min(SLAYER_MAX_WATER_RUNES, targetWaters - waters) : 0;
        return { air, water, ...earth };
    }
    // Mid-grind / resume top-up if pack+bank Airs ever run dry while banked Laws remain.
    if (remainingXp >= 50_000 && coins >= 3_000 && airs < SLAYER_LOW_AIRS) {
        const targetAirs = Math.min(SLAYER_MAX_AIR_RUNES, laws * 5);
        const targetWaters = Math.min(SLAYER_MAX_WATER_RUNES, laws);
        const air = airs < targetAirs ? Math.min(250, targetAirs - airs + 15) : 0;
        const water = waters < targetWaters ? Math.min(40, targetWaters - waters) : 0;
        return air > 0 || water > 0 ? { air, water, ...earth } : null;
    }
    return null;
}

/** Kills on one load of Prayer in the camps with several altar trips (150, 161, 121 and 126 tasks of hosted run 52664235308). */
const KILLS_PER_ALTAR_TRIP: Partial<Record<string, number>> = { hellhounds: 23, 'fire giants': 33, 'lesser demons': 49, 'blue dragons': 73 };
/** The laws of a whole task: two for each altar trip, out and back, and one spare. */
export const slayerTaskLaws = (name: string, left: number): number => 2 * Math.max(1, Math.ceil(left / (KILLS_PER_ALTAR_TRIP[name] ?? Infinity))) + 1;
/** Casts that a stock of laws and air runes pays: Lumbridge, Falador and Varrock take three airs. */
const teleportCasts = (items: Stock): number => Math.min(countById(items, 563), Math.floor(countById(items, 556) / 3));
/** True when the pack has too few teleports for the task and the bank fills them. An altar trip on foot out of the hellhound chambers
 *  takes 278 ticks more than one by teleport (134 tasks, run 52664235308). Case extra:slayer-hellhounds-one-law. */
export function lawReloadDue(name: string, left: number, pack: Stock, bank: Stock, magic: number): boolean {
    const held = teleportCasts(pack);
    return magic >= 45 && held < slayerTaskLaws(name, left) && teleportCasts([...pack, ...bank]) >= held + 2;
}

/** Elemental runes on a full shelf (varrock.inv runeshop, magic_guild.inv magicguildshop). */
const AUBURY_SHELF = 2_000, GUILD_SHELF = 3_000;
/** Coins for `units` of a 4-coin rune from a shelf of `stock` at Aubury (affordableRunes). */
function runeCost(units: number, stock: number): number {
    let sum = 0;
    for (let n = 0; n < units; n++) sum += shopUnitPrice(4, 1000, 10, stock - n, AUBURY_SHELF);
    return sum;
}
/** A purse that pays less than this many air runes is filled at the knights first. */
const LEAST_AIRS = 100;
/** The purse, pack and bank, that a low air rune stock needs, or 0 when the coins of the pack do. One purse trip takes about 270 ticks
 *  with the store, and each task with no teleports about 350 more (SLAYER_LAW_MIN_XP). Case extra:slayer-airs-no-coins.
 *  `shelf`: the air runes at Aubury by the last look at his shop. */
export function airPurseGoal(remainingXp: number, laws: number, airs: number, packCoins: number, bankCoins: number, ownsMirror: boolean, shelf = AUBURY_SHELF): number {
    if (remainingXp < 50_000 || laws < 8 || airs >= SLAYER_LOW_AIRS) return 0;
    const want = Math.min(250, laws * 5 - airs + 15), floor = Math.max(runeCoinFloor(ownsMirror, 0, bankCoins, airs), 1_500) + 200;
    return packCoins >= floor + runeCost(Math.min(want, LEAST_AIRS), shelf) ? 0 : floor + runeCost(want, shelf) + bankCoins;
}

/** The units of a 4-coin rune that `coins` buy from a shelf of `stock` that holds `full`. Each unit below `full` lifts the price by 1%
 *  of the cost, to 24 coins at 500 below (shop_delta 10). The price that the client gives is the one of a full shelf. */
export function affordableRunes(want: number, stock: number, full: number, coins: number): number {
    let n = 0;
    for (let left = coins; n < Math.min(want, stock); n++) {
        left -= shopUnitPrice(4, 1000, 10, stock - n, full);
        if (left < 0) break;
    }
    return n;
}

/** The pack coins that a rune purchase leaves: the reserve, a mirror shield included, and the `keep` coins of the weapon bought next. */
export const runeCoinFloor = (ownsMirror: boolean, keep: number, banked: number, airs = Infinity): number => {
    // Teleports are worth more than the shield: without it Turael replaces the cockatrices and the basilisks.
    const reserve = ownsMirror ? 1_000 : airs < SLAYER_LOW_AIRS ? SLAYER_LAW_KEEP_COINS : 5_200;
    return keep > 0 ? keep + Math.max(0, reserve - banked) : reserve;
};

/** Slayer XP a law rune serves: live NotHaggis spent 38 laws and its loot on 18 tasks of about 26,000 XP. */
export const SLAYER_XP_PER_LAW = 13_000;
/** A task takes about 350 ticks more with no laws (live NotHaggis: blue dragons 393 ticks outside the fights with laws and
 *  891 without, fire giants 629 and 922), and the store visit takes about 400: with less XP left it does not pay. */
const SLAYER_LAW_MIN_XP = 75_000;
/** Coins that stay: Chaeldar's antipoison and 500 for the fares (slayerMinCoinReserve).
 *  A law costs 240 on the empty live shelf, so the least spend buys 6 laws: three tasks with teleports. */
const SLAYER_LAW_KEEP_COINS = CHAELDAR_MIN_COINS + 500, SLAYER_LAW_MIN_SPEND = 1_500, SLAYER_LAW_PRICE = mostShopPrice(LUNDAIL_SHELF[563]!.cost);
/** Coins that a mirror shield must leave: the next Chaeldar task and the laws that the rest of the row lacks. A law saves
 *  about 180 ticks for 240 coins. The shield saves about 260 ticks a cockatrice task for 5,000. Case extra:slayer-row-few-coins. */
export const slayerCoinReserve = (remainingXp: number, magic: number, laws: number): number => magic < 66 || remainingXp < SLAYER_LAW_MIN_XP
    ? 0 : SLAYER_LAW_KEEP_COINS + Math.max(0, Math.ceil(remainingXp / SLAYER_XP_PER_LAW) - laws) * SLAYER_LAW_PRICE;
/** A high stage spends a law on each 6,700 to 9,000 XP, since it teleports to the altars too. Practice seed 8 had its last law with
 *  74,000 XP left and 3,402 coins, and walked for 13,000 ticks. */
const SLAYER_STAGE_LOW_LAWS = 8, SLAYER_STAGE_LAW_MIN_XP = 50_000, SLAYER_STAGE_XP_PER_LAW = 8_000;
/** The coins that a high stage must own before the store visit for its laws, or 0 when it needs no purse trip. */
export function lawPurseGoal(remainingXp: number, magic: number, laws: number, coins: number, thieving: number): number {
    const order = thieving >= 90 ? slayerLawOrder(remainingXp, magic, laws, Infinity, true) : null;
    if (!order) return 0;
    const goal = SLAYER_LAW_KEEP_COINS + Math.max(SLAYER_LAW_MIN_SPEND, Math.min(4_000, (order.laws - laws) * SLAYER_LAW_PRICE));
    return coins < goal ? goal : 0;
}
/** The Magic Guild store order when the laws run out, else null. Cases extra:slayer-ironman-few-laws and extra:slayer-ironman-late. */
export function slayerLawOrder(remainingXp: number, magic: number, laws: number, coins: number, highStage = false): GuildRunesOrder | null {
    const keepCoins = SLAYER_LAW_KEEP_COINS, low = highStage ? SLAYER_STAGE_LOW_LAWS : 4, minXp = highStage ? SLAYER_STAGE_LAW_MIN_XP : SLAYER_LAW_MIN_XP;
    if (magic < 66 || laws >= low || remainingXp < minXp || coins < keepCoins + SLAYER_LAW_MIN_SPEND) return null;
    const want = Math.ceil(remainingXp / (highStage ? SLAYER_STAGE_XP_PER_LAW : SLAYER_XP_PER_LAW));
    // slayerWithdrawals packs one law per 5 airs (Camelot). Falador takes a water, Lumbridge an earth, Trollheim 2 fires.
    const elements = Math.ceil(want / 2);
    return { alch: false, laws: want, held: { 556: want * 5, 555: elements, 557: elements, 554: Math.min(10, elements) }, keepCoins };
}

export function pickSlayerBoostPotion(
    taskName: string,
    attack: { level: number; baseLevel: number } | null | undefined,
    strength: { level: number; baseLevel: number } | null | undefined,
    inv: readonly { slot: number; id: number }[],
): { slot: number; id: number; next: number } | null {
    // An account with Prayer potions has super potions for the smaller monsters too.
    if (!BOOST_TASKS.has(taskName) && !(POTION_KIT_BOOST_TASKS.has(taskName) && inv.some(i => (PRAYER_POTION_IDS as readonly number[]).includes(i.id)))) return null;
    if (attack && attack.level <= attack.baseLevel + SLAYER_BOOST_REDRINK_DELTA) {
        for (const id of SUPER_ATTACK_DRINK_ORDER) {
            const item = inv.find(i => i.id === id);
            if (item) return { slot: item.slot, id, next: BOOST_POTION_NEXT[id]! };
        }
    }
    if (strength && strength.level <= strength.baseLevel + SLAYER_BOOST_REDRINK_DELTA) {
        for (const id of SUPER_STRENGTH_DRINK_ORDER) {
            const item = inv.find(i => i.id === id);
            if (item) return { slot: item.slot, id, next: BOOST_POTION_NEXT[id]! };
        }
    }
    return null;
}

export function canTeleportOutOfMorytania(inv: Stock, magic: number): boolean {
    const law = countById(inv, 563), air = countById(inv, 556);
    if (law < 1 || air < 3) return false;
    return (magic >= 25 && countById(inv, 554) >= 1)
        || (magic >= 31 && countById(inv, 557) >= 1)
        || (magic >= 37 && countById(inv, 555) >= 1);
}

/** Runes and level for a Trollheim Teleport. The spell also needs Eadgar's Ruse. */
export const canCastTrollheim = (inv: Stock, magic: number): boolean => magic >= 61 && countById(inv, 563) >= 2 && countById(inv, 554) >= 2;
/** True when the route planner takes the Trollheim Teleport: with the runes of the pack, or after a bank stop on the way. The
 *  teleport lands behind Dad's arena, so a walk to the arena's west gate then crosses it backwards and stops at the gate
 *  (hosted run 51730926751, extra:slayer-row-spare-alch seed 11). Two laws more pay for the way to the bank. */
export const trollheimRunes = (pack: Stock, bank: Stock, magic: number): boolean => canCastTrollheim(pack, magic)
    || (countById(pack, 563) + countById(bank, 563) >= 4 && canCastTrollheim([...pack, ...bank], magic));

/** Runes and level for a Camelot Teleport, which lands 32 tiles from the Seers bank. */
export const canCastCamelot = (inv: Stock, magic: number): boolean => magic >= 45 && countById(inv, 563) >= 1 && countById(inv, 556) >= 5;

export function shouldBuyAdamantSword(weaponId: number | undefined, remainingXp: number, totalCoins: number, ownedIds: ReadonlySet<number>): boolean {
    if (remainingXp < 150_000 || totalCoins < 20_000) return false;
    if (weaponId !== undefined && STRONG_MELEE_WEAPONS.has(weaponId)) return false;
    for (const id of STRONG_MELEE_WEAPONS) if (ownedIds.has(id)) return false;
    return true;
}

/** A dropped rune scimitar replaces a weaker weapon only. The dragon dagger with its special gives 4% more Slayer XP for each
 *  fight tick than the scimitar (hosted run 51237947923, 8 seeds, the same tasks). */
export function wantsDroppedScimitar(weaponId: number | undefined): boolean {
    return weaponId === undefined || !TIER1_MELEE_WEAPONS.has(weaponId);
}

/** The dagger and the poison to join: both must be in the pack (weapon_poison.rs2 opheldu). The poison does not wear off. */
export function daggerPoisonSlots(pack: readonly { id: number; slot: number }[]): { poison: number; dagger: number } | undefined {
    const poison = pack.find(i => i.id === WEAPON_POISON)?.slot, dagger = pack.find(i => i.id === DRAGON_DAGGER)?.slot;
    return poison === undefined || dagger === undefined ? undefined : { poison, dagger };
}

/** The Crafting level that cuts a diamond (skill_crafting gem.struct). */
const DIAMOND_CRAFTING = 43;
/** What gives the cut diamond that the door of the Zanaris market takes (doorman.rs2): the diamond, or an uncut one and a
 *  chisel. Undefined when the account has neither. */
export function marketDiamond(count: (id: number) => number, crafting: number): readonly number[] | undefined {
    if (count(DIAMOND) > 0) return [DIAMOND];
    return count(UNCUT_DIAMOND) > 0 && count(CHISEL) > 0 && crafting >= DIAMOND_CRAFTING ? [UNCUT_DIAMOND, CHISEL] : undefined;
}

export type SlayerWeaponUpgrade = 'dragon_dagger' | 'rune_sword' | 'adamant_sword' | null;
/** The coins that each upgrade takes. A rune purchase before it leaves them. */
const weaponCoinsOf = (upgrade: SlayerWeaponUpgrade): number =>
    upgrade === 'dragon_dagger' ? DRAGON_DAGGER_COINS : upgrade === 'rune_sword' ? 21_000 : upgrade === 'adamant_sword' ? 2_140 : 0;

export function chooseSlayerWeaponUpgrade(opts: {
    weaponId: number | undefined;
    remainingXp: number;
    totalCoins: number;
    ownedIds: ReadonlySet<number>;
    attackLevel: number;
    craftingLevel: number;
    questPoints: number;
    hasLostCity: boolean;
}): SlayerWeaponUpgrade {
    if (opts.remainingXp < 150_000) return null;
    const ownsAny = (set: ReadonlySet<number>) =>
        (opts.weaponId !== undefined && set.has(opts.weaponId)) || [...set].some(id => opts.ownedIds.has(id));
    if (ownsAny(TIER1_MELEE_WEAPONS)) return null;
    if (
        opts.totalCoins >= 32_500
        && opts.attackLevel >= 60
        && opts.hasLostCity
        && opts.ownedIds.has(DRAMEN_STAFF)
        && marketDiamond(id => Number(opts.ownedIds.has(id)), opts.craftingLevel)
    ) {
        return 'dragon_dagger';
    }
    if (!ownsAny(RUNE_OR_BETTER_WEAPONS) && opts.totalCoins >= 22_000 && opts.attackLevel >= 40 && opts.questPoints >= 32) {
        return 'rune_sword';
    }
    return shouldBuyAdamantSword(opts.weaponId, opts.remainingXp, opts.totalCoins, opts.ownedIds) ? 'adamant_sword' : null;
}

/** Melee damage of a neck item over a bare neck: a dragon dagger at 99 with both boost prayers, over the recorded task mix. */
const AMULET_DAMAGE: ReadonlyMap<number, number> = new Map([
    [1725, 1.094], [1712, 1.073], [1710, 1.073], [1708, 1.073], [1706, 1.073], [1704, 1.073], [1731, 1.0635], [1478, 1.0105],
]);
/** Five live runs give 19.4 to 20.6 Slayer XP a tick of the fights. */
const SLAYER_XP_PER_FIGHT_TICK = 20;
/** From the Duel Arena extra:slayer-amulet-strength took 152 to 157 ticks with the wool and extra:slayer-amulet-power 254 with
 *  wool, gold and mould. The furnace share allows for a farther start. */
const AMULET_TRIP_TICKS = { furnace: 110, wool: 95, gold: 60, mould: 60 };

export interface SlayerAmuletPlan { kind: MeleeAmulet; saved: number; cost: number; goldBar: boolean; wool: boolean; mould: boolean }
type AmuletStock = Omit<Parameters<typeof planAmulet>[1], 'needGoldRing' | 'ownedAsGood' | 'gems' | 'runes'>;

/** The amulet whose trip saves the most fight ticks over the rest of the grind, or null when no trip pays twice its cost. */
export function chooseSlayerAmulet(o: { remainingXp: number; count: (id: number) => number; stock: AmuletStock }): SlayerAmuletPlan | null {
    const damage = Math.max(1, ...[...AMULET_DAMAGE].filter(([id]) => o.count(id) > 0).map(([, d]) => d));
    const plans = (['amulet_of_strength', 'amulet_of_power'] as const).flatMap(kind => {
        const spec = amuletSpec(kind), next = AMULET_DAMAGE.get(spec.product)!;
        const plan = planAmulet(kind, { ...o.stock, needGoldRing: false, ownedAsGood: damage >= next ? 1 : 0,
            gems: o.count(spec.gem) + (o.count(CHISEL) > 0 ? o.count(spec.uncut) : 0), runes: o.count(spec.rune) });
        if (!plan.craft) return [];
        const saved = Math.round(o.remainingXp / SLAYER_XP_PER_FIGHT_TICK * (1 - damage / next));
        const cost = AMULET_TRIP_TICKS.furnace + (plan.needShearWool ? AMULET_TRIP_TICKS.wool : 0)
            + (plan.goldOresToMine ? AMULET_TRIP_TICKS.gold : 0) + (plan.needAmuletMould ? AMULET_TRIP_TICKS.mould : 0);
        return saved >= 2 * cost ? [{ kind, saved, cost, goldBar: plan.goldBarsToWithdraw > 0, wool: !plan.needShearWool, mould: !plan.needAmuletMould }] : [];
    });
    return plans.sort((a, b) => (b.saved - b.cost) - (a.saved - a.cost))[0] ?? null;
}

/** The stop at the gem merchant and at Aemad, with the teleport to Ardougne (extra:slayer-amulet-parts). */
const AMULET_PARTS_TICKS = 130;
/** True when only the wool is missing and the amulet still pays twice for its trip with the stop that buys the wool. */
export function wantsAmuletParts(o: Parameters<typeof chooseSlayerAmulet>[0]): boolean {
    if (o.stock.ballsOfWool > 0 || o.stock.shears > 0) return false;
    const plan = chooseSlayerAmulet({ ...o, stock: { ...o.stock, ballsOfWool: 1 } });
    return plan !== null && plan.saved >= 2 * (plan.cost + AMULET_PARTS_TICKS);
}

/** The ruby of the merchant: cost 1,000 (ruby.obj) at his 1.5 (param shop_sell_multiplier). */
const RUBY_COINS = 1_500;
/** The knights beside the merchant pay for it when the purse is short (fillPurse). */
const RUBY_PURSE_TICKS = 150;
/** True when the account holds no gem for a better amulet, and the ruby of the gem merchant pays twice for its trip. */
export function wantsRuby(o: Parameters<typeof chooseSlayerAmulet>[0]): boolean {
    if (chooseSlayerAmulet({ ...o, stock: { ...o.stock, ballsOfWool: 1 } })) return false;
    const plan = chooseSlayerAmulet({ ...o, count: id => id === RUBY ? 1 : o.count(id), stock: { ...o.stock, ballsOfWool: 1 } });
    return plan !== null && plan.saved >= 2 * (plan.cost + AMULET_PARTS_TICKS + RUBY_PURSE_TICKS);
}

export function slayerSpecBar(weaponId: number | undefined): string | undefined {
    if (weaponId === 1215 || weaponId === 1231 || weaponId === 5698) return 'combat_stabsword:specbar';
    if (weaponId === 1305) return 'combat_hacksword:specbar';
    if (weaponId === 1434) return 'combat_spiked:specbar';
    return undefined;
}

export function shouldFireSlayerSpec(
    weaponId: number | undefined,
    specialEnergy: number | undefined,
    specialActive: boolean | undefined,
    targetHp: number | null | undefined,
    now: number,
    lastSpecAt: number,
): string | undefined {
    const bar = slayerSpecBar(weaponId);
    if (!bar || (specialEnergy ?? 0) < 25 || specialActive || now - lastSpecAt < 3) return undefined;
    if (targetHp !== null && targetHp !== undefined && targetHp < 15) return undefined;
    return bar;
}

/** What a page says of the task. `open`: a master sees a task in progress and does not name it (slayer_master.rs2). */
export function readSlayerTask(text: string): Task | 'unassigned' | 'open' | undefined {
    const line = text.toLowerCase().replace(/(?:\||\\n|\s)+/g, ' ');
    if (line.includes('you need something new to hunt.')) return 'unassigned';
    if (line.includes("you're still hunting something")) return 'open';
    const first = /start you off hunting ([a-z ]+), you'll need to kill (\d+) of them/.exec(line);
    const next = /your new task is to kill (\d+) ([a-z ]+)\./.exec(line);
    const resume = /currently assigned to kill ([a-z ]+); only (\d+) more to go/.exec(line);
    // The pinned server says "Moss Giant", and an open upstream change says "Moss Giants".
    const name = (first?.[1] ?? next?.[2] ?? resume?.[1])?.replace(/^moss giants$/, 'moss giant');
    if (!name) return;
    const left = Number(first?.[2] ?? next?.[1] ?? resume?.[2]);
    if ((!Object.hasOwn(ALL_SLAYER_CAMPS, name) && !SKIPPABLE_SLAYER_TASKS.has(name)) || !Number.isSafeInteger(left) || left < 1) {
        throw Error('unsupported Slayer assignment ' + name);
    }
    return { name, left };
}

const GEM_CHOICE = /^(how am i doing so far\?|that's all thanks\.?)$/i;
const MASTER_CHOICE = /^(who are you\?|never heard of you\.*|wow, can you teach me\?|i need another assignment\.?|no that's okay, i'll take a task from you\.?|okay, great!)$/i;
// Turael offers a new task in place of a hard one. Only a skip takes it.
const KEEP_TASK = /^no, thanks\.?$/i;
const SKIP_CHOICE = /^(i need another assignment\.?|yes, please\.?|no that's okay, i'll take a task from you\.?|okay, great!)$/i;

/** The page of the gem opens 2 ticks after its use. A prayer click in the tick between leaves no page, and the prayer flicks come
 *  every 3 ticks under attack, so the interval of the next use must not be a multiple of 3. */
const GEM_AGAIN_TICKS = 4;
/** Between several monsters each hit closes the page of the gem. After this time the account asks a master, away from them. */
const GEM_SILENT_TICKS = 24;

const dialogueCursor = (s: Session) => Math.max(0, ...(s.sdk.getState()?.recentDialogs ?? []).map(d => d.observationId ?? 0));

// StateCollector publishes the page text in recentDialogs, sometimes a tick after the options.
// Read only pages that arrived after this interaction. A previous task can still be in the list.
export async function readSlayerDialogue(
    s: Session,
    gem: boolean,
    stop: () => boolean,
    cursor: number,
    opts?: { skip?: boolean; master?: MasterKey; again?: () => Promise<unknown>; silentAfter?: number; leaveEarly?: boolean },
): Promise<Task | 'unassigned' | 'open' | 'silent'> {
    let result: Task | 'unassigned' | 'open' | undefined;
    const read = (text: string) => {
        const task = readSlayerTask(text);
        // A skip goes on to the page with the new task.
        if (task !== 'open' || !opts?.skip) result ??= task;
    };
    let sent: string | undefined;
    let blankHeld = false;
    let opened = gem;
    const npcSpec = MASTERS[opts?.master ?? 'turael'];
    const choiceRe = gem ? GEM_CHOICE : (opts?.skip ? SKIP_CHOICE : MASTER_CHOICE);
    const start = s.tick();
    let clickedAt = start, pageAt = start, seen = cursor;
    while (!stop() && s.tick() - start < 65) {
        for (const entry of s.sdk.getState()?.recentDialogs ?? []) {
            if ((entry.observationId ?? 0) > cursor) {
                opened = true;
                if (entry.observationId! > seen) { seen = entry.observationId!; pageAt = s.tick(); }
                read(entry.text.join(' '));
            }
        }
        if (opts?.leaveEarly && typeof result === 'object') return result;
        const d = s.sdk.getDialog();
        if (d?.isOpen) {
            opened = true;
            pageAt = s.tick();
            const text = [d.text, ...(d.allComponents ?? []).map(c => c.text)].filter(Boolean).join(' ');
            read(text);
            if (opts?.leaveEarly && typeof result === 'object') return result;
            const page = d.pageId ?? JSON.stringify([text, d.options]);
            const streamingBlank = d.pageId == null && text === '' && d.options.length <= 1;
            const holdBlank = streamingBlank && !blankHeld;
            blankHeld = streamingBlank;
            const canClick = !d.isWaiting && sent !== page && !holdBlank;
            if (canClick) {
                const choice = d.options.find(o => choiceRe.test(o.text.trim()))
                    ?? (gem || opts?.skip ? undefined : d.options.find(o => KEEP_TASK.test(o.text.trim())));
                if (!choice && (d.options.length > 1 || (d.options.length && !/continue/i.test(d.options[0]!.text)))) {
                    throw Error('unexpected Slayer dialogue choices');
                }
                const click = choice ? await s.sdk.clickDialogByText(choice.text) : await s.sdk.sendClickDialog(d.options[0]?.index ?? 0);
                if (!click.success) throw Error('Slayer dialogue rejected: ' + click.message);
                sent = page;
            }
        } else if (result) {
            return result;
        } else if (!opened) {
            // A moving master can keep the approach active without opening a page: an account that stands diagonal to him gets
            // no page and no message until he walks on. Click him again every 6 ticks.
            // Behind a wall of his house the server ends the approach with "I can't reach that!": click again for each one.
            // Both only before the first page, inside the original deadline.
            const refused = sawTargetRefusalMessage(s.sdk.getState()?.gameMessages, clickedAt) > 0;
            if (refused || s.tick() - clickedAt >= 6) {
                const npc = s.sdk.getState()?.nearbyNpcs.find(n => n.id === npcSpec.id && n.name === npcSpec.name);
                if (!npc || !(await s.sdk.sendInteractNpc(npc.index, 1)).success) throw Error(npcSpec.name + ' approach lost');
                clickedAt = s.tick();
            }
        } else if (opts?.again && s.tick() - pageAt >= GEM_AGAIN_TICKS) {
            if (s.tick() - start >= (opts.silentAfter ?? Infinity)) return 'silent';
            pageAt = s.tick();
            sent = undefined;
            console.log('SLAYER_GEM_AGAIN ' + JSON.stringify({ after: s.tick() - start }));
            await opts.again();
        }
        await waitTicks(s, 1);
    }
    throw Error('Slayer assignment not observed');
}

// A late respawn can put the last hit and the server's XP queue across the no-credit deadline.
// Only positive player damage to this victim buys time. Repeated clicks and other combat do not.
// `grown`: a blue dragon of GROWN_DRAGON_CAMP has 105 HP against 50 of a baby, and a kill takes 85 ticks with a rune
// scimitar. A practice run ended its row after 141 ticks on one of them.
export function slayerStallBudget(name: string, grown = false, victimHit = false): { minTicks: number; maxTicks: number } {
    // A black demon has 157 HP and Defence 152: about 91 ticks a kill.
    if (grown || name === 'black demons') return { minTicks: 260, maxTicks: 380 };
    if (name === 'fire giants' || name === 'bloodveld' || name === 'hellhounds' || name === 'dagannoth') return { minTicks: 180, maxTicks: 260 };
    // Give a spear the same 35 swings as a scimitar once we know this target takes damage.
    if (victimHit && LEAF_BLADE_TASKS.has(name)) return { minTicks: 35 * 5, maxTicks: 200 };
    if (HIGH_HP_TASKS.has(name)) return { minTicks: 140, maxTicks: 200 };
    return { minTicks: 85, maxTicks: 125 };
}

export function slayerCreditStalled(now: number, since: number, victim: number | undefined, events: readonly CombatEvent[] = [], maxTicks = 125, minTicks = 85): boolean {
    if (now - since < minTicks) return false;
    if (victim === undefined || now - since >= maxTicks) return true;
    // Four missed swings can separate the last damaging hit from the kill. Allow
    // up to five 4t swings only with two distinct damage ticks in the last six.
    let first: number | undefined, latest = -Infinity;
    for (const e of events) {
        if (e.type !== 'damage_dealt' || e.sourceType !== 'player' || e.targetType !== 'npc' ||
            e.targetIndex !== victim || !(e.damage > 0 && e.tick <= now && e.tick >= now - 24)) continue;
        if (now - e.tick <= 12) return false;
        first ??= e.tick;
        latest = Math.max(latest, e.tick);
        if (first !== e.tick && now - latest <= 20) return false;
    }
    return true;
}

/** A camp can stand empty this long: a kalphite worker stands up again after 100 ticks, a wolf after 180. */
const EMPTY_CAMP_TICKS = 200;
/**
 * The hunt got no credit for too long. The ticks before a target count as waiting for a respawn: a worker that came into
 * reach 81 ticks after the last kill had 4 ticks left to die in. A camp that gives no credit at all still ends the hunt.
 */
export function slayerHuntEnded(hunt: { now: number; since: number; victim: number | undefined; victimSince: number }, events: readonly CombatEvent[] | undefined,
    { minTicks, maxTicks }: { minTicks: number; maxTicks: number }): boolean {
    const gap = hunt.now - hunt.since;
    if (gap >= EMPTY_CAMP_TICKS + maxTicks) return true;
    if (hunt.victim === undefined) return gap >= Math.max(minTicks, EMPTY_CAMP_TICKS);
    return slayerCreditStalled(hunt.now, Math.max(hunt.since, hunt.victimSince), hunt.victim, events, maxTicks, minTicks);
}

export const HELLHOUND_CHAMBERS: readonly Point[] = [
    { x: 2860, z: 9840, level: 0 }, // West chamber (7 spawns: 2851..2864, 9837..9852)
    { x: 2869, z: 9835, level: 0 }, // East corridor (5 spawns: 2867..2871, 9822..9840, safely north of Poison spiders)
];
/**
 * Three spawns that respawn in 60 ticks feed one player (47 ticks a kill), not two: live FastHaggis and HaggisAgain stood
 * still for 13 and 14 % of 300 ticks together in the west room beside a full east room, 32 tiles away.
 */
export const FIRE_GIANT_ROOMS: readonly Point[] = [
    { x: 2577, z: 9893, level: 0 }, // East room (7 spawns: 2573..2581, 9890..9897)
    { x: 2565, z: 9886, level: 0 }, // West room (3 spawns: 2562..2568, 9886..9889)
];
/** The rooms of a camp that a wall parts, the first one first. The bot goes to the next room when its own has no target. */
export const CAMP_ROOMS: Partial<Record<SlayerTaskName, readonly Point[]>> = { hellhounds: HELLHOUND_CHAMBERS, 'fire giants': FIRE_GIANT_ROOMS };
/** The area whose players share the spawns of a camp: 15 tiles around it, or around each of its rooms. */
export function slayerSiteBox(site: Point): SiteBox {
    const tiles = Object.values(CAMP_ROOMS).find(rooms => rooms.some(c => c.x === site.x && c.z === site.z)) ?? [site];
    const xs = tiles.map(p => p.x), zs = tiles.map(p => p.z);
    return { minX: Math.min(...xs) - 15, maxX: Math.max(...xs) + 15, minZ: Math.min(...zs) - 15, maxZ: Math.max(...zs) + 15, level: site.level };
}

const inHellhoundChambers = (p: Pos) => !!p && p.worldX < 2880 && playerInBox(p, slayerSiteBox(HELLHOUND_CHAMBERS[0]!));
const playerInBox = (p: NonNullable<Pos>, box: SiteBox) => p.level === box.level && p.worldX >= box.minX && p.worldX <= box.maxX && p.worldZ >= box.minZ && p.worldZ <= box.maxZ;
/** A login inside a camp goes on with the task there: a crowd wait ends like that every 10 minutes. The bank and the shops wait. */
export const resumesAtCamp = (p: Pos): boolean => !!p && [...Object.values(ALL_SLAYER_CAMPS), ...Object.values(STRONG_SLAYER_CAMPS), ATOLL_GUARD_CAMP]
    .some(camp => playerInBox(p, slayerSiteBox(camp)));

/** Logged-out ticks before the next look at a crowded camp whose task Turael does not replace: 10 minutes. */
const CROWD_WAIT_TICKS = 1_500;
/** slayer_master.rs2 slayer_master_assign: Turael replaces a task that is not in his own table (~has_turael_task). */
export const turaelReplaces = (name: string): boolean => !Object.hasOwn(SLAYER_CAMPS, name);

/**
 * Counts the other players in a box: the live world feed, or the CROWD=<task>:<n>[,<m>] argument of a practice run. `then`
 * is the count of each look after the first one.
 */
type Census = (task: string, box: SiteBox) => number;
export type PracticeCrowd = { task: string; players: number; then?: number };
export async function readSlayerCensus(account: string, server: string | undefined, practice?: PracticeCrowd, read = () => readWorldRoster()): Promise<Census | null> {
    if (!isLiveWorld(server)) return practice ? task => task === practice.task ? practice.players : 0 : null;
    try {
        const rows = await read(), own = new Set([account.toLowerCase()]);
        return (_task, box) => playersIn(rows, box, own).length;
    } catch {
        return null;
    }
}

/** The longest walk between two kills: a longer one leads around a wall. */
const KILL_WALK_MAX_STEPS = 22;
/** Another room of the camp can hold a live monster, so a camp with rooms waits only this long at one spawn. */
const ROOM_SPAWN_WAIT_TICKS = 15;
const ROOM_MAX_PATH_STEPS = 22; // Under RS2 findPathToEntity 25-step limit minus Hellhound wanderrange=3.
const TARGET_REFUSAL_RE = /can't reach|cannot reach|already under attack|someone else is fighting/i;

export function sawTargetRefusalMessage(
    messages: readonly { tick?: number; text?: string }[] | undefined,
    afterTick: number,
): number {
    let newest = -1;
    for (const m of messages ?? []) {
        const t = m.tick ?? -1;
        if (t > afterTick && TARGET_REFUSAL_RE.test(String(m.text ?? ''))) {
            if (t > newest) newest = t;
        }
    }
    return newest;
}

export function shouldDropStalledSlayerTarget(opts: {
    now: number;
    victimSince: number;
    lastProgressTick: number;
    refusalTick: number;
    targetedByOther?: boolean;
    /** We hit this target. Another player who hits first holds it, and the chase only counts as progress. */
    hit?: boolean;
    stallTicks?: number;
}): boolean {
    if (opts.refusalTick > opts.victimSince) return true;
    if (opts.targetedByOther && opts.hit === false) return true;
    if (opts.targetedByOther && opts.now - opts.lastProgressTick >= 5) return true;
    return opts.now - opts.lastProgressTick >= (opts.stallTicks ?? 12);
}

export function nextSlayerPatrolPoint(taskName: SlayerTaskName, currentSite: Point): Point | null {
    const rooms = CAMP_ROOMS[taskName];
    if (!rooms) return null;
    const idx = rooms.findIndex(c => c.x === currentSite.x && c.z === currentSite.z && c.level === currentSite.level);
    return rooms[(idx + 1) % rooms.length]!;
}

export function shouldLootSlayerLawRunes(ownedLaws: number, remainingXp: number, hasSpaceOrStack: boolean): boolean {
    return remainingXp >= 30_000 && ownedLaws < 90 && hasSpaceOrStack;
}

export function slayerTarget(
    s: Session,
    site: Camp,
    victim?: number,
    plan?: PathDeps['plan'],
    opts?: { maxSteps?: number; excluded?: ReadonlyMap<number, number>; now?: number },
): NearbyNpc | undefined {
    const st = s.sdk.getState();
    if (!st || st.player?.level !== site.level) return;
    const self = resolveSelfSlot(st, s.client);
    const from = { x: st.player.worldX, z: st.player.worldZ };
    const radius = 15;
    const excluded = opts?.excluded;
    const now = opts?.now ?? (typeof s.tick === 'function' ? s.tick() : 0);
    const candidates = st.nearbyNpcs.flatMap(n => {
        const defending = isNpcTargetingMe(st, n, self);
        if (n.reachable === false || !site.ids.includes(n.id) || n.hp === 0 || findAttackOp(n) === undefined ||
            isNpcTargetingOtherPlayer(st, n, self) || (n.inCombat && !defending) ||
            (!defending && excluded && (excluded.get(n.index) ?? -Infinity) > now)) return [];
        const to = { x: n.tileX ?? n.x, z: n.tileZ ?? n.z };
        if (site === ATOLL_GUARD_CAMP && guardNearTrapdoor(to.x, to.z)) return [];
        // A worker can step beyond the camp boundary while the player closes. Finish a short pursuit
        // within one camp diameter, but never start a new pull outside the original radius.
        const pursuing = n.index === victim;
        const limit = plan && (pursuing || defending) ? 2 * radius : radius;
        if (Math.max(Math.abs(to.x - site.x), Math.abs(to.z - site.z)) > limit) return [];
        return [{ n, defending, pursuing, to }];
    }).sort((a,b) => Number(b.defending) - Number(a.defending) ||
        Number(b.pursuing) - Number(a.pursuing) ||
        Number(!a.defending && !!site.spare?.includes(a.n.id)) - Number(!b.defending && !!site.spare?.includes(b.n.id)) ||
        Number(site.first?.includes(b.n.id) ?? false) - Number(site.first?.includes(a.n.id) ?? false) || a.n.distance - b.n.distance);
    if (!plan) return candidates[0]?.n;
    // The client's reachable flag includes long paths across walls/tunnels (e.g. 153-tile Kalphite tunnels
    // or 24-38 tile routes around Taverley Hellhounds' central rock wall, exceeding server findPathToEntity's 25-step cap).
    // Validate the priority target first. Only search for alternatives if it cannot be pursued.
    let best: NearbyNpc | undefined, shortest = (opts?.maxSteps ?? 2 * radius) + 1;
    for (const { n, to, pursuing, defending } of candidates) {
        if (n.distance >= shortest) continue;
        if (to.x === from.x && to.z === from.z) return n;
        const corners = plan(site.level, from, to);
        const end = corners.at(-1);
        if (!end || end.x !== to.x || end.z !== to.z) continue;
        const steps = expandPath(from, corners).length;
        if (steps >= shortest) continue;
        if (defending || pursuing) return n;
        best = n;
        shortest = steps;
    }
    return best;
}

const near = (s: Session, goal: Point, radius: number) => {
    const p = s.sdk.getState()?.player;
    return p && p.level === goal.level && Math.max(Math.abs(p.worldX - goal.x), Math.abs(p.worldZ - goal.z)) <= radius;
};

const CAVE = { x: 2796, z: 3615, level: 0 }, BURROW = { x: 3226, z: 3108, level: 0 };
const CAVE_EXIT = { x: 2808, z: 10002, level: 0 }, BURROW_EXIT = { x: 3483, z: 9510, level: 2 };
const EDGE_EXIT = { x: 3096, z: 3467, level: 0 };
// Inside the Edgeville trapdoor yard (z >= 3468, north of the ruins wall) so goTo does not stop at 3096,3467 south of the fence.
const EDGE_APPROACH = { x: 3095, z: 3469, level: 0 };
const EDGE_POINTS: readonly Point[] = [SLAYER_CAMPS.zombies, SLAYER_CAMPS.skeletons, VANNAKA_CAMPS['hill giants'], VANNAKA];
const ICE_SURFACE = { x: 3008, z: 3150, level: 0 }, ICE_CAVE = { x: 3008, z: 9550, level: 0 };
const VOLCANO_SURFACE = { x: 2856, z: 3168, level: 0 }, VOLCANO_CAVE = { x: 2856, z: 9569, level: 0 };
const LUMBRIDGE_CHURCH = { x: 3243, z: 3207, level: 0 };
const SEERS_BANK = { x: 2724, z: 3493, level: 0 };
const WF_RAFT_STAND = { x: 2511, z: 3494, level: 0 }, WF_RAFT = { id: 1987, x: 2509, z: 3493 };
const WF_ROCK = { id: 1996, x: 2512, z: 3468 }, WF_TREE = { id: 2020, x: 2512, z: 3465 };
const WF_LEDGE_DOOR = { id: 2010, x: 2511, z: 3464 }, WF_EXIT_DOOR = { id: 2000, x: 2575, z: 9861 };
const WF_BARREL = { id: 2022, x: 2512, z: 3463 }, WF_RIVER_BANK = { x: 2527, z: 3413, level: 0 };
const WF_TOMB_STAND = { x: 2557, z: 3444, level: 0 }, WF_TOMBSTONE = { id: 1992, x: 2558, z: 3444 };
const WF_CHEST = { x: 2530, z: 9844, closed: 1994, open: 1995 };
const SLAYER_TOWER_L0_STAIRS = { x: 3438, z: 3538, level: 0 }, SLAYER_TOWER_L1_STAIRS = { x: 3433, z: 3538, level: 1 };
const SLAYER_TOWER_UP = { id: 4493, x: 3434, z: 3537 }, SLAYER_TOWER_DOWN = { id: 4494, x: 3434, z: 3537 };
// The two ladders and the strange wall below the lighthouse (quest_horror.rs2:168-177,308-321,471-477).
const LIGHTHOUSE_STEP = { x: 2509, z: 3635, level: 0 }, LIGHTHOUSE_DOOR = { id: 4577, x: 2509, z: 3636 };
const LIGHTHOUSE_LADDER = { id: 4383, x: 2509, z: 3644 }, LIGHTHOUSE_WALL = { id: 4545, x: 2516, z: 10003 };
const LIGHTHOUSE_LADDER_DOWN = { id: 4485, x: 2515, z: 10006 }, LIGHTHOUSE_LADDER_UP = { id: 4413, x: 2515, z: 10007 };
const LEGENDS_OUTSIDE = { x: 2728, z: 3348, level: 0 };
const LEGENDS_GATE = { id: 2391, x: 2728, z: 3349 }, LEGENDS_DOOR = { id: 2896, x: 2728, z: 3373 };
const LEGENDS_STAIRS_DOWN = { id: 1733, x: 2724, z: 3374 }, LEGENDS_STAIRS_UP = { id: 1734, x: 2724, z: 9774 };
const inBox = (p: { worldX: number; worldZ: number; level: number } | null | undefined, x1: number, z1: number, x2: number, z2: number, level = 0) =>
    !!p && p.level === level && p.worldX >= x1 && p.worldX <= x2 && p.worldZ >= z1 && p.worldZ <= z2;
type Pos = { worldX: number; worldZ: number; level: number } | null | undefined;
const inEdgeDungeon = (p: Pos) => inBox(p, 3070, 9825, 3155, 9919);
const inFremCave = (p: Pos) => inBox(p, 2680, 9980, 2820, 10050);
const inWaterfallDungeon = (p: Pos) => inBox(p, 2555, 9855, 2610, 9920);
export const onWaterfallLedge = (p: Pos) => inBox(p, 2510, 3462, 2513, 3464);
export const onWaterfallIsland = (p: Pos) => inBox(p, 2510, 3465, 2515, 3483);
const inGlarialTomb = (p: Pos) => inBox(p, 2520, 9795, 2560, 9850);
const inAsgarnianIce = (p: Pos) => inBox(p, 2985, 9535, 3075, 9600);
const inKaramjaVolcano = (p: Pos) => inBox(p, 2815, 9540, 2875, 9615);
export const inSlayerTowerUpper = (p: Pos) => inBox(p, 3404, 3530, 3455, 3585, 1);
/** The black demons' room. It opens east to the baby dragons, and north to the poison spiders of the hellhound way. */
export const inBlackDemonRoom = (p: Pos) => inBox(p, 2845, 9758, 2880, 9789);
export const inLegendsBasement = (p: Pos) => inBox(p, 2685, 9755, 2740, 9795);
export const inLegendsYard = (p: Pos) => inBox(p, 2720, 3350, 2736, 3373);
const inLegendsHall = (p: Pos) => inBox(p, 2720, 3374, 2736, 3384);
// Melee dagannoths hit through Protect from Missiles. extra:slayer-dagannoth lost 138 to 175 HP in 39 kills.
const DAGANNOTH_HEAL_PER_KILL = 4, DAGANNOTH_RESTOCK_HP = 50, DAGANNOTH_END_HP = 55;
// Food for the walk out. Without food the HP floor takes the walk over and prays against melee, while the crowd shoots
// (extra:slayer-ironman-full seed 9: 44 HP lost in 30 ticks).
const DAGANNOTH_EXIT_HEAL = 20;
/** Food above the mean need of the kills (extra:slayer-dagannoth-lean). The cavern is left for more food before it runs out,
 *  and with none left for Turael. */
const DAGANNOTH_FOOD_MARGIN = 1.25;
export const dagannothFoodEnough = (heal: number, left: number): boolean =>
    heal >= DAGANNOTH_FOOD_MARGIN * DAGANNOTH_HEAL_PER_KILL * left + DAGANNOTH_EXIT_HEAL;
/** Several dagannoths of both kinds hit at once: 23 HP went between the eat at 40 HP and the next one, and the hunt stopped at
 *  17 HP (whole-route run 51641717594 seed 7). An earlier eat takes the same food. The food for the way out keeps the usual level. */
export const dagannothEatAt = (pack: Stock): number | undefined => (slayerFoodHeal(pack) > DAGANNOTH_EXIT_HEAL ? 60 : undefined);
/**
 * The Hitpoints that end the run of a session with no HP floor (hp-floor.ts). A floor eats, or leaves the camp and ends the run
 * itself when it cannot. One hit can leave 1 Hitpoint with food in the pack, and the end of the run then stopped the row.
 */
export const slayerHpSpent = (hp: number, pack: Stock, floor: boolean): boolean => !floor && hp < (slayerFoodHeal(pack) > 0 ? 10 : 20);
const SLAYER_FOOD_HEAL: readonly (readonly [id: number, heal: number])[] = [[385, 20], [373, 14], [365, 13], [379, 12], [361, 10], [329, 9], [333, 7]];
export const slayerFoodHeal = (items: Stock) => SLAYER_FOOD_HEAL.reduce((sum, [id, heal]) => sum + heal * countById(items, id), 0);
/** The strongest banked food for `left` dagannoths, in the free pack slots less one. With `lostHp`, the amount for one bank
 *  stop: the food first restores that HP, and an unlucky task loses 8 HP a kill (extra:slayer-dagannoth-trout seed 7). */
export function dagannothFood(pack: Stock, bank: Stock, left: number, lostHp?: number): { id: number; amount: number }[] {
    const perKill = lostHp === undefined ? DAGANNOTH_HEAL_PER_KILL : 2 * DAGANNOTH_HEAL_PER_KILL;
    return foodFor(left * perKill + DAGANNOTH_EXIT_HEAL + (lostHp ?? 0) - slayerFoodHeal(pack), 27 - pack.length, bank);
}
/** Bank requests for food that heals `need` in `slots` slots, the strongest food first. */
function foodFor(need: number, slots: number, bank: Stock): { id: number; amount: number }[] {
    const out: { id: number; amount: number }[] = [];
    for (const [id, heal] of SLAYER_FOOD_HEAL) {
        const amount = Math.min(Math.ceil(need / heal), slots, countById(bank, id));
        if (amount <= 0) continue;
        out.push({ id, amount });
        need -= amount * heal;
        slots -= amount;
    }
    return out;
}
/** Kit that one kind of task uses. */
const TASK_KIT: readonly number[] = [ROPE, PASS, EARMUFFS, NOSE_PEG, MIRROR_SHIELD, LEAF_BLADED_SPEAR, GLARIAL_AMULET];
/** Task items that a dagannoth task leaves in the bank: each slot carries food, and a food trip out of the cavern costs 345 ticks. */
export const dagannothSpare = (id: number): boolean => TASK_KIT.includes(id) || DAGANNOTH_BANKED.includes(id) || antidotes.some(d => d.id === id);
/** The staff for Zanaris, the gem, the coins and the fire and earth runes: the bank stop before the next task takes them back.
 *  The teleports in and out of the cavern take air, law and water runes. */
const DAGANNOTH_BANKED: readonly number[] = [DRAMEN_STAFF, GEM, 995, 554, 557];
/** Kit that a task put in the bank, for the next bank stop to take back. */
export const taskKitBanked = (bank: Stock, carried: Stock): boolean => [...TASK_KIT, DRAMEN_STAFF, GEM].some(id => countById(bank, id) > 0 && !countById(carried, id));
/** Leave the cavern for more food while the exit food is still in the pack. The last kills need no trip when HP and food cover them. */
export const dagannothRestockDue = (hp: number, pack: Stock, left = Infinity): boolean => hp < DAGANNOTH_RESTOCK_HP && slayerFoodHeal(pack) <= DAGANNOTH_EXIT_HEAL
    && hp + slayerFoodHeal(pack) - left * DAGANNOTH_HEAL_PER_KILL < DAGANNOTH_END_HP;
/** True while the food does not cover the kills that are left. Then the large dagannoths are not pulled: they give 120 XP
 *  against 70, but only they hit through the prayer. One that attacks is still killed first. */
export const dagannothFoodShort = (hp: number, pack: Stock, left: number): boolean =>
    hp + slayerFoodHeal(pack) - left * DAGANNOTH_HEAL_PER_KILL < DAGANNOTH_END_HP;
/** Ticks in which a missile from the cavern still lands after the teleport. */
const DAGANNOTH_MISSILE_TICKS = 4;
/** True on the way from the cavern to the bank, until the Hitpoints fall again. The HP floor counts a hit for 300 ticks: two
 *  hits of one tick (21 HP) in the cavern put its line at 42 HP, and at Seers' Village, with 40 HP, no food and no monster near,
 *  it teleported away and ended the row (extra:slayer-row-before-runecraft seed 8). */
export function dagannothExitWatch(): (p: (NonNullable<Pos> & { hp?: number }) | null | undefined, tick: number) => boolean {
    let inside = false, out: { hp: number; at: number } | undefined;
    return (p, tick) => {
        if (!p) return false;
        if (inLighthouseCavern(p) || inLighthouseBasement(p)) { inside = true; out = undefined; return false; }
        if (!inside) return false;
        const hp = p.hp ?? 0;
        if (out && hp < out.hp && tick - out.at > DAGANNOTH_MISSILE_TICKS) inside = false;
        out = { hp, at: out?.at ?? tick };
        return inside;
    };
}
export const inLighthouseCavern = (p: Pos) => inBox(p, 2496, 10007, 2559, 10047);
const inLighthouseBasement = (p: Pos) => inBox(p, 2500, 9990, 2530, 10025, 1);
export const inTaverleyDungeon = (p: Pos) => inBox(p, 2816, 9664, 2960, 9860);
export const behindTaverleyDustyGate = (p: Pos) =>
    inTaverleyDungeon(p) && (
        (p!.worldX >= 2892 && p!.worldX < TAVERLEY_ROUTE.DUSTY_GATE.x && p!.worldZ >= 9750 && p!.worldZ <= 9818)
        || (p!.worldX >= 2875 && p!.worldX < 2895 && p!.worldZ >= 9760 && p!.worldZ <= 9791)
        || (p!.worldX < 2880 && p!.worldZ >= 9760 && p!.worldZ <= 9860)
    );
// Outside the two gates of Dad's arena (quest_troll.rs2:74-106): 3782 at 2897,3618 and 3785 at 2916,3629.
export const TROLL_ARENA_WEST = { x: 2895, z: 3618, level: 0 }, TROLL_ARENA_NORTH = { x: 2916, z: 3631, level: 0 };
// A bank stop can unlock a Trollheim cast during the approach. Its landing (magic_spells.dbrow) and the
// northern exit are already on the camp side. Inside Dad's arena only the north gate remains.
export function trollApproach(p: Pos): 'west' | 'north' | 'camp' {
    if (inBox(p, 2887, 3676, 2893, 3682) || inBox(p, 2915, 3630, 2918, 3632)) return 'camp';
    return inBox(p, 2898, 3617, 2917, 3629) ? 'north' : 'west';
}
const isEdgeDest = (dest: Point) => EDGE_POINTS.some(e => e.x === dest.x && e.z === dest.z && e.level === dest.level);
type Walk = (p: Point, tolerance: number, opts?: { noSpells?: boolean }) => Promise<void>;

async function walkLocal(s: Session, dest: Point, radius: number, stop: () => boolean, maxTicks = 220) {
    if (near(s, dest, radius)) return;
    const ac = new AbortController();
    const off = s.onTick(() => { if (stop()) ac.abort(); });
    try {
        const walker = await sessionWalker(s);
        const r = await walkPath(walker, [{ x: dest.x, z: dest.z, tol: radius }], { signal: ac.signal, maxTicks });
        if (stop()) throw Error('Slayer travel stopped');
        if (!r.ok && !near(s, dest, radius)) throw Error('Slayer local walk failed at ' + dest.x + ',' + dest.z + ': ' + (r.detail ?? ''));
    } finally { off(); }
}

/** From the west gate of Dad's arena, or from inside it, out of its north gate. The SDK walk opens the two gates only on the way back
 *  (actions-helpers.ts isPassage). walkPath opens them. */
export async function crossTrollArena(s: Session, stop: () => boolean): Promise<void> {
    if (!stop() && trollApproach(s.sdk.getState()?.player) !== 'camp') await walkLocal(s, TROLL_ARENA_NORTH, 1, stop, 60);
}

/** A travel that starts in the lighthouse cavern and ends out of it. A hunt in the cavern holds its own prayer. */
export const lighthouseGuardDue = (p: Parameters<typeof inLighthouseCavern>[0], dest: Point): boolean =>
    inLighthouseCavern(p) && !inLighthouseCavern({ worldX: dest.x, worldZ: dest.z, level: dest.level });

const inTrollGround = (p: Pos) => inBox(p, 2820, 3600, 2925, 3725);
/** A travel out of the troll camp. The Thrower Trolls beside the way only shoot, and the planner refuses the walk to an account
 *  with 64 Hitpoints and no food unless Protect from Missiles is on. Case extra:slayer-trolls-hungry-exit. */
export const trollGuardDue = (p: Pos, dest: Point): boolean => inTrollGround(p) && !inTrollGround({ worldX: dest.x, worldZ: dest.z, level: dest.level });

async function travel(s: Session, dest: Point, radius: number, stop: () => boolean, opts?: { noSpells?: boolean }) {
    if (stop()) throw Error('Slayer travel stopped');
    const pastWest = () => dest === TROLL_ARENA_WEST && trollApproach(s.sdk.getState()?.player) !== 'west';
    if (near(s, dest, radius) || pastWest()) return;
    const ac = new AbortController();
    // The end of a hunt drops its prayer, and the small dagannoths shoot: a teleport out took 15 unprotected hits, from 38 to
    // 19 HP, and the run stopped (extra:slayer-row-spare-alch seed 7). The prayer holds until the account is out.
    const trolls = trollGuardDue(s.sdk.getState()?.player, dest);
    let guard = trolls || lighthouseGuardDue(s.sdk.getState()?.player, dest) ? protectSessionPrayer(s.sdk, PROTECT.missiles, 'steady') : null;
    const off = s.onTick(() => {
        if (stop() || pastWest()) ac.abort();
        if (guard && !(trolls ? inTrollGround : inLighthouseCavern)(s.sdk.getState()?.player)) { guard.release(); guard = null; }
    });
    try {
        const world = await getWorld();
        // The planner prices the walk by the prayers that are on.
        if (trolls) await waitUntil(s, st => st.prayers?.activePrayers?.[PROTECT.missiles] === true, { timeoutTicks: 4 });
        const p = s.sdk.getState()?.player;
        if (!p) throw Error('Slayer travel needs player location');
        // Fast local pathing inside enclosed dungeons avoids multi-hop planner detours.
        if (inFremCave(p) && inBox({ worldX: dest.x, worldZ: dest.z, level: dest.level }, 2680, 9980, 2820, 10050)) {
            await walkLocal(s, dest, radius, stop, 220);
            return;
        }
        if (inWaterfallDungeon(p) && inBox({ worldX: dest.x, worldZ: dest.z, level: dest.level }, 2555, 9855, 2610, 9920)) {
            await walkLocal(s, dest, radius, stop, 120);
            return;
        }
        if (inAsgarnianIce(p) && inAsgarnianIce({ worldX: dest.x, worldZ: dest.z, level: dest.level })) {
            await walkLocal(s, dest, radius, stop, 220);
            return;
        }
        if (inKaramjaVolcano(p) && inKaramjaVolcano({ worldX: dest.x, worldZ: dest.z, level: dest.level })) {
            await walkLocal(s, dest, radius, stop, 180);
            return;
        }
        if (inSlayerTowerUpper(p) && inSlayerTowerUpper({ worldX: dest.x, worldZ: dest.z, level: dest.level })) {
            await walkLocal(s, dest, radius, stop, 120);
            return;
        }
        if (inLegendsBasement(p) && inLegendsBasement({ worldX: dest.x, worldZ: dest.z, level: dest.level })) {
            await walkLocal(s, dest, radius, stop, 120);
            return;
        }
        const destPos = { worldX: dest.x, worldZ: dest.z, level: dest.level };
        if (inLighthouseCavern(p) && inLighthouseCavern(destPos)) {
            await walkLocal(s, dest, radius, stop, 120);
            return;
        }
        if (inTaverleyDungeon(p) && inTaverleyDungeon(destPos) && behindTaverleyDustyGate(p) === behindTaverleyDustyGate(destPos)) {
            await walkLocal(s, dest, radius, stop, 220);
            return;
        }
        if (inZanarisRealm(p) && inZanarisRealm(destPos)) {
            // A gem can resume a task at Jukat's shop. Buying its kit skips the master dialogue that normally opens the door.
            const toll = PROFILES.jukat_dagger!.realm!.toll!;
            if (p.worldX >= toll.x && dest.x < toll.x && !(await leaveMarket(s, stop))) {
                throw Error('Slayer Zanaris market exit failed');
            }
            await walkLocal(s, dest, radius, stop, 120);
            return;
        }
        const east = onMorytaniaSurface({ worldX: dest.x, worldZ: dest.z, level: dest.level });
        if (east && !onMorytaniaSurface(p)) {
            // Use the scripted barrier before the walker approaches the tower's double doors.
            await reachStart(s, world, dest.z >= 3536 ? { x: 3428, z: 3534, level: 0 } : dest);
        } else if (!east && inMorytania(p) && !canTeleportOutOfMorytania(s.sdk.getInventory(), s.sdk.getSkill('Magic')?.level ?? 1)) {
            const exit = await leaveMorytania(s);
            if (!exit.ok) throw Error(exit.detail ?? 'Slayer Paterdomus exit failed');
        }
        if (stop()) throw Error('Slayer travel stopped');
        if (near(s, dest, radius)) return;
        const edgeDest = isEdgeDest(dest);
        const edgeExit = dest.x === EDGE_EXIT.x && dest.z === EDGE_EXIT.z && dest.level === EDGE_EXIT.level;
        if (edgeDest || (edgeExit && inEdgeDungeon(s.sdk.getState()?.player))) {
            const cur = s.sdk.getState()?.player;
            // From distant surface camps (Ardougne/Waterfall/Karamja/Fremennik), use goTo (Spirit Tree/teleports) to reach the trapdoor yard first.
            if (edgeDest && !inEdgeDungeon(cur) && !near(s, EDGE_APPROACH, 1)) {
                const approach = await goTo(s, world, EDGE_APPROACH, accountOf(s), { legTimeoutTicks: 160, signal: ac.signal, ...(opts?.noSpells ? { noSpells: true } : {}) });
                if (stop()) throw Error('Slayer travel stopped');
                if (!approach.ok && !near(s, EDGE_APPROACH, 3)) throw Error('Slayer Edgeville approach failed: ' + approach.reason + ' ' + (approach.detail ?? ''));
            }
            // Talking to Vannaka (3147,9914) can step east of survivability.ts inKnownEdgeDungeon (x<=3145). Step west before exiting.
            if (edgeExit && (s.sdk.getState()?.player?.worldX ?? 0) > 3145) {
                await walkLocal(s, { x: 3143, z: 9914, level: 0 }, 1, stop, 20);
            }
            // The Edgeville floor trapdoor requires the native combat crossing, including its reverse ladder.
            const { createEdgevilleTravel } = await import('./survivability');
            const walker = await sessionWalker(s);
            const edge = createEdgevilleTravel(s);
            try {
                const ground = async (x: number, z: number, tol: number) => {
                    if (near(s, { x, z, level: 0 }, tol)) return true;
                    return (await walkPath(walker, [{ x, z, tol }], { signal: ac.signal, maxTicks: 180 })).ok;
                };
                if (!await edge.walk(s, 'giant', dest, ground, stop, radius)) throw Error('Slayer Edgeville crossing failed');
                return;
            } finally { edge.close(); }
        }
        // The 8 charges are for the way to Turael. The planner also rubbed on the way to the crawlers, 24 ticks slower than on foot.
        const noJewelry = holdsGamesNecklace([...s.sdk.getInventory(), ...(s.bankView?.() ?? [])]) && dest.x !== MASTERS.turael.pos.x;
        const go = (plain: boolean) => goTo(s, world, dest, accountOf(s), { legTimeoutTicks: 160, signal: ac.signal, ...(plain ? { noJewelry: true } : {}), ...(opts?.noSpells ? { noSpells: true } : {}) });
        let step = await go(noJewelry);
        // The hits of a monster can close the menu of the necklace at each rub. Practice seed 11 ended so with 1,071 XP left.
        if (!step.ok && !noJewelry && !stop() && !near(s, dest, radius) && /necklace/i.test(step.detail ?? '')) {
            console.log('SLAYER_NECKLACE_FAILED ' + JSON.stringify({ why: step.reason, detail: step.detail }));
            step = await go(true);
        }
        if (stop()) throw Error('Slayer travel stopped');
        if (!step.ok && !near(s, dest, radius) && !pastWest()) throw Error('Slayer travel failed at ' + dest.x + ',' + dest.z + ': ' + step.reason + ' ' + (step.detail ?? ''));
    } finally { off(); guard?.release(); }
}

async function passage(s: Session, walk: Walk, here: Point, there: Point, id: number) {
    await walk(here, 2);
    const find = (key: number) => s.sdk.getState()?.nearbyLocs.find(l => l.id === key && Math.abs(l.x - here.x) <= 2 && Math.abs(l.z - here.z) <= 2);
    if (id === 3828 && !find(id)) {
        const bare = find(3827), rope = s.sdk.getInventory().find(i => i.id === ROPE);
        if (!bare || !rope) throw Error('Kalphite entrance needs rope');
        if (!(await s.sdk.sendUseItemOnLoc(rope.slot, bare.x, bare.z, bare.id)).success ||
            !await waitUntil(s, () => !!find(id), { timeoutTicks: 10 })) throw Error('Kalphite rope not attached');
    }
    const loc = find(id);
    if (!loc || !(await s.sdk.sendInteractLoc(loc.x, loc.z, id, 1)).success ||
        !await waitUntil(s, () => !!near(s, there, 3), { timeoutTicks: 10 })) throw Error('Slayer passage failed ' + id);
}

async function openWaterfallDoubleDoor(s: Session, stop: () => boolean) {
    const closed = () => s.sdk.getState()?.nearbyLocs.find(l => (l.id === 1516 || l.id === 1519) && l.z === 9881 && Math.abs(l.x - 2564.5) <= 1);
    for (let tries = 0; tries < 3 && closed() && !stop(); tries++) {
        const door = closed()!;
        const openOp = door.optionsWithIndex?.find(o => /^open$/i.test(o.text))?.opIndex ?? 1;
        await s.sdk.sendInteractLoc(door.x, door.z, door.id, openOp);
        if (await waitUntil(s, () => stop() || !closed(), { timeoutTicks: 10 })) return;
    }
}

/** Ends beside the raft. goTo calls a stop two tiles short an arrival: for an account from the east that is 2513,3494, in front of the
 *  double gate that hides the raft. The local walk opens that gate and throws when it ends short. Cases extra:slayer-raft-gate-east
 *  and extra:slayer-raft-gate-west. */
export async function walkToRaft(walk: Walk, finish: Walk): Promise<void> {
    await walk(WF_RAFT_STAND, 1);
    await finish(WF_RAFT_STAND, 1);
}

async function enterWaterfall(s: Session, walk: Walk, stop: () => boolean) {
    const p = () => s.sdk.getState()?.player;
    const useRopeOn = async (loc: { id: number; x: number; z: number }, arrived: () => boolean, label: string, started?: () => boolean) => {
        for (let tries = 0; tries < 3 && !arrived() && !stop(); tries++) {
            const rope = s.sdk.getInventory().find(i => i.id === ROPE);
            if (!rope) throw Error('Waterfall entry needs rope');
            const res = await s.sdk.sendUseItemOnLoc(rope.slot, loc.x, loc.z, loc.id);
            if (res.success || started?.()) {
                if (await waitUntil(s, () => stop() || arrived(), { timeoutTicks: 22 })) return;
            }
            await waitTicks(s, 1);
        }
        if (!arrived()) throw Error('Waterfall ' + label + ' failed');
    };
    const clickLoc = async (loc: { id: number; x: number; z: number }, arrived: () => boolean, label: string) => {
        for (let tries = 0; tries < 3 && !arrived() && !stop(); tries++) {
            if ((await s.sdk.sendInteractLoc(loc.x, loc.z, loc.id, 1)).success) {
                if (await waitUntil(s, () => stop() || arrived(), { timeoutTicks: 22 })) return;
            }
            await waitTicks(s, 1);
        }
        if (!arrived()) throw Error('Waterfall ' + label + ' failed');
    };
    if (!inWaterfallDungeon(p())) {
        if (!onWaterfallLedge(p()) && !onWaterfallIsland(p())) {
            await walkToRaft(walk, (to, radius) => walkLocal(s, to, radius, stop, 30));
            await clickLoc(WF_RAFT, () => onWaterfallIsland(p()), 'raft');
            // quest_waterfall.rs2 runs two p_delay(2) calls after p_teleport(2512,3481).
            if (p()?.delayed === true) await waitUntil(s, st => stop() || !st.player?.delayed, { timeoutTicks: 7 });
            else await waitTicks(s, 5);
        }
        if (onWaterfallIsland(p()) && (p()?.worldZ ?? 0) >= 3473) {
            // The rope reaches 10 tiles. The raft lands 13 tiles from the rock, where the server sends no answer.
            await walkLocal(s, { x: 2512, z: 3477, level: 0 }, 0, stop, 20);
            await useRopeOn(WF_ROCK, () => !!near(s, { x: 2513, z: 3468, level: 0 }, 0), 'rock', () => (p()?.worldZ ?? 3477) < 3477);
        }
        if (onWaterfallIsland(p())) {
            await useRopeOn(WF_TREE, () => onWaterfallLedge(p()), 'tree', () => (p()?.worldZ ?? 3468) < 3468);
        }
        if (onWaterfallLedge(p())) {
            await clickLoc(WF_LEDGE_DOOR, () => inWaterfallDungeon(p()), 'ledge door');
        }
    }
    if (!inWaterfallDungeon(p())) throw Error('Waterfall dungeon entry failed');
    if ((p()?.worldZ ?? 0) < 9882) {
        await walkLocal(s, { x: 2564, z: 9880, level: 0 }, 1, stop, 60);
        await openWaterfallDoubleDoor(s, stop);
    }
}

async function leaveWaterfall(s: Session, stop: () => boolean) {
    const p = () => s.sdk.getState()?.player;
    if (inWaterfallDungeon(p())) {
        if ((p()?.worldZ ?? 0) >= 9882) {
            await walkLocal(s, { x: 2564, z: 9882, level: 0 }, 1, stop, 60);
            await openWaterfallDoubleDoor(s, stop);
        }
        await walkLocal(s, { x: 2575, z: 9863, level: 0 }, 1, stop, 80);
        for (let tries = 0; tries < 3 && !onWaterfallLedge(p()) && !stop(); tries++) {
            await s.sdk.sendInteractLoc(WF_EXIT_DOOR.x, WF_EXIT_DOOR.z, WF_EXIT_DOOR.id, 1);
            if (await waitUntil(s, () => stop() || onWaterfallLedge(p()), { timeoutTicks: 15 })) break;
        }
        if (!onWaterfallLedge(p())) throw Error('Waterfall exit door failed');
    }
    if (onWaterfallLedge(p())) {
        for (let tries = 0; tries < 3 && !near(s, WF_RIVER_BANK, 4) && !stop(); tries++) {
            await s.sdk.sendInteractLoc(WF_BARREL.x, WF_BARREL.z, WF_BARREL.id, 1);
            if (await waitUntil(s, () => stop() || !!near(s, WF_RIVER_BANK, 4), { timeoutTicks: 15 })) break;
        }
        if (!near(s, WF_RIVER_BANK, 4)) throw Error('Waterfall barrel exit failed');
    } else if (onWaterfallIsland(p())) {
        const loc = (p()?.worldZ ?? 0) >= 3473 ? WF_ROCK : WF_TREE;
        await s.sdk.sendInteractLoc(loc.x, loc.z, loc.id, 1);
        if (!await waitUntil(s, () => stop() || !!near(s, WF_RIVER_BANK, 4), { timeoutTicks: 20 })) throw Error('Waterfall island exit failed');
    }
}

// One-time retrieval of Glarial's amulet (295) using Glarial's pebble (294) after Waterfall Quest.
// Banks all worn & pack gear first so waterfall_can_enter_glarials_tomb() passes with zero ground drops.
async function fetchGlarialAmulet(s: Session, walk: Walk, stop: () => boolean) {
    await leaveCamp(s, walk, stop);
    // Use Seers' Village Bank so Camelot teleports cover the cross-map leg before banking runes.
    if (!s.sdk.getState()?.bank.isOpen) await walk(SEERS_BANK, 4);
    if (!(await ensureBankOpen(s, { requireObservation: true, stop })).ok || stop()) throw Error('Glarial amulet bank unavailable');
    try {
        // Coins, gem, rope and food are all permitted by quest_waterfall.rs2 waterfall_can_enter_glarials_tomb().
        await depositPack(s, i => [995, GEM, ROPE].includes(i.id));
        const worn = [...s.sdk.getEquipment()];
        if (worn.length) {
            await s.bot.closeBank();
            for (const item of worn) {
                if (stop() || !(await s.bot.unequipItem(item)).success) throw Error('Glarial tomb unequip failed ' + item.name);
            }
            if (!(await ensureBankOpen(s, { requireObservation: true, stop })).ok || stop()) throw Error('Glarial amulet bank reopen failed');
            await depositPack(s, i => [995, GEM, ROPE].includes(i.id));
        }
        const items = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank.items ?? [];
        if (countById(items, GLARIAL_AMULET) > 0) {
            await withdrawFastOrBot(s, [{ id: GLARIAL_AMULET, amount: 1 }]);
            return;
        }
        if (countById(items, GLARIAL_PEBBLE) < 1) throw Error('Glarial pebble missing from bank');
        const foodId = [385, 373, 379, 365, 361, 329, ...PLAIN_FOOD].find(id => countById(items, id) > 0);
        const reqs = [{ id: GLARIAL_PEBBLE, amount: 1 }, ...(foodId ? [{ id: foodId, amount: Math.min(2, countById(items, foodId)) }] : [])];
        if (!(await withdrawFastOrBot(s, reqs)).ok || countById(s.sdk.getInventory(), GLARIAL_PEBBLE) < 1) {
            throw Error('Glarial pebble withdrawal failed');
        }
    } finally { if (s.sdk.getState()?.bank.isOpen) await s.bot.closeBank(); }
    if (countById(s.sdk.getInventory(), GLARIAL_AMULET) > 0) return;
    await walk(WF_TOMB_STAND, 1);
    const pebble = s.sdk.getInventory().find(i => i.id === GLARIAL_PEBBLE);
    if (!pebble) throw Error('Glarial pebble missing at tombstone');
    const prayer = protectSessionPrayer(s.sdk, PROTECT.melee);
    try {
        for (let tries = 0; tries < 3 && !inGlarialTomb(s.sdk.getState()?.player) && !stop(); tries++) {
            if ((await s.sdk.sendUseItemOnLoc(pebble.slot, WF_TOMBSTONE.x, WF_TOMBSTONE.z, WF_TOMBSTONE.id)).success) {
                if (await waitUntil(s, () => stop() || inGlarialTomb(s.sdk.getState()?.player), { timeoutTicks: 22 })) break;
            }
            await waitTicks(s, 1);
        }
        if (!inGlarialTomb(s.sdk.getState()?.player)) throw Error('Glarial tomb entry failed');
        await walkLocal(s, { x: WF_CHEST.x, z: WF_CHEST.z + 1, level: 0 }, 1, stop, 60);
        for (let tries = 0; tries < 4 && countById(s.sdk.getInventory(), GLARIAL_AMULET) < 1 && !stop(); tries++) {
            const shut = s.sdk.getState()?.nearbyLocs.find(l => l.id === WF_CHEST.closed && l.x === WF_CHEST.x && l.z === WF_CHEST.z);
            if (shut) {
                const op = shut.optionsWithIndex?.find(o => /open/i.test(o.text))?.opIndex ?? 1;
                await s.sdk.sendInteractLoc(shut.x, shut.z, shut.id, op);
                await waitUntil(s, () => stop() || !!s.sdk.getState()?.nearbyLocs.some(l => l.id === WF_CHEST.open && l.x === WF_CHEST.x && l.z === WF_CHEST.z), { timeoutTicks: 15 });
            }
            const open = s.sdk.getState()?.nearbyLocs.find(l => l.id === WF_CHEST.open && l.x === WF_CHEST.x && l.z === WF_CHEST.z);
            if (open) {
                const op = open.optionsWithIndex?.find(o => /search/i.test(o.text))?.opIndex ?? 1;
                await s.sdk.sendInteractLoc(open.x, open.z, open.id, op);
                if (await waitUntil(s, () => stop() || countById(s.sdk.getInventory(), GLARIAL_AMULET) > 0, { timeoutTicks: 10 })) break;
            }
            await waitTicks(s, 1);
        }
        if (countById(s.sdk.getInventory(), GLARIAL_AMULET) < 1) throw Error('Glarial amulet not found in chest');
        await walkLocal(s, { x: 2555, z: 9844, level: 0 }, 1, stop, 60);
        for (let tries = 0; tries < 3 && (s.sdk.getState()?.player?.worldZ ?? 9999) >= 4000 && !stop(); tries++) {
            const ladder = s.sdk.getState()?.nearbyLocs.find(l => /ladder/i.test(l.name) && Math.abs(l.x - 2556) <= 3 && Math.abs(l.z - 9844) <= 3);
            if (ladder) {
                const op = ladder.optionsWithIndex?.find(o => /climb-up/i.test(o.text))?.opIndex ?? 1;
                await s.sdk.sendInteractLoc(ladder.x, ladder.z, ladder.id, op);
                if (await waitUntil(s, () => stop() || (s.sdk.getState()?.player?.worldZ ?? 9999) < 4000, { timeoutTicks: 15 })) break;
            }
            await waitTicks(s, 1);
        }
        if ((s.sdk.getState()?.player?.worldZ ?? 9999) >= 4000) throw Error('Glarial tomb ladder exit failed');
    } finally { prayer.release(); }
}

async function clickLocUntil(
    s: Session,
    loc: { id: number; x: number; z: number },
    arrived: () => boolean,
    stop: () => boolean,
    label: string,
    op = 1,
    timeoutTicks = 15,
) {
    for (let tries = 0; tries < 3 && !arrived() && !stop(); tries++) {
        if ((await s.sdk.sendInteractLoc(loc.x, loc.z, loc.id, op)).success) {
            if (await waitUntil(s, () => stop() || arrived(), { timeoutTicks })) return;
        }
        await waitTicks(s, 1);
    }
    if (!arrived()) throw Error('Slayer ' + label + ' failed');
}

async function enterSlayerTowerUpper(s: Session, walk: Walk, stop: () => boolean) {
    const p = () => s.sdk.getState()?.player;
    if (inSlayerTowerUpper(p())) return;
    await leaveCamp(s, walk, stop);
    await walk(SLAYER_TOWER_L0_STAIRS, 2);
    await clickLocUntil(s, SLAYER_TOWER_UP, () => inSlayerTowerUpper(p()), stop, 'Slayer Tower stairs up');
}

async function leaveSlayerTowerUpper(s: Session, stop: () => boolean) {
    const p = () => s.sdk.getState()?.player;
    if (!inSlayerTowerUpper(p())) return;
    await walkLocal(s, SLAYER_TOWER_L1_STAIRS, 2, stop, 120);
    await clickLocUntil(s, SLAYER_TOWER_DOWN, () => !inSlayerTowerUpper(p()), stop, 'Slayer Tower stairs down');
}

async function enterLegendsBasement(s: Session, walk: Walk, stop: () => boolean) {
    const p = () => s.sdk.getState()?.player;
    if (inLegendsBasement(p())) return;
    if (!inLegendsHall(p())) {
        if (!inLegendsYard(p())) {
            await leaveCamp(s, walk, stop);
            // Walk directly inside the yard so walkPath crosses Legends' Guild gate (2391/2392, open_and_close_double_door3
            // p_delay(1)) once without exiting early on the gate tile (2729,3349) right before clickLocUntil.
            await walk({ x: 2728, z: 3351, level: 0 }, 1);
            if (!inLegendsYard(p())) {
                await walk(LEGENDS_OUTSIDE, 0);
                await clickLocUntil(s, LEGENDS_GATE, () => inLegendsYard(p()), stop, 'Legends gate enter');
            }
        }
        await walkLocal(s, { x: 2728, z: 3372, level: 0 }, 1, stop, 40);
        await clickLocUntil(s, LEGENDS_DOOR, () => inLegendsHall(p()), stop, 'Legends door enter');
    }
    await walkLocal(s, { x: 2723, z: 3374, level: 0 }, 1, stop, 30);
    await clickLocUntil(s, LEGENDS_STAIRS_DOWN, () => inLegendsBasement(p()), stop, 'Legends cellar down');
}

async function leaveLegendsBasement(s: Session, stop: () => boolean) {
    const p = () => s.sdk.getState()?.player;
    if (inLegendsBasement(p())) {
        await walkLocal(s, { x: 2727, z: 9774, level: 0 }, 2, stop, 80);
        await clickLocUntil(s, LEGENDS_STAIRS_UP, () => inLegendsHall(p()), stop, 'Legends cellar up');
    }
    if (inLegendsHall(p())) {
        await walkLocal(s, { x: 2728, z: 3374, level: 0 }, 1, stop, 30);
        await clickLocUntil(s, LEGENDS_DOOR, () => inLegendsYard(p()), stop, 'Legends door exit');
    }
    if (inLegendsYard(p())) {
        await walkLocal(s, { x: 2728, z: 3350, level: 0 }, 1, stop, 40);
        // legends_gate.rs2 ~open_and_close_double_door3 steps 1 tile south onto (2728,3349) (!inLegendsYard).
        await clickLocUntil(s, LEGENDS_GATE, () => !inLegendsYard(p()), stop, 'Legends gate exit');
    }
}

async function enterLighthouseCavern(s: Session, walk: Walk, stop: () => boolean) {
    const p = () => s.sdk.getState()?.player;
    if (inLighthouseCavern(p())) return;
    if (!inLighthouseBasement(p())) {
        await leaveCamp(s, walk, stop, false, true);
        if (stop()) throw Error('Slayer travel stopped');
        await crossBasaltRocks(s, await getWorld(), LIGHTHOUSE_STEP);
        await walkLocal(s, LIGHTHOUSE_STEP, 0, stop, 40);
        await clickLocUntil(s, LIGHTHOUSE_DOOR, () => (p()?.worldZ ?? 0) >= 3636, stop, 'lighthouse door');
        await clickLocUntil(s, LIGHTHOUSE_LADDER, () => inLighthouseBasement(p()), stop, 'lighthouse ladder');
    }
    if ((p()?.worldZ ?? 0) < 10003) {
        await walkLocal(s, { x: 2516, z: 10002, level: 1 }, 0, stop, 40);
        await clickLocUntil(s, LIGHTHOUSE_WALL, () => (p()?.worldZ ?? 0) >= 10003, stop, 'lighthouse strange wall');
    }
    await clickLocUntil(s, LIGHTHOUSE_LADDER_DOWN, () => inLighthouseCavern(p()), stop, 'lighthouse cavern ladder');
}

async function leaveLighthouseCavern(s: Session, stop: () => boolean) {
    const p = () => s.sdk.getState()?.player;
    if (inLighthouseCavern(p())) {
        // The small dagannoths shoot, so every way out keeps the missile prayer up to the ladder.
        const guard = protectSessionPrayer(s.sdk, PROTECT.missiles, 'steady');
        try {
            await walkLocal(s, { x: 2515, z: 10009, level: 0 }, 1, stop, 120);
            await clickLocUntil(s, LIGHTHOUSE_LADDER_UP, () => inLighthouseBasement(p()), stop, 'lighthouse cavern ladder up');
        } finally { guard.release(); }
    }
    const out = await leaveLighthouse(s);
    if (!out.ok) throw Error(out.detail ?? 'Slayer lighthouse exit failed');
}

type PoisonState = { seenTick: number; poisoned: boolean; immuneUntil: number; splat?: number };

export function sawPoisonMessage(
    messages: readonly { tick?: number; text?: string }[] | undefined,
    afterTick: number,
): number {
    let newest = -1;
    for (const m of messages ?? []) {
        const t = m.tick ?? -1;
        if (t > afterTick && /^You have been poisoned!/i.test(String(m.text ?? ''))) {
            if (t > newest) newest = t;
        }
    }
    return newest;
}

export function taverleyAntipoisonBudget(name: SlayerTaskName, canTele = false, inside = false): number {
    // A resumed task in the chambers has the corridor behind it, and a teleport leaves without it.
    if (inside && canTele) return 0;
    // Taverley Hellhounds corridor (m44_153: 8 Poison spiders id=134) poisons through Protect from Melee;
    // keep 1 dose for entry when teleport exit is available, or 2 doses when walking back out on foot.
    return name === 'hellhounds' ? (canTele ? 111 : 222) : 0;
}

/** Down the Taverley ladder. The ghosts stand west of the dusty gate, so their camp needs nothing else. */
async function enterTaverleyLadder(s: Session, walk: Walk, stop: () => boolean) {
    const p = () => s.sdk.getState()?.player;
    if (inTaverleyDungeon(p())) return;
    await leaveCamp(s, walk, stop, false, true);
    await walk({ x: TAVERLEY_ROUTE.LADDER_DOWN.x, z: TAVERLEY_ROUTE.LADDER_DOWN.z, level: 0 }, 2);
    await clickLocUntil(s, TAVERLEY_ROUTE.LADDER_DOWN, () => inTaverleyDungeon(p()), stop, 'Taverley ladder down');
}

// The corridor to the hellhounds passes black demons (level 172). Only Protect from Melee makes that safe, so with no Prayer
// point a walk plan goes round through the Dusty gate, 293 tiles in place of 26, and the leg runs out of its ticks.
// Points measured with the pulse guard (extra:slayer-hellhounds-prayer-on-foot): 20 from the ladder to the hounds, 8 of them
// after the gate, 16 from the hounds back to the gate, and about 2.5 for a hound.
export const HOUND_PRAYER = { way: 22, corridor: 12, fight: 20, exit: 24 } as const;
/** Prayer points that a hellhound trip starts with, at the ladder or behind the Dusty gate. With no teleport it also needs the way out. */
export const houndTripPrayer = (behindGate: boolean, teleportOut: boolean): number =>
    (behindGate ? HOUND_PRAYER.corridor : HOUND_PRAYER.way + HOUND_PRAYER.fight) + (teleportOut ? 0 : HOUND_PRAYER.exit);

/** Refills before the black demons when the points do not cover the way. True when it left for an altar. */
export async function refillForHounds(s: Session, dest: Point, walk: Walk, stop: () => boolean, refill = rechargeSlayerPrayer): Promise<boolean> {
    const p = s.sdk.getState()?.player, points = () => s.sdk.getState()?.prayers?.prayerPoints ?? 0;
    if (dest.z < 9780 || dest.x >= 2880 || (behindTaverleyDustyGate(p) && (p?.worldX ?? 0) < 2880)) return false;
    const need = Math.min(houndTripPrayer(behindTaverleyDustyGate(p), canTeleportOutOfMorytania(s.sdk.getInventory(), s.sdk.getSkill('Magic')?.level ?? 1)),
        (s.sdk.getSkill('Prayer')?.baseLevel ?? 43) - 2);
    if (points() >= need) return false;
    await refill(s, walk, stop, 'Slayer hellhound way');
    if (!stop() && points() < need) throw Error('Slayer hellhound Prayer reserve unavailable');
    return true;
}

async function enterTaverleyCamp(s: Session, dest: Point, walk: Walk, stop: () => boolean, poison?: PoisonState): Promise<void> {
    const p = () => s.sdk.getState()?.player;
    await refillForHounds(s, dest, walk, stop);
    await enterTaverleyLadder(s, walk, stop);
    if (!behindTaverleyDustyGate(p())) {
        if ((p()?.worldX ?? 0) < TAVERLEY_ROUTE.DUSTY_GATE.x) {
            for (const wp of TAVERLEY_ROUTE.GATE_CORRIDOR) {
                await walkLocal(s, { ...wp, level: 0 }, 4, stop, 160);
            }
        }
        await walkLocal(s, { x: TAVERLEY_ROUTE.DUSTY_GATE.x, z: TAVERLEY_ROUTE.DUSTY_GATE.z, level: 0 }, 1, stop, 360);
        const key = s.sdk.getInventory().find(i => i.id === DUSTY_KEY);
        if (!key) throw Error('Taverley gate needs Dusty key');
        for (let tries = 0; tries < 3 && !behindTaverleyDustyGate(p()) && !stop(); tries++) {
            const gate = await locWhenShown(s, () => s.sdk.getState()?.nearbyLocs.find(l => l.id === TAVERLEY_ROUTE.DUSTY_GATE.id));
            if (gate && (await s.sdk.sendUseItemOnLoc(key.slot, gate.x, gate.z, gate.id)).success) {
                if (await waitUntil(s, () => stop() || behindTaverleyDustyGate(p()), { timeoutTicks: 15 })) break;
            }
            await waitTicks(s, 1);
        }
        if (!behindTaverleyDustyGate(p())) throw Error('Taverley Dusty gate entry failed');
        // open_and_close_door2 puts a temporary gate on the landing for three ticks. A door click here crosses
        // straight back. Walk west into the same passage as blueDungeonEntry before planning the next leg.
        await waitUntil(s, () => stop() || !!s.sdk.getState()?.nearbyLocs.some(l =>
            l.id === TAVERLEY_ROUTE.DUSTY_GATE.id && l.x === TAVERLEY_ROUTE.DUSTY_GATE.x && l.z === TAVERLEY_ROUTE.DUSTY_GATE.z
        ), { timeoutTicks: 3 });
        if (stop()) return;
        await walkLocal(s, { x: 2904, z: 9803, level: 0 }, 3, stop, 30);
        if (!behindTaverleyDustyGate(p())) throw Error('Taverley Dusty gate crossing reversed');
    }
    if (dest.z < 9780) {
        if (inBlackDemonRoom(p())) return; // The room is a short walk from the baby dragons, with no spider on the way.
        if ((p()?.worldX ?? 9999) < 2880) {
            for (const wp of [...TAVERLEY_ROUTE.BLACK_CORRIDOR.slice(0, 5)].reverse()) {
                await walkLocal(s, { ...wp, level: 0 }, 4, stop, 120);
            }
        } else if ((p()?.worldZ ?? 9999) > 9780) {
            await walkLocal(s, { x: 2895, z: 9792, level: 0 }, 4, stop, 120);
        }
    } else if (dest.x < 2880 && ((p()?.worldX ?? 9999) >= 2880 || (p()?.worldZ ?? 0) < 9810)) {
        if (!stop() && await refillForHounds(s, dest, walk, stop)) return stop() ? undefined : enterTaverleyCamp(s, dest, walk, stop, poison);
        // Pre-drink Antipoison before crossing the m44_153 Poison spider corridor (poisons through PFM).
        if (!stop() && (!poison || s.tick() >= poison.immuneUntil) && cover(s.sdk.getInventory()) > 0) {
            const until = await antipoison(s);
            if (poison) { poison.immuneUntil = until; poison.poisoned = false; }
        }
        for (const wp of TAVERLEY_ROUTE.BLACK_CORRIDOR.slice(0, 5)) {
            await walkLocal(s, { ...wp, level: 0 }, 4, stop, 120);
        }
    }
}

async function leaveTaverleyDungeon(s: Session, stop: () => boolean, poison?: PoisonState) {
    const p = () => s.sdk.getState()?.player;
    if (behindTaverleyDustyGate(p())) {
        if (inBlackDemonRoom(p())) {
            for (const wp of [{ x: 2885, z: 9769 }, { x: 2893, z: 9777 }, { x: 2895, z: 9792 }]) await walkLocal(s, { ...wp, level: 0 }, 4, stop, 120);
        } else if ((p()?.worldX ?? 9999) < 2880) {
            if (!stop() && (!poison || s.tick() >= poison.immuneUntil) && cover(s.sdk.getInventory()) > 0) {
                const until = await antipoison(s);
                if (poison) { poison.immuneUntil = until; poison.poisoned = false; }
            }
            for (const wp of [...TAVERLEY_ROUTE.BLACK_CORRIDOR.slice(0, 5)].reverse()) {
                await walkLocal(s, { ...wp, level: 0 }, 4, stop, 120);
            }
        } else if ((p()?.worldZ ?? 9999) < 9785) {
            await walkLocal(s, { x: 2895, z: 9792, level: 0 }, 4, stop, 120);
        }
        await walkLocal(s, { x: TAVERLEY_ROUTE.DUSTY_GATE.x - 1, z: TAVERLEY_ROUTE.DUSTY_GATE.z, level: 0 }, 1, stop, 160);
        // jail_doors.rs2 oploc1 opens deepdungeondoor from the west ($entering = false) without needing the key op.
        await clickLocUntil(s, TAVERLEY_ROUTE.DUSTY_GATE, () => !behindTaverleyDustyGate(p()), stop, 'Taverley Dusty gate exit');
    }
    if (inTaverleyDungeon(p())) {
        for (const wp of [...TAVERLEY_ROUTE.GATE_CORRIDOR].reverse()) {
            await walkLocal(s, { ...wp, level: 0 }, 4, stop, 360);
        }
        await walkLocal(s, { x: TAVERLEY_ROUTE.LADDER_UP.x, z: TAVERLEY_ROUTE.LADDER_UP.z, level: 0 }, 2, stop, 120);
        await clickLocUntil(s, TAVERLEY_ROUTE.LADDER_UP, () => !inTaverleyDungeon(p()), stop, 'Taverley ladder up');
    }
}

async function talkThroughLoc(
    s: Session,
    loc: { id: number; x: number; z: number },
    say: RegExp,
    done: () => boolean,
    stop: () => boolean,
    limit = 60,
): Promise<boolean> {
    const started = s.tick();
    for (let sent = -10; !done() && !stop() && s.tick() - started < limit;) {
        const d = s.sdk.getDialog();
        if (d?.isOpen && !d.isWaiting) {
            const choice = d.options.find(o => say.test(o.text.trim()));
            if (choice) await s.sdk.clickDialogByText(choice.text);
            else await s.sdk.sendClickDialog(d.options[0]?.index ?? 0);
        } else if (!d?.isOpen && s.tick() - sent >= 10) {
            sent = s.tick();
            await s.direct({ type: 'interactLoc', x: loc.x, z: loc.z, locId: loc.id, optionIndex: 1, reason: 'SDK' });
        }
        await waitTicks(s, 1);
    }
    return done();
}

async function leaveZanaris(s: Session, stop: () => boolean) {
    const realm = PROFILES.jukat_dagger!.realm!;
    const p = () => s.sdk.getState()?.player;
    // The walker's own ladder (2454,4468) serves the side west of the toll door. Only the market side needs this exit.
    if (!p() || !inZanarisRealm(p()!) || p()!.worldX < realm.toll!.x) return;
    await walkLocal(s, { x: realm.ladder.x, z: realm.ladder.z - 2, level: 0 }, 2, stop, 120);
    await talkThroughLoc(s, realm.ladder, realm.ladder.say, () => !p() || !inZanarisRealm(p()!), stop, 100);
}

/** From the market to the west side. Only the way in costs a diamond: the door opens for a player on its own tile (doorman.rs2). */
async function leaveMarket(s: Session, stop: () => boolean): Promise<boolean> {
    const toll = PROFILES.jukat_dagger!.realm!.toll!;
    try {
        await walkLocal(s, { x: toll.x, z: toll.z, level: 0 }, 0, stop, 120);
    } catch (e) {
        if (stop()) throw e;
        return false; // The ladder out and the shed remain.
    }
    return await talkThroughLoc(s, toll, toll.say, () => (s.sdk.getState()?.player?.worldX ?? toll.x) < toll.x, stop, 40);
}

/** Through the swamp shed to the Zanaris side west of the toll door, with the Dramen staff worn only for the door. */
export async function enterZanaris(s: Session, walk: Walk, stop: () => boolean): Promise<boolean> {
    const realm = PROFILES.jukat_dagger!.realm!;
    const p = () => s.sdk.getState()?.player;
    const inside = () => !!p() && inZanarisRealm(p()!);
    if (inside() && (p()!.worldX < realm.toll!.x || await leaveMarket(s, stop))) return true;
    const worn = () => s.sdk.getEquipment().find(i => i.slot === 3)?.id;
    const oldWeapon = worn();
    await leaveCamp(s, walk, stop, false, true);
    await walk({ x: realm.stand.x, z: realm.stand.z, level: 0 }, 0);
    if (worn() !== DRAMEN_STAFF && (!(await equipBatchFastOrBot(s, [DRAMEN_STAFF], { stop })).ok || worn() !== DRAMEN_STAFF)) return false;
    try {
        for (let tries = 0; tries < 4 && !inside() && !stop(); tries++) {
            await s.direct({ type: 'interactLoc', x: realm.door.x, z: realm.door.z, locId: realm.door.id, optionIndex: 1, reason: 'SDK' });
            if (await waitUntil(s, () => stop() || inside(), { timeoutTicks: 12 })) break;
        }
    } finally {
        if (oldWeapon && oldWeapon !== DRAMEN_STAFF && countById(s.sdk.getInventory(), oldWeapon) > 0) {
            await equipBatchFastOrBot(s, [oldWeapon], { stop });
        }
    }
    return inside() && !stop();
}

async function leaveCamp(s: Session, walk: Walk, stop: () => boolean = () => false, keepEdgeDungeon = false, allowTeleExit = false) {
    const p = s.sdk.getState()?.player;
    const canTele = allowTeleExit && canTeleportOutOfMorytania(s.sdk.getInventory(), s.sdk.getSkill('Magic')?.level ?? 1);
    if (!canTele && !keepEdgeDungeon && inEdgeDungeon(p)) await walk(EDGE_EXIT, 2);
    if (!canTele && p && inZanarisRealm(p)) await leaveZanaris(s, stop);
    if (!canTele && inFremCave(s.sdk.getState()?.player)) await passage(s, walk, CAVE_EXIT, CAVE, 4500);
    if (!canTele && (inWaterfallDungeon(s.sdk.getState()?.player) || onWaterfallLedge(s.sdk.getState()?.player) || onWaterfallIsland(s.sdk.getState()?.player))) {
        await leaveWaterfall(s, stop);
    }
    if (!canTele && near(s, BURROW_EXIT, 35)) {
        await passage(s, walk, BURROW_EXIT, BURROW, 3829);
        // shantay_pass.rs2 oploc1 returns north free. The paid guard transport is southbound only.
        await walk({ x: 3304, z: 3115, level: 0 }, 1);
        const gate = s.sdk.getState()?.nearbyLocs.find(l => l.id === 4031);
        if (!gate || !(await s.sdk.sendInteractLoc(gate.x, gate.z, gate.id, 1)).success ||
            !await waitUntil(s, () => (s.sdk.getState()?.player?.worldZ ?? 0) >= 3118, { timeoutTicks: 10 })) {
            throw Error('Slayer Shantay exit not confirmed');
        }
    }
    if (!canTele && inAsgarnianIce(s.sdk.getState()?.player)) await passage(s, walk, ICE_CAVE, ICE_SURFACE, 1755);
    if (!canTele && inKaramjaVolcano(s.sdk.getState()?.player)) await passage(s, walk, VOLCANO_CAVE, VOLCANO_SURFACE, 1764);
    if (!canTele && inTaverleyDungeon(s.sdk.getState()?.player)) await leaveTaverleyDungeon(s, stop);
    if (!canTele && inSlayerTowerUpper(s.sdk.getState()?.player)) await leaveSlayerTowerUpper(s, stop);
    if (!canTele && (inLighthouseCavern(s.sdk.getState()?.player) || inLighthouseBasement(s.sdk.getState()?.player))) await leaveLighthouseCavern(s, stop);
    if (!canTele && (inLegendsBasement(s.sdk.getState()?.player) || inLegendsHall(s.sdk.getState()?.player) || inLegendsYard(s.sdk.getState()?.player))) {
        await leaveLegendsBasement(s, stop);
    }
}

/** Slayer XP to the goal from which the Taverley kit pays its trip: a row of 998,458 XP meets about 2 blue dragon and 3 hellhound
 *  tasks, and each one that goes to Turael loses about 200 and 800 ticks (nine whole routes). */
export const TAVERLEY_KIT_XP = 150_000;
/**
 * The items that a Taverley task (extra:slayer-lost-dusty-key) needs, that a death took, and that are the only reason to skip it. Empty when the trip does
 * not pay. Duke Horacio gives a new shield for free after Dragon Slayer (duke_horacio.rs2). Velrak gives a new key for free
 * behind the jail door of the same dungeon, and the key of that door stays in the pack too (velrak_the_explorer.rs2).
 */
export function taverleyKitDue(name: string, opts: Parameters<typeof shouldSkipSlayerTask>[1] & { dragonSlayerDone: boolean }, packed: number): number[] {
    const shield = opts.hasAntiDragonShield === false, key = opts.hasDustyKey === false;
    if (!TAVERLEY_TASKS.has(name) || shield && !opts.dragonSlayerDone || packed + Number(shield) + 2 * Number(key) > 28 ||
        (opts.remainingXp ?? 0) < TAVERLEY_KIT_XP || shouldSkipSlayerTask(name, { ...opts, hasAntiDragonShield: true, hasDustyKey: true })) return [];
    return [...(shield ? [ANTI_DRAGON_SHIELD] : []), ...(key ? [DUSTY_KEY] : [])];
}

/** Gets the items one after another. False after a failed trip: the row then skips the task as without this trip. */
export async function regainTaverleyKit(s: Session, ids: readonly number[], walk: Walk, stop: () => boolean,
    deps: { leave?: typeof leaveCamp; reclaim?: typeof reclaimAntiDragonShieldFromDuke; key?: typeof runDustyKey } = {}): Promise<boolean> {
    for (const id of ids) {
        if (stop()) throw Error('stopped');
        const from = s.tick();
        let why: string | undefined;
        try {
            await (deps.leave ?? leaveCamp)(s, walk, stop, false, true);
            if (id === ANTI_DRAGON_SHIELD) await (deps.reclaim ?? reclaimAntiDragonShieldFromDuke)(s, stop, { walk: to => walk(to, 2) });
            else {
                // openQuest holds the session eater beyond quest disposal. Slayer owns meals again on every exit.
                try { await (deps.key ?? runDustyKey)(1500, undefined, s, true, stop); }
                finally { restoreSessionEater(s.sdk); }
            }
        } catch (error) {
            // A stop or a death ends the row here. Its next entry looks again.
            if (stop() || errorNamesDeath(String(error))) throw error;
            why = String(error).slice(0, 160);
        }
        const ok = countById(s.sdk.getInventory(), id) > 0;
        console.log('SLAYER_TAVERLEY_KIT ' + JSON.stringify({ id, ok, ticks: s.tick() - from, ...(why ? { why } : {}) }));
        if (!ok) return false;
    }
    return true;
}

/** The points that protect a walk of about 60 ticks past other monsters: a prayer that stays on takes one each 5 ticks. */
const FOOT_RESERVE = 12;
/**
 * The hunt goes to an altar: with a target only when the points are nearly out, else early. `footOf` is the Prayer level of
 * an account that leaves on foot. It keeps points for the way: the Thrower Trolls took 43 HP from an account that left with
 * 3 points (extra:slayer-trolls-on-foot). `reserve` is larger for a way that costs more.
 */
export const slayerAltarDue = (points: number, fighting: boolean, footOf = 0, reserve = FOOT_RESERVE): boolean =>
    points < (fighting ? 4 : 8) + Math.min(reserve, Math.floor(footOf / 4));

/** A Lumbridge Teleport from this pack. It leaves a dungeon or an upper floor at once, beside the altar of the church. */
export const canCastLumbridge = (inv: Stock, magic: number): boolean =>
    magic >= 31 && countById(inv, 563) >= 1 && countById(inv, 556) >= 3 && countById(inv, 557) >= 1;
const canCastFalador = (inv: Stock, magic: number): boolean =>
    magic >= 37 && countById(inv, 563) >= 1 && countById(inv, 556) >= 3 && countById(inv, 555) >= 1;
const canCastVarrock = (inv: Stock, magic: number): boolean =>
    magic >= 25 && countById(inv, 563) >= 1 && countById(inv, 556) >= 3 && countById(inv, 554) >= 1;
const canCastArdougne = (inv: Stock, magic: number, flags: readonly { name: string; state: string }[] | null | undefined): boolean =>
    magic >= 51 && countById(inv, 563) >= 2 && countById(inv, 555) >= 2
    && !!flags?.some(f => /plague city/i.test(f.name) && f.state === 'complete');

/** Below this many laws a mid-task altar trip avoids two-law rounds and uses the shortest 0- or 1-law plan. */
export const SLAYER_LOW_LAWS = 15;
const SLAYER_LOW_LAW_COST = 15;

export interface SlayerAltarOption {
    altar: string;
    mode: 'foot' | 'one-law' | 'two-law';
    cost: number;
    laws: number;
}

/** Picks the shortest legal mid-task altar plan; enforces 0/1-law rounds below SLAYER_LOW_LAWS and forbids foot exit when unsafe. */
export function chooseSlayerAltarPlan(
    options: readonly SlayerAltarOption[],
    laws: number,
    opts?: { allowFoot?: boolean },
): SlayerAltarOption | null {
    const lowLaws = laws < SLAYER_LOW_LAWS;
    const legal = options.filter(o =>
        Number.isFinite(o.cost)
        && o.laws <= laws
        && (opts?.allowFoot !== false || o.mode !== 'foot')
        && (!lowLaws || o.mode !== 'two-law'),
    );
    if (!legal.length) return null;
    const score = (o: SlayerAltarOption) => o.cost + (lowLaws ? o.laws * SLAYER_LOW_LAW_COST : 0);
    return legal.sort((a, b) => score(a) - score(b) || a.laws - b.laws)[0]!;
}

/** Surface entry tile and estimated one-way in-dungeon tile cost for pricing camp altar round-trips. */
export function slayerCampReturnEntry(taskName: SlayerTaskName, site: Camp): { entry: Point; dungeonCost: number } {
    if (taskName === 'ice giants') return { entry: ICE_SURFACE, dungeonCost: 102 };
    if (taskName === 'ice warriors') return { entry: ICE_SURFACE, dungeonCost: 91 };
    if (taskName === 'lesser demons') return { entry: VOLCANO_SURFACE, dungeonCost: 41 };
    if (taskName === 'fire giants') return { entry: WF_RAFT_STAND, dungeonCost: 45 };
    if (TAVERLEY_TASKS.has(taskName) || taskName === 'ghosts') return { entry: { x: TAVERLEY_ROUTE.LADDER_DOWN.x, z: TAVERLEY_ROUTE.LADDER_DOWN.z, level: 0 }, dungeonCost: 70 };
    if (FREMENNIK_CAVE_TASKS.has(taskName)) return { entry: CAVE, dungeonCost: 80 };
    if (Object.hasOwn(TOWER_SLAYER_LEVEL, taskName)) return { entry: { x: 3428, z: 3537, level: 0 }, dungeonCost: 45 };
    if (taskName === 'shadow warriors') return { entry: LEGENDS_OUTSIDE, dungeonCost: 50 };
    if (taskName === 'kalphite') return { entry: BURROW, dungeonCost: 55 };
    if (isEdgeDest(site)) return { entry: EDGE_APPROACH, dungeonCost: 60 };
    return { entry: { x: site.x, z: site.z, level: site.level }, dungeonCost: 0 };
}

const TELEPORT_CHURCH_PAIRS: readonly { name: string; landing: Point; altar: string; laws: number; canCast: (inv: Stock, magic: number, flags: readonly { name: string; state: string }[] | null | undefined) => boolean }[] = [
    { name: 'lumbridge', landing: { x: 3222, z: 3218, level: 0 }, altar: 'Lumbridge Church Altar', laws: 1, canCast: (inv, m) => canCastLumbridge(inv, m) },
    { name: 'camelot', landing: { x: 2757, z: 3477, level: 0 }, altar: "Seers' Village Church Altar", laws: 1, canCast: (inv, m) => canCastCamelot(inv, m) },
    { name: 'falador', landing: { x: 2965, z: 3378, level: 0 }, altar: "Taverley Druids' Circle Altar of Guthix", laws: 1, canCast: (inv, m) => canCastFalador(inv, m) },
    { name: 'varrock', landing: { x: 3212, z: 3424, level: 0 }, altar: 'Varrock East Church Altar', laws: 1, canCast: (inv, m) => canCastVarrock(inv, m) },
    { name: 'ardougne', landing: { x: 2662, z: 3305, level: 0 }, altar: 'East Ardougne Church Altar', laws: 2, canCast: (inv, m, f) => canCastArdougne(inv, m, f) },
];

async function planCampAltarTrip(s: Session, taskName: SlayerTaskName, site: Camp): Promise<{ chosen: SlayerAltarOption; altar: PrayerAltar } | null> {
    try {
        const world = await getWorld();
        const inv = s.sdk.getInventory(), magic = s.sdk.getSkill('Magic')?.level ?? 1;
        const laws = countById(inv, 563), flags = questFlags(s.client);
        const from = s.sdk.getState()?.player;
        const allowFoot = !inHellhoundChambers(from) && taskName !== 'dagannoth';
        const { entry, dungeonCost } = slayerCampReturnEntry(taskName, site);
        const rawAcct = accountForSdk(s.sdk);
        const spellAcct = withoutJewelry(rawAcct), footAcct = withoutTeleports(rawAcct);
        // Each search takes up to 600 ms. The game client gets its turn between two of them.
        const pause = () => new Promise<void>(go => setImmediate(go));
        const began = performance.now(), deadline = began + 2_500;
        const routeOpts = { deadline };
        const options: SlayerAltarOption[] = [];
        const safeL0 = PRAYER_ALTARS.filter(a => a.safe && a.level === 0 && altarAllowed(a, footAcct));
        const cheb = (a: Point, b: Point) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
        if (allowFoot) {
            const nearAltars = [...safeL0].sort((a, b) => cheb(entry, a.stand) - cheb(entry, b.stand)).slice(0, 3);
            for (const altar of nearAltars) {
                await pause();
                const out = world.route(entry, altar.stand, footAcct, routeOpts);
                const back = out.ok ? world.route(altar.stand, entry, footAcct, routeOpts) : null;
                if (out.ok && back?.ok) options.push({ altar: altar.name, mode: 'foot', cost: 2 * dungeonCost + out.cost + back.cost, laws: 0 });
            }
        }
        for (const pair of TELEPORT_CHURCH_PAIRS) {
            await pause();
            if (!pair.canCast(inv, magic, flags)) continue;
            const altar = safeL0.find(a => a.name === pair.altar);
            if (!altar) continue;
            const toAltar = world.route(pair.landing, altar.stand, footAcct, routeOpts);
            if (!toAltar.ok) continue;
            if (pair.laws === 1) {
                const backFoot = world.route(altar.stand, entry, footAcct, routeOpts);
                if (backFoot.ok) options.push({ altar: altar.name, mode: 'one-law', cost: 4 + toAltar.cost + backFoot.cost + dungeonCost, laws: 1 });
            }
            if (laws >= SLAYER_LOW_LAWS) {
                const backSpell = world.route(altar.stand, entry, spellAcct, routeOpts);
                if (backSpell.ok) {
                    const returnLaws = backSpell.legs.reduce((n, l) => n + (l.kind === 'travel' && l.travel.kind === 'spell'
                        ? (l.travel.id === 'spell:ardougne_teleport' || l.travel.id === 'spell:trollheim_teleport' ? 2 : 1) : 0), 0);
                    const totalLaws = pair.laws + returnLaws;
                    options.push({ altar: altar.name, mode: totalLaws > 1 ? 'two-law' : 'one-law', cost: 4 + toAltar.cost + backSpell.cost + dungeonCost, laws: totalLaws });
                }
            }
        }
        const chosen = chooseSlayerAltarPlan(options, laws, { allowFoot });
        const altar = chosen ? safeL0.find(a => a.name === chosen.altar) : undefined;
        console.log('SLAYER_ALTAR_PLAN ' + JSON.stringify({ task: taskName, ms: Math.round(performance.now() - began), laws, allowFoot, chosen, options: options.map(o => ({ altar: o.altar, mode: o.mode, cost: Math.round(o.cost), laws: o.laws })) }));
        return chosen && altar ? { chosen, altar } : null;
    } catch {
        return null;
    }
}

export async function rechargeSlayerPrayer(
    s: Session,
    walk: Walk,
    stop: () => boolean,
    label: string,
    deps: {
        leave?: typeof leaveCamp;
        exitMorytania?: typeof leaveMorytania;
        recharge?: typeof rechargeCombatAltarIfLow;
        camp?: { taskName: SlayerTaskName; site: Camp; highStage: boolean; onPlan?: (plan: SlayerAltarOption) => void };
    } = {},
): Promise<boolean> {
    if (deps.camp?.highStage) {
        const planned = await planCampAltarTrip(s, deps.camp.taskName, deps.camp.site);
        if (planned && !stop()) {
            deps.camp.onPlan?.(planned.chosen);
            if (planned.chosen.mode === 'foot') {
                await (deps.leave ?? leaveCamp)(s, walk, stop, false, false);
                const p = s.sdk.getState()?.player;
                if (!stop() && p && inMorytania(p) && !canTeleportOutOfMorytania(s.sdk.getInventory(), s.sdk.getSkill('Magic')?.level ?? 1)) {
                    const exit = await (deps.exitMorytania ?? leaveMorytania)(s);
                    if (!exit.ok) return false;
                }
                return (deps.recharge ?? rechargeCombatAltarIfLow)(s, { threshold: 1, maxCost: Infinity, altars: [planned.altar], noSpells: true, stop, label });
            }
            await walk(planned.altar.stand, 3);
            return (deps.recharge ?? rechargeCombatAltarIfLow)(s, { threshold: 1, maxCost: Infinity, altars: [planned.altar], noSpells: planned.chosen.mode === 'one-law', stop, label });
        }
    }
    // On foot the way out of the hellhound chambers passes the poison spiders, and the dose of the task covers the way in
    // alone. Each other dungeon and upper floor has a walk to its exit that the Lumbridge Teleport saves.
    const from = s.sdk.getState()?.player, magic = s.sdk.getSkill('Magic')?.level ?? 1;
    const runes = Object.fromEntries([563, 556, 554, 555, 557].map(id => [id, countById(s.sdk.getInventory(), id)]));
    const teleport = inHellhoundChambers(from)
        ? canTeleportOutOfMorytania(s.sdk.getInventory(), magic)
        : !!from && (from.worldZ >= 6400 || from.level !== 0) && canCastLumbridge(s.sdk.getInventory(), magic);
    console.log('SLAYER_ALTAR_WAY ' + JSON.stringify({ at: from && [from.worldX, from.worldZ, from.level], teleport, runes }));
    if (!teleport) await (deps.leave ?? leaveCamp)(s, walk, stop);
    // The altar search serves the ground of the surface only: Chaeldar gives her task in Zanaris, and the store of the
    // Magic Guild, where the row buys its runes, is on floor 1.
    const at = s.sdk.getState()?.player;
    if (!stop() && at && (teleport || inZanarisRealm(at) || (at.level !== 0 && at.worldZ < 6400))) await walk(LUMBRIDGE_CHURCH, 3);
    const p = s.sdk.getState()?.player;
    if (!stop() && p && inMorytania(p) && !canTeleportOutOfMorytania(s.sdk.getInventory(), s.sdk.getSkill('Magic')?.level ?? 1)) {
        const exit = await (deps.exitMorytania ?? leaveMorytania)(s);
        if (!exit.ok) return false;
    }
    return (deps.recharge ?? rechargeCombatAltarIfLow)(s, { threshold: 1, maxCost: Infinity, stop, label });
}

/** The way to Chaeldar passes the church of Lumbridge. The altar is about 10 ticks off it, and full points give the boost of a whole task. */
export const slayerTopUpDue = (points: number, max: number): boolean => max - points >= 20;
/** On the way to Chaeldar, Lumbridge Teleport + Church + Shed adds ~16 ticks over direct entry, so recharge whenever any point is missing. */
export const slayerChaeldarTopUpDue = (points: number, max: number): boolean => max > 1 && points < max;
/** Defers the generic pre-master altar trip when the next stop is Chaeldar via Lumbridge Church. */
export function deferPreMasterAltar(o: {
    highStage: boolean;
    preferred: MasterKey;
    canLumbridge: boolean;
    willAskMaster: boolean;
    inSafeExit: boolean;
}): boolean {
    return o.highStage && o.preferred === 'chaeldar' && o.canLumbridge && o.willAskMaster && o.inSafeExit;
}
export const SLAYER_TOP_UP_COST = 60;

async function topUpSlayerPrayer(s: Session, walk: Walk, stop: () => boolean, highStage = false): Promise<void> {
    const p = s.sdk.getState()?.player;
    const pts = s.sdk.getState()?.prayers?.prayerPoints ?? 0, base = s.sdk.getSkill('Prayer')?.baseLevel ?? 1;
    const due = highStage ? slayerChaeldarTopUpDue(pts, base) : slayerTopUpDue(pts, base);
    if (!p || inZanarisRealm(p) || !due) return;
    console.log('SLAYER_CHAELDAR_TOPUP ' + JSON.stringify({ points: pts, base, highStage }));
    await rechargeSlayerPrayer(s, walk, stop, 'Slayer way to Chaeldar', {
        recharge: (session, o) => rechargeCombatAltarIfLow(session, {
            ...o,
            maxCost: pts < 12 ? Infinity : SLAYER_TOP_UP_COST,
            altars: PRAYER_ALTARS.filter(a => a.name === 'Lumbridge Church Altar'),
        }),
    });
}

export const MONK_ROBE_TOP = 544, MONK_ROBE_BOTTOM = 542;
export const MONK_ROBES_MIN_XP = 100_000;
const MONK_LADDER_STAND = { x: 3057, z: 3484, level: 0 };
const MONK_LADDER_UP = { id: 2641, x: 3057, z: 3483 };
const MONK_LADDER_DOWN = { id: 1746, x: 3057, z: 3483 };
const MONK_ROBE_SPAWNS: readonly { id: number; at: Point; stand: Point }[] = [
    { id: MONK_ROBE_TOP, at: { x: 3059, z: 3487, level: 1 }, stand: { x: 3058, z: 3487, level: 1 } },
    { id: MONK_ROBE_BOTTOM, at: { x: 3059, z: 3488, level: 1 }, stand: { x: 3058, z: 3488, level: 1 } },
];
const ABBOT_JOIN_CHOICE = /^(how do i get further into the monastery\?|well can i join your order\?)$/i;

/** Sums rev-289 prayer bonuses of worn equipment items. */
export function wornPrayerBonus(equipment: readonly { id: number }[]): number {
    let sum = 0;
    for (const item of equipment) sum += gearById(item.id)?.bonuses.prayer ?? 0;
    return sum;
}

/** True when fetching free Monk's robes (+11 prayer bonus, Edgeville Monastery L1, Prayer 31) pays over remaining XP. */
export function shouldFetchMonkRobes(o: {
    highStage: boolean;
    remainingXp: number;
    prayerLevel: number;
    ownedIds: ReadonlySet<number>;
    currentPrayerBonus: number;
    freeSlots: number;
    tried?: boolean;
}): boolean {
    if (!o.highStage || o.tried || o.prayerLevel < 31 || o.remainingXp < MONK_ROBES_MIN_XP) return false;
    const missing = (o.ownedIds.has(MONK_ROBE_TOP) ? 0 : 1) + (o.ownedIds.has(MONK_ROBE_BOTTOM) ? 0 : 1);
    if (missing === 0 || o.freeSlots < missing || o.currentPrayerBonus >= 11) return false;
    return true;
}

async function stepAbbotDialog(s: Session, stop: () => boolean, limit = 30): Promise<void> {
    const start = s.tick();
    let sent: string | undefined;
    let closedTicks = 0;
    while (!stop() && s.tick() - start < limit) {
        const d = s.sdk.getDialog();
        if (!d?.isOpen) {
            if (++closedTicks >= 2) return;
            await waitTicks(s, 1);
            continue;
        }
        closedTicks = 0;
        const page = d.pageId ?? JSON.stringify([d.text, d.options]);
        if (!d.isWaiting && sent !== page) {
            const join = d.options.find(o => ABBOT_JOIN_CHOICE.test(o.text.trim()));
            if (join) await s.sdk.clickDialogByText(join.text);
            else if (d.options.length <= 1 || /continue/i.test(d.options[0]?.text ?? '')) await s.sdk.sendClickDialog(d.options[0]?.index ?? 0);
            else { await s.sdk.sendClickDialog(d.options[0]!.index); }
            sent = page;
        }
        await waitTicks(s, 1);
    }
}

/** One-shot fetch of Monk's robes from Edgeville Monastery upper floor; logs MILESTONE and continues on any failure. */
export async function fetchMonkRobes(
    s: Session,
    walk: Walk,
    stop: () => boolean,
    deps: { leave?: typeof leaveCamp; walkTo?: typeof walkLocal } = {},
): Promise<boolean> {
    const from = s.tick(), p = () => s.sdk.getState()?.player;
    const held = (id: number) => countById(s.sdk.getInventory(), id);
    const worn = (id: number) => s.sdk.getEquipment().some(i => i.id === id);
    let why: string | undefined;
    try {
        await (deps.leave ?? leaveCamp)(s, walk, stop, false, true);
        await walk(MONK_LADDER_STAND, 1);
        const climbUp = async () => {
            for (let t = 0; t < 2 && p()?.level !== 1 && !stop(); t++) {
                await s.sdk.sendInteractLoc(MONK_LADDER_UP.x, MONK_LADDER_UP.z, MONK_LADDER_UP.id, 1);
                await waitUntil(s, () => stop() || p()?.level === 1 || !!s.sdk.getDialog()?.isOpen, { timeoutTicks: 10 });
                if (s.sdk.getDialog()?.isOpen) await stepAbbotDialog(s, stop);
            }
        };
        await climbUp();
        if (p()?.level !== 1 && !stop()) {
            const findAbbot = () => s.sdk.getState()?.nearbyNpcs.find(n => n.id === 801 || /abbot langley/i.test(n.name));
            if (!findAbbot()) await (deps.walkTo ?? walkLocal)(s, { x: 3054, z: 3489, level: 0 }, 3, stop, 30);
            const abbot = findAbbot();
            if (!abbot || !(await s.sdk.sendInteractNpc(abbot.index, 1)).success) throw Error('Abbot Langley unavailable');
            await waitUntil(s, () => stop() || !!s.sdk.getDialog()?.isOpen, { timeoutTicks: 10 });
            await stepAbbotDialog(s, stop);
            await (deps.walkTo ?? walkLocal)(s, MONK_LADDER_STAND, 1, stop, 30);
            await climbUp();
        }
        if (p()?.level !== 1) throw Error('monastery ladder climb failed');
        for (const spawn of MONK_ROBE_SPAWNS) {
            if (stop() || worn(spawn.id) || held(spawn.id) > 0) continue;
            await (deps.walkTo ?? walkLocal)(s, spawn.stand, 0, stop, 30);
            for (let tries = 0; tries < 3 && !held(spawn.id) && !stop(); tries++) {
                const ok = await waitUntil(s, () => stop() || (s.sdk.getState()?.groundItems ?? []).some(g => g.id === spawn.id && g.x === spawn.at.x && g.z === spawn.at.z && canSessionLootGroundItem(s, g)), { timeoutTicks: 6 });
                if (!ok || stop()) break;
                await s.sdk.sendPickup(spawn.at.x, spawn.at.z, spawn.id);
                if (await waitUntil(s, () => stop() || held(spawn.id) > 0, { timeoutTicks: 8 })) break;
            }
        }
        const toEquip = [MONK_ROBE_TOP, MONK_ROBE_BOTTOM].filter(id => !worn(id) && held(id) > 0);
        if (toEquip.length && !stop()) await equipBatchFastOrBot(s, toEquip, { stop });
    } catch (e) {
        if (stop()) throw e;
        why = e instanceof Error ? e.message : String(e);
    } finally {
        if (p()?.level === 1 && !stop()) {
            await (deps.walkTo ?? walkLocal)(s, { x: 3057, z: 3484, level: 1 }, 1, stop, 30).catch(() => undefined);
            for (let t = 0; t < 3 && p()?.level === 1 && !stop(); t++) {
                await s.sdk.sendInteractLoc(MONK_LADDER_DOWN.x, MONK_LADDER_DOWN.z, MONK_LADDER_DOWN.id, 1).catch(() => undefined);
                if (await waitUntil(s, () => stop() || p()?.level === 0, { timeoutTicks: 10 })) break;
            }
        }
    }
    const owned = [MONK_ROBE_TOP, MONK_ROBE_BOTTOM].filter(id => worn(id) || held(id) > 0);
    const ok = owned.length === 2;
    console.log('MILESTONE slayer monk-robes ok=' + ok + ' owned=' + owned.join(',') + ' bonus=' + wornPrayerBonus(s.sdk.getEquipment()) + ' ticks=' + (s.tick() - from) + (why ? ' why=' + why : ''));
    return ok;
}

/** The budgets of a plan that is made in parts, one part a tick. The worker keeps the measured legs, so each part goes on where the last one ended. */
export const PLAN_PARTS_MS: readonly number[] = [100, 100, 100, 100, 100, 100, 150, 200, 250, 300];

/**
 * Plans the walks that can follow a task of Turael while the account goes to him and talks. The first plan to the jungle of Karamja measures
 * 400 legs in 1.0 to 1.3 s, 3 ticks in which the account stands. No warm-up before the login can make it: the finished quests open the legs.
 * It plans from the tile of the account until `done`, and it plans again only from a new tile.
 */
export async function planAhead(o: {
    at: () => Point | undefined; to: readonly Point[]; done: () => boolean;
    plan: (from: Point, to: Point, budgetMs: number) => Promise<'budget' | string>; tick: () => Promise<unknown>;
}): Promise<number> {
    let parts = 0;
    const ready = o.to.map(() => ''), part = o.to.map(() => 0);
    while (!o.done()) {
        const from = o.at(), key = from ? `${from.x},${from.z},${from.level ?? 0}` : '';
        const i = from ? ready.findIndex((k, n) => k !== key && part[n]! < PLAN_PARTS_MS.length) : -1;
        if (from && i >= 0) {
            parts++;
            if (await o.plan(from, o.to[i]!, PLAN_PARTS_MS[part[i]!]!) === 'budget') part[i]!++;
            else { ready[i] = key; part[i] = 0; }
        }
        await o.tick();
    }
    return parts;
}

/** The tasks of Turael whose first plan is slow: the jungle of Karamja twice, and the skeletons below Edgeville. */
const TURAEL_WALKS: readonly Point[] = [ALL_SLAYER_CAMPS.monkeys, ALL_SLAYER_CAMPS.spiders, { x: 3095, z: 3469, level: 0 }];

type PlanWalk = Parameters<typeof planAhead>[0]['plan'];
const planWithBank = (s: Session): PlanWalk => async (from, to, ms) => {
    // The walk itself also plans a stop at a bank, so the bank belongs to the plan. A plan that used its whole budget is not complete.
    const stock = canBankStop(s) && s.name ? bankStock(s.name, { server: walkerServer(s) }) : undefined;
    const out = await planTripOffThreadOutcome({ ...from, level: 0 }, { ...to, level: 0 }, accountForSdk(s.sdk), stock, ms, 0, { priority: 'low' });
    return (out.timing?.searchMs ?? 0) >= ms ? 'budget' : out.status;
};

/** True when Turael walk pre-planning is active: on by default for high Slayer stages unless SLAYER_PLAN_AHEAD=0. */
export function planAheadEnabled(target: number, env: Readonly<Record<string, string | undefined>> = process.env): boolean {
    if (env.SLAYER_PLAN_AHEAD === '0') return false;
    return env.SLAYER_PLAN_AHEAD === '1' || target >= SLAYER_HIGH_STAGE_TARGET;
}

/** Plans the walks of TURAEL_WALKS until the returned function is called. Only runs when enabled (SLAYER_PLAN_AHEAD=1 or high Slayer stage). */
export function startPlanAhead(s: Session, stop: () => boolean, plan: PlanWalk = planWithBank(s), enabled = process.env.SLAYER_PLAN_AHEAD === '1'): () => void {
    if (!enabled) return () => {};
    let done = false;
    const beside = () => { const p = s.sdk.getState()?.player; return p && p.level === 0 && Math.max(Math.abs(p.worldX - TURAEL.x), Math.abs(p.worldZ - TURAEL.z)) <= 8 ? { x: p.worldX, z: p.worldZ, level: 0 } : TURAEL; };
    void planAhead({ at: beside, to: TURAEL_WALKS, done: () => done || stop(), tick: () => waitTicks(s, 1), plan })
        .then(parts => console.log(`SLAYER_PLAN_AHEAD parts=${parts}`), e => console.log('SLAYER_PLAN_AHEAD ' + String(e).slice(0, 120)));
    return () => { done = true; };
}

type MasterTalkOpts = { highStage?: boolean; target?: number; earlyMirror?: (master: string) => Promise<void> };

async function talkToMaster(s: Session, masterKey: MasterKey, walk: Walk, stop: () => boolean, skip = false, opts?: MasterTalkOpts): Promise<Task> {
    if (masterKey !== 'turael') return await askMaster(s, masterKey, walk, stop, skip, opts);
    const end = startPlanAhead(s, stop, planWithBank(s), planAheadEnabled(opts?.target ?? 2));
    try { return await askMaster(s, masterKey, walk, stop, skip, opts); } finally { end(); }
}

async function askMaster(s: Session, masterKey: MasterKey, walk: Walk, stop: () => boolean, skip = false, opts?: MasterTalkOpts): Promise<Task> {
    const spec = MASTERS[masterKey];
    if (masterKey === 'chaeldar') {
        await topUpSlayerPrayer(s, walk, stop, !!opts?.highStage);
        if (!(await enterZanaris(s, walk, stop))) throw Error('Slayer Zanaris entry failed');
    } else await leaveCamp(s, walk, stop, masterKey === 'vannaka', true);
    await walk(spec.pos, 3);
    if (opts?.earlyMirror && !stop()) await opts.earlyMirror(spec.name);
    const master = s.sdk.getState()?.nearbyNpcs.find(n => n.id === spec.id && n.name === spec.name);
    const cursor = dialogueCursor(s);
    if (!master || !(await s.sdk.sendInteractNpc(master.index, 1)).success) throw Error(spec.name + ' unavailable');
    const leaveEarly = !!opts?.highStage && s.sdk.getInventory().some(i => i.id === GEM);
    let task = await readSlayerDialogue(s, false, stop, cursor, { skip, master: masterKey, leaveEarly });
    // An account that died with a task open has lost its gem, and only a gem names the task. Each master sells one.
    if (task === 'open') {
        await buySlayerGem(s, spec.name, stop);
        task = await askSlayerGem(s, stop);
    }
    if (typeof task === 'string' || !s.sdk.getInventory().some(i => i.id === GEM)) throw Error('missing Slayer task or enchanted gem');
    if (leaveEarly) console.log('SLAYER_DIALOG_EARLY ' + JSON.stringify({ master: masterKey, task: task.name, left: task.left }));
    return task;
}

/** Reads the open task from the enchanted gem in the pack (extra:slayer-resume-under-attack). */
async function askSlayerGem(s: Session, stop: () => boolean, silentAfter?: number) {
    const cursor = dialogueCursor(s);
    const use = async () => {
        const gem = s.sdk.getInventory().find(i => i.id === GEM);
        return Boolean(gem && (await s.sdk.sendUseItem(gem.slot, 1)).success);
    };
    if (!(await use())) throw Error('Slayer gem rejected');
    return await readSlayerDialogue(s, true, stop, cursor, { again: use, ...(silentAfter === undefined ? {} : { silentAfter }) });
}

/**
 * Buys an enchanted gem (1 coin, slayershop.inv) from the master beside the account, unless the pack holds one.
 * Cases extra:slayer-lost-gem-turael, extra:slayer-lost-gem-turael-hard and extra:slayer-lost-gem-vannaka.
 */
export async function buySlayerGem(s: Session, master: string, stop: () => boolean): Promise<void> {
    const held = () => s.sdk.getInventory().some(i => i.id === GEM);
    if (held()) return;
    const opened = await openShopAgain(s, new RegExp(`^${master}$`, 'i'), stop);
    if (!opened.success) throw Error(`Slayer gem shop unavailable ${master}: ${opened.message}`);
    try {
        const gem = s.sdk.getState()?.shop.shopItems.find(i => i.id === GEM);
        if (gem) await s.bot.buyFromShop(gem, 1);
        if (!gem || !await waitUntil(s, held, { timeoutTicks: 8 })) throw Error('Slayer gem purchase unobserved');
    } finally { await s.bot.closeShop(); }
    console.log(`SLAYER_GEM ${JSON.stringify({ master, bought: true })}`);
}

async function assignment(s: Session, walk: Walk, stop: () => boolean, resume: boolean, preferred: MasterKey, opts?: MasterTalkOpts): Promise<Task> {
    const gem = s.sdk.getInventory().some(i => i.id === GEM);
    if (resume && gem) {
        const active = await askSlayerGem(s, stop, resumesAtCamp(s.sdk.getState()?.player) ? GEM_SILENT_TICKS : undefined);
        if (typeof active !== 'string') return active;
        if (active === 'silent') console.log('SLAYER_GEM_SILENT ' + JSON.stringify({ after: GEM_SILENT_TICKS }));
    }
    if (!gem && s.sdk.getInventory().length >= 28) throw Error('reserve one slot for the enchanted gem');
    return await talkToMaster(s, preferred, walk, stop, false, opts);
}

export function slayerGoal(skill: {baseLevel: number; experience: number} | null, target: number): boolean {
    if (!Number.isSafeInteger(target) || target < 2 || target > 99) throw Error('invalid Slayer target');
    if (!skill || !Number.isFinite(skill.experience)) throw Error('Slayer skill unavailable on this SDK');
    return skill.baseLevel >= target && skill.experience >= xpForLevel(target);
}

/** Opens a shop, and sends Trade again when the server dropped the click (actions.ts openShop ends its wait for that). */
export async function openShopAgain(s: Session, shop: RegExp, stop: () => boolean, tries = 4) {
    let r: { success: boolean; message: string } = { success: false, message: 'stopped' };
    for (let i = 0; i < tries && !stop(); i++) {
        r = await s.bot.openShop(shop);
        if (r.success) return r;
        console.log('SLAYER_SHOP_RETRY ' + JSON.stringify({ shop: shop.source, try: i + 1, message: r.message }));
        if (i + 1 < tries) await waitTicks(s, 2);
    }
    return r;
}

/** The bottles that the shelf, the coins and the free pack slots allow. The price climbs with each bottle. */
export const affordableBottles = (want: number, stock: number, price: number, coins: number, freeSlots: number): number =>
    Math.max(0, Math.min(want, stock, freeSlots, Math.max(coins - 60 >= price ? 1 : 0, Math.floor((coins - 60) / (price * 1.2)))));
const ANTIDOTE_MAX_PRICE = 520; // cost 288, sold at 432 from a full shelf, and the price climbs as it empties
// anti_poison.rs2 grants 20 or 5 timers of 30 ticks. Allow one in-flight timer,
// six ticks to renew and three ticks for consume_effects.rs2 before the next attack.
const antidotes = [[2448, 181, 183, 185], [2446, ANTIDOTE, 177, 179]].flatMap((ids, strength) =>
    ids.map((id, i) => {
        const duration = (strength === 0 ? 19 : 4) * 30 - 6;
        return { id, next: ids[i + 1] ?? 229, duration, cover: (duration - 3) * (4 - i) };
    }));
const cover = (items: Stock) => antidotes.reduce((ticks, d) => ticks + countById(items, d.id) * d.cover, 0);
const bottle = antidotes.find(d => d.id === ANTIDOTE)!.cover;
const DOSE = bottle / 3;
/** A crawler poisons through the prayer: 8 HP each 30 ticks. A dose is drunk only when the Hitpoints fall to this.
 *  Case extra:slayer-crawlers-chaeldar. */
const CRAWLER_CURE_HP = 65;
// One dose holds for 111 ticks and the poison then takes about 200 more to reach CRAWLER_CURE_HP again: 4 doses for 66 kills
// of 14 ticks. Check again between kills because a contested spawn or slow kill can run past this estimate.
const crawlerBudget = (left: number) => 5 * left + 60;
/** The food that a crawler task lacks. With doses the poison takes about 1 HP a kill: one hit of 8 HP before each dose, and a
 *  dose covers 8 kills. 40 HP stay for the way out. */
export const crawlerFoodNeed = (hp: number, pack: Stock, left: number): number => Math.max(0, 40 + left - hp - slayerFoodHeal(pack));
/** True after the last dose when more kills are left than it covers. The next poison needs a dose in any case, and a cured account
 *  walks to Jiminua without a loss. A poisoned one lost about 35 HP on the way. Case extra:slayer-crawlers-last-dose. */
export const crawlerTripDue = (pack: Stock, left: number): boolean => cover(pack) === 0 && left > CRAWLER_KILLS_A_DOSE;
const CRAWLER_KILLS_A_DOSE = 8;
/** Jiminua is 99 ticks out of the way, so one visit buys for the crawler tasks to come too. */
const CRAWLER_BOTTLES = 4;
// extra:slayer-crawlers-full spends up to 12 points in 50 kills. Keep the four-point
// stop reserve and the ordinary assignment floor even on a short gem resume.
export const crawlerPrayer = (left: number) => Math.max(12, 4 + Math.ceil(12 * left / 50));
/** `slots` limits the bottles: a bank of one-dose bottles filled the pack, and the next task had no room for its kit. */
export function antidoteWithdrawals(pack: Stock, bank: Stock, budget: number, slots = 28) {
    let missing = budget - cover(pack);
    const requests: {id: number; amount: number}[] = [];
    for (const d of antidotes) {
        if (missing <= 0) break;
        const amount = Math.min(countById(bank, d.id), Math.ceil(missing / d.cover), slots);
        slots -= Math.max(0, amount);
        if (amount > 0) requests.push({ id: d.id, amount });
        missing -= amount * d.cover;
    }
    return requests;
}

async function bankAntidotes(s: Session, walk: Walk, stop: () => boolean, budget: number) {
    const state = s.sdk.getState(), p = state?.player;
    if (!p || stop()) throw Error('Slayer bank start unknown or stopped');
    if (!state.bank.isOpen) await walk(slayerBank(p, () => accountOf(s)), 4);
    if (!(await ensureBankOpen(s, { requireObservation: true, stop })).ok || stop()) throw Error('Slayer bank unavailable');
    try {
        await depositPack(s, i => i.id !== 229);
        const inv = s.sdk.getInventory();
        const requests = antidoteWithdrawals(inv, s.bankObservation?.()?.items ?? s.sdk.getState()?.bank.items ?? [], budget);
        const before = cover(inv);
        if (requests.length && (!(await withdrawFastOrBot(s, requests)).ok || cover(s.sdk.getInventory()) <= before)) {
            throw Error('Slayer antipoison withdrawal failed');
        }
    } finally { if (s.sdk.getState()?.bank.isOpen) await s.bot.closeBank(); }
}


const KIT_OF_TASK: Partial<Record<SlayerTaskName, readonly number[]>> = {
    banshees: [EARMUFFS], basilisks: [MIRROR_SHIELD], cockatrice: [MIRROR_SHIELD], turoth: [LEAF_BLADED_SPEAR],
    kurask: [LEAF_BLADED_SPEAR], kalphite: [ROPE, PASS], 'fire giants': [ROPE, GLARIAL_AMULET],
};
/** A pack item that task `name` does not need: the kit of other tasks, a boost or an empty vial. */
export const spareForTask = (name: SlayerTaskName, id: number): boolean =>
    id === 229 || BOOST_POTION_IDS.has(id) || (PRAYER_POTION_IDS as readonly number[]).includes(id) || (TASK_KIT.includes(id) && !KIT_OF_TASK[name]?.includes(id));

const isVial = (id: number): boolean => BOOST_POTION_IDS.has(id) || (PRAYER_POTION_IDS as readonly number[]).includes(id);
/** With SLAYER_VIALS_FIRST=1 the Prayer and boost vials stay in the pack when the other spare items make the room for `want` more. A stop for
 *  antipoison put them all in the bank, and the hellhound task after it took 5,753 ticks for 95,120 XP (hosted run 52961038193, seed 7). */
export const keepsVials = (name: SlayerTaskName, pack: Stock, want: number): boolean =>
    vialsFirst() && pack.filter(i => isVial(i.id) || !spareForTask(name, i.id)).length + want <= 28;

/** Makes room for a purchase: banks the boosts, the empty vials, the food above six and the kit that task `name` does not use. */
async function bankSpareKit(s: Session, name: SlayerTaskName, walk: Walk, stop: () => boolean, want: number) {
    await leaveCamp(s, walk, stop);
    const p = s.sdk.getState()?.player;
    if (!p || stop()) throw Error('Slayer spare kit bank start unknown or stopped');
    if (!s.sdk.getState()?.bank.isOpen) await walk(slayerBank(p, () => accountOf(s)), 4);
    if (!(await ensureBankOpen(s, { requireObservation: true, stop })).ok || stop()) throw Error('Slayer spare kit bank unavailable');
    try {
        const foods = s.sdk.getInventory().filter(i => PLAIN_FOOD.includes(i.id));
        const vials = keepsVials(name, s.sdk.getInventory(), want);
        await depositPack(s, i => (vials && isVial(i.id)) || (!spareForTask(name, i.id) && !(foods.length > 6 && PLAIN_FOOD.includes(i.id))));
        if (foods.length > 6) await withdrawFastOrBot(s, [{ id: foods[0]!.id, amount: 6 }]);
    } finally { if (s.sdk.getState()?.bank.isOpen) await s.bot.closeBank(); }
}

// The paid Shantay crossing requires a pass even if the rope is already in the pack.
/** Free slots for two ropes and the pass stack; the shop check counts two passes as two slots. */
const KALPHITE_SPARE_SLOTS = 4;

/** With `poison`, a poisoned account drinks a dose at the end of the trip: the way back to the camp costs about 30 Hitpoints.
 *  Case extra:slayer-crawlers-poisoned-trip. */
async function fillPurse(s: Session, walk: Walk, stop: () => boolean, short: boolean, goal = SLAYER_PURSE_GOAL, reason = 'fare'): Promise<boolean> {
    const owned = () => countById(s.sdk.getInventory(), 995) + countById(s.bankView?.() ?? [], 995), before = owned(), from = s.tick();
    if (!purseTripDue(short ? 0 : before, s.sdk.getSkill('Thieving')?.baseLevel ?? 1)) return false;
    if (!countById(s.sdk.getInventory(), 995) && s.sdk.getInventory().length >= 28) return false;
    let why: string | undefined;
    try {
        await leaveCamp(s, walk, stop, false, true);
        await walk({ x: KNIGHT_SPOT.x, z: KNIGHT_SPOT.z, level: 0 }, 3);
        await pickKnightCoins(s, countById(s.sdk.getInventory(), 995) + Math.max(0, goal - before), to => walk({ ...to, level: 0 }, 2), stop);
    } catch (e) {
        if (stop()) throw e;
        why = e instanceof Error ? e.message : String(e);
        console.log('SLAYER_PURSE_FAILED ' + String(e));
    }
    const after = owned(), ok = after > before;
    console.log('SLAYER_PURSE ' + JSON.stringify({ before, after, goal, reason, ticks: s.tick() - from, ...(why ? { why } : {}) }));
    console.log('MILESTONE slayer purse ok=' + ok + ' reason=' + reason + ' before=' + before + ' after=' + after + ' goal=' + goal + ' ticks=' + (s.tick() - from) + (why ? ' why=' + why : ''));
    return ok;
}

/** World ticks in which the shelf of a Slayer supply gives one unit again (shop .inv files, held by a test). */
export const SHELF_RESTOCK_TICKS: Readonly<Record<number, number>> = { [ANTIDOTE]: 150, [ROPE]: 300, [PASS]: 10, [EARMUFFS]: 100, [MIRROR_SHIELD]: 100, [LEAF_BLADED_SPEAR]: 100 };
/** Waits for one shelf before the task goes back to Turael, or the row ends. One wait is a relog and 10 to 14 logged-in ticks, and each is
 *  longer than the last (growingWait). The count goes on in the next play of the row, so the
 *  repeats of the runner do not multiply it. */
export const SHELF_WAITS = 6;
/** The shelf is empty. The need stays: the corridor of the hellhounds has poison spiders, and one shop alone sells antipoison. The account
 *  waits logged out for the restock (waitForShelf), which costs a relog, and then the task goes on. */
export class SlayerShelfEmpty extends Error {
    readonly wait: number;
    constructor(readonly id: number, readonly want: number, readonly stock: number, n = 1) {
        const wait = growingWait(SHELF_RESTOCK_TICKS[id] ?? 300, n);
        super(`contested shelf of ${id}: want ${want} stock ${stock} ${waitRestockText(wait)}`);
        this.wait = wait;
    }
}

/** The empty shelf with wait number `waits` of growingWait, or a plain stop when no wait is left (0). */
export const shelfEnd = (e: SlayerShelfEmpty, waits: number): Error => waits ? new SlayerShelfEmpty(e.id, e.want, e.stock, waits) : Error(`shelf of ${e.id} stayed empty after ${SHELF_WAITS} waits`);

export async function slayerSupplies(s: Session, name: SlayerTaskName, walk: Walk, stop: () => boolean, left = 12, poison?: PoisonState) {
    const held = (id: number) => countById(s.sdk.getInventory(), id);
    const worn = (id: number) => s.sdk.getEquipment().some(i => i.id === id);
    const fromMaster = name === 'banshees' && !worn(EARMUFFS) && !held(EARMUFFS);
    const needMirror = MIRROR_TASKS.has(name) && !worn(MIRROR_SHIELD) && !held(MIRROR_SHIELD);
    const needLeafBlade = LEAF_BLADE_TASKS.has(name) && !worn(LEAF_BLADED_SPEAR) && !held(LEAF_BLADED_SPEAR);
    // Every master sells slayershop.inv. Buy from the one that gave the task when the account still stands beside it.
    const nearestMaster = () => {
        const p = s.sdk.getState()?.player;
        const key: MasterKey = inEdgeDungeon(p) ? 'vannaka' : p && inZanarisRealm(p) ? 'chaeldar' : 'turael';
        return { shop: new RegExp('^' + MASTERS[key].name + '$', 'i'), pos: MASTERS[key].pos };
    };
    const buyFromMaster = (id: number) => { const m = nearestMaster(); return buy(m.shop, m.pos, id, 1); };
    // Jiminua holds ten bottles at 432 coins and up. A Chaeldar crawler task needs five, and the dagger leaves 500 coins in the pack.
    const buyAntidotes = async (count: number) => {
        const price = ANTIDOTE_MAX_PRICE * count;
        if (held(995) < price + 60 && countById(s.bankView?.() ?? [], 995) > 0) {
            const amount = Math.min(price + 500 - held(995), countById(s.bankView?.() ?? [], 995));
            await withdrawFromNearestBank(s, walk, stop, [{ id: 995, amount }], 'Slayer antipoison coins');
        }
        await buy(/^Jiminua$/i, { x: 2767, z: 3122, level: 0 }, ANTIDOTE, held(ANTIDOTE) + count, true);
    };
    // `partial` buys what the shelf, the coins and the pack allow. A crawler task buys again when the last dose runs out.
    const buy = async (shop: RegExp, where: Point, id: number, total: number, partial = false) => {
        const before = held(id);
        const want = total - before;
        if (want <= 0) return;
        if (s.sdk.getInventory().length + want > 28) await bankSpareKit(s, name, walk, stop, want);
        await walk(where, 3);
        const opened = await openShopAgain(s, shop, stop);
        if (!opened.success) throw Error('Slayer supply shop unavailable ' + shop.source + ': ' + opened.message);
        try {
            const item = s.sdk.getState()?.shop.shopItems.find(i => i.id === id);
            const cash = held(995);
            if (!stop() && (!item || item.count < (partial ? 1 : want))) throw new SlayerShelfEmpty(id, want, item?.count ?? 0);
            const amount = partial && item && item.buyPrice > 0 ? affordableBottles(want, item.count, item.buyPrice, cash, 28 - s.sdk.getInventory().length) : want;
            if (stop() || !item || amount <= 0 || item.count < amount || item.buyPrice <= 0 || item.buyPrice * amount > cash - 60 ||
                s.sdk.getInventory().length + amount > 28) throw Error('Slayer stock, cash or pack space short for ' + id + ': want ' + want + ' stock ' + (item?.count ?? 0) + ' price ' + (item?.buyPrice ?? 0) + ' coins ' + cash + ' pack ' + s.sdk.getInventory().length);
            await s.bot.buyFromShop(item, amount);
            if (!await waitUntil(s, () => held(id) >= (partial ? before + 1 : total) && held(995) < cash, { timeoutTicks: 8 })) throw Error('Slayer purchase unobserved ' + id);
        } finally { await s.bot.closeShop(); }
    };
    if (fromMaster) await buyFromMaster(EARMUFFS);
    if (needMirror) {
        if (countById(s.bankView?.() ?? [], MIRROR_SHIELD) > 0) {
            await leaveCamp(s, walk, stop);
            const p = s.sdk.getState()?.player;
            if (!p) throw Error('Slayer mirror shield bank start unknown');
            if (!s.sdk.getState()?.bank.isOpen) await walk(slayerBank(p, () => accountOf(s)), 4);
            if (!(await ensureBankOpen(s, { requireObservation: true, stop })).ok || stop()) throw Error('Slayer mirror shield bank unavailable');
            try {
                await withdrawFastOrBot(s, [{ id: MIRROR_SHIELD, amount: 1 }]);
            } finally { if (s.sdk.getState()?.bank.isOpen) await s.bot.closeBank(); }
        }
        if (!held(MIRROR_SHIELD) && !worn(MIRROR_SHIELD)) {
            const short = MIRROR_SHIELD_MIN_COINS - held(995);
            if (short > 0 && !await withdrawFromNearestBank(s, walk, stop, [{ id: 995, amount: Math.min(SLAYER_PACK_COINS - held(995), countById(s.bankView?.() ?? [], 995)) }], 'Slayer mirror shield coins')) {
                throw Error('Slayer mirror shield coins unavailable');
            }
            await buyFromMaster(MIRROR_SHIELD);
        }
    }
    if (needLeafBlade) {
        if (countById(s.bankView?.() ?? [], LEAF_BLADED_SPEAR) > 0) {
            await leaveCamp(s, walk, stop);
            const p = s.sdk.getState()?.player;
            if (!p) throw Error('Slayer leaf-bladed spear bank start unknown');
            if (!s.sdk.getState()?.bank.isOpen) await walk(slayerBank(p, () => accountOf(s)), 4);
            if (!(await ensureBankOpen(s, { requireObservation: true, stop })).ok || stop()) throw Error('Slayer leaf-bladed spear bank unavailable');
            try {
                await withdrawFastOrBot(s, [{ id: LEAF_BLADED_SPEAR, amount: 1 }]);
            } finally { if (s.sdk.getState()?.bank.isOpen) await s.bot.closeBank(); }
        }
        if (!held(LEAF_BLADED_SPEAR) && !worn(LEAF_BLADED_SPEAR)) {
            if (held(995) < LEAF_BLADED_SPEAR_MIN_COINS) {
                await leaveCamp(s, walk, stop);
                const p = s.sdk.getState()?.player;
                if (!p) throw Error('Slayer leaf-bladed spear coin bank start unknown');
                if (!s.sdk.getState()?.bank.isOpen) await walk(slayerBank(p, () => accountOf(s)), 4);
                if (!(await ensureBankOpen(s, { requireObservation: true, stop })).ok || stop()) throw Error('Slayer leaf-bladed spear coin bank unavailable');
                try {
                    const bankItems = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank.items ?? [];
                    const withdraw = Math.min(LEAF_BLADED_SPEAR_MIN_COINS - held(995), countById(bankItems, 995));
                    if (withdraw > 0) await withdrawFastOrBot(s, [{ id: 995, amount: withdraw }]);
                } finally { if (s.sdk.getState()?.bank.isOpen) await s.bot.closeBank(); }
            }
            await buyFromMaster(LEAF_BLADED_SPEAR);
        }
    }
    const crawlerStock = () => [...s.sdk.getInventory(), ...(s.bankView?.() ?? [])];
    if (name === 'cave crawlers' && crawlersOnFood(countById(crawlerStock(), 995), crawlerStock())) await fillPurse(s, walk, stop, true);
    if (name === 'cave crawlers' && crawlersOnFood(countById(crawlerStock(), 995), crawlerStock())) {
        const lost = 99 - (s.sdk.getState()?.player?.hp ?? 99), food = dagannothFood(s.sdk.getInventory(), s.bankView?.() ?? [], left, lost);
        console.log('SLAYER_CRAWLERS_ON_FOOD ' + JSON.stringify({ left, coins: countById(crawlerStock(), 995), lost, food }));
        if (food.length) {
            await leaveCamp(s, walk, stop, false, true);
            await withdrawFromNearestBank(s, walk, stop, food, 'Slayer crawler food');
        }
    } else if (name === 'cave crawlers') {
        const short = (ticks: number) => Math.ceil((ticks - cover(s.sdk.getInventory())) / bottle);
        if (short(crawlerBudget(left)) <= 0) return;
        const budget = crawlerBudget(left) + (poison?.poisoned ? DOSE : 0);
        const deficit = () => short(budget);
        await leaveCamp(s, walk, stop);
        const foodNeed = () => crawlerFoodNeed(s.sdk.getState()?.player?.hp ?? 99, s.sdk.getInventory(), left);
        const fish = foodFor(foodNeed(), 27 - s.sdk.getInventory().length - Math.max(0, deficit()), s.bankView?.() ?? []);
        if (fish.length) await withdrawFromNearestBank(s, walk, stop, fish, 'Slayer crawler food');
        if (cover(s.bankView?.() ?? []) || s.sdk.getInventory().length + deficit() > 28) {
            await bankAntidotes(s, walk, stop, budget);
        }
        if (deficit() > 0) await buyAntidotes(crawlerBottles(deficit(), held(995) + countById(s.bankView?.() ?? [], 995)));
        if (!cover(s.sdk.getInventory())) throw Error('Slayer antipoison shortage after resupply');
        // Alfonse is on the way back from Jiminua.
        if (foodNeed() > 0 && !stop()) await buySlayerMeals(s, walk, stop);
    }
    if (name === 'kalphite' && !near(s, BURROW_EXIT, 35)) {
        await leaveCamp(s, walk, stop);
        // The burrow takes the rope (it hangs 200 ticks) and Shantay takes the pass, so a Prayer trip needs both again.
        const spare = 28 - s.sdk.getInventory().length >= KALPHITE_SPARE_SLOTS ? 2 : 1;
        if (!held(ROPE)) await buy(/^Arhein$/i, { x: 2803, z: 3430, level: 0 }, ROPE, spare, true);
        await buy(/^Shantay$/i, { x: 3304, z: 3123, level: 0 }, PASS, spare);
    }
    if (name === 'fire giants' && !inWaterfallDungeon(s.sdk.getState()?.player)) {
        if (!held(GLARIAL_AMULET) && !worn(GLARIAL_AMULET)) {
            await fetchGlarialAmulet(s, walk, stop);
            await provision(s, walk, stop, false, 30);
            if (!held(GLARIAL_AMULET) && !worn(GLARIAL_AMULET)) throw Error('Glarial amulet unavailable after retrieval');
        }
        if (!held(ROPE)) {
            await leaveCamp(s, walk, stop);
            await buy(/^Arhein$/i, { x: 2803, z: 3430, level: 0 }, ROPE, 1);
        }
    }
    if (name === 'dagannoth' && dagannothFood(s.sdk.getInventory(), s.bankView?.() ?? [], left).length) {
        const inCavern = inLighthouseCavern(s.sdk.getState()?.player);
        await leaveCamp(s, walk, stop, false, true);
        const p = s.sdk.getState()?.player;
        if (!p) throw Error('Slayer dagannoth bank start unknown');
        if (!s.sdk.getState()?.bank.isOpen) await walk(inCavern ? SEERS_BANK : slayerBank(p, () => accountOf(s)), 4);
        if (!(await ensureBankOpen(s, { requireObservation: true, stop })).ok || stop()) throw Error('Slayer dagannoth bank unavailable');
        try {
            if (s.sdk.getInventory().some(i => dagannothSpare(i.id))) await depositPack(s, i => !dagannothSpare(i.id));
            await withdrawFastOrBot(s, dagannothFood(s.sdk.getInventory(), s.bankObservation?.()?.items ?? s.sdk.getState()?.bank.items ?? [], left, 99 - (s.sdk.getState()?.player?.hp ?? 99)));
        } finally { if (s.sdk.getState()?.bank.isOpen) await s.bot.closeBank(); }
    }
    if (TAVERLEY_TASKS.has(name)) {
        const needKey = !held(DUSTY_KEY);
        const needShield = !held(ANTI_DRAGON_SHIELD) && !worn(ANTI_DRAGON_SHIELD);
        const canTeleExit = canTeleportOutOfMorytania(s.sdk.getInventory(), s.sdk.getSkill('Magic')?.level ?? 1);
        const antiBudget = taverleyAntipoisonBudget(name, canTeleExit, inHellhoundChambers(s.sdk.getState()?.player));
        const needAntipoison = () => antiBudget > 0 && cover(s.sdk.getInventory()) < antiBudget;
        // The west bank of Falador is on the way from Chaeldar to Taverley. The pack takes the vials that fit.
        const antifires = name === 'blue dragons' && antifireDoses(s.sdk.getInventory()) < ANTIFIRE_LOW && s.sdk.getInventory().length < 28 && grownDragonsPay({ whip: worn(WHIP), doses: antifireDoses(s.bankView?.() ?? []) });
        if (needKey || needShield || antifires || (needAntipoison() && (cover(s.bankView?.() ?? []) > 0 || s.sdk.getInventory().length > 24))) {
            const onlyFire = antifires && !needKey && !needShield && !needAntipoison();
            await leaveCamp(s, walk, stop, false, onlyFire);
            const p = s.sdk.getState()?.player;
            if (!p) throw Error('Slayer Taverley bank start unknown');
            if (!s.sdk.getState()?.bank.isOpen) await walk(onlyFire ? FALADOR_WEST_BANK : slayerBank(p, () => accountOf(s)), 4);
            if (!(await ensureBankOpen(s, { requireObservation: true, stop })).ok || stop()) throw Error('Slayer Taverley bank unavailable');
            try {
                const reqs: { id: number; amount: number }[] = [];
                const bottles = needAntipoison() ? Math.ceil((antiBudget - cover(s.sdk.getInventory())) / bottle) : 0;
                const vials = keepsVials(name, s.sdk.getInventory(), Number(needKey) + Number(needShield) + bottles + (antifires ? ANTIFIRE_VIALS : 0));
                // One-dose bottles and the kit of other tasks leave no room for the key, the shield and full bottles.
                if ((needKey || needShield || needAntipoison()) && s.sdk.getInventory().length > 20) {
                    await depositPack(s, i => (vials && isVial(i.id)) || (!spareForTask(name, i.id) && !(needAntipoison() && antidotes.some(d => d.id === i.id))));
                }
                if (needKey) reqs.push({ id: DUSTY_KEY, amount: 1 });
                if (needShield) reqs.push({ id: ANTI_DRAGON_SHIELD, amount: 1 });
                if (needAntipoison()) {
                    const bank = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank.items ?? [];
                    reqs.push(...antidoteWithdrawals(s.sdk.getInventory(), bank, antiBudget, Math.min(4, Math.max(0, (vials ? 28 - Number(needKey) - Number(needShield) : 24) - s.sdk.getInventory().length))));
                }
                if (antifires) {
                    const bank = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank.items ?? [];
                    let room = Math.min(ANTIFIRE_VIALS, 28 - s.sdk.getInventory().length - reqs.reduce((n, r) => n + r.amount, 0));
                    for (const id of ANTIFIRE_IDS) {
                        const amount = Math.min(room, countById(bank, id));
                        if (amount > 0) { reqs.push({ id, amount }); room -= amount; }
                    }
                    console.log('SLAYER_ANTIFIRE_PACK ' + JSON.stringify({ reqs, pack: s.sdk.getInventory().length, bank: antifireDoses(bank) }));
                }
                if (reqs.length) await withdrawFastOrBot(s, reqs);
            } finally { if (s.sdk.getState()?.bank.isOpen) await s.bot.closeBank(); }
        }
        if (needAntipoison()) {
            await leaveCamp(s, walk, stop);
            const deficit = Math.ceil((antiBudget - cover(s.sdk.getInventory())) / bottle);
            if (deficit > 0) await buyAntidotes(deficit);
        }
        if (!held(DUSTY_KEY) || (!held(ANTI_DRAGON_SHIELD) && !worn(ANTI_DRAGON_SHIELD))) {
            throw Error('Slayer Taverley kit (Dusty key + Anti-dragon shield) unavailable');
        }
        if (needAntipoison()) throw Error('Slayer Taverley antipoison unavailable for ' + name);
    }
    // Also when the Hitpoint rule wants to stop now: the logout waits for the last hit, and the poison hits again before it.
    if (poison && (s.sdk.getState()?.player?.hp ?? 0) > 0) await maybeCurePoison(s, poison);
}

/** Above `cureHp` Hitpoints the poison is left alone. */
export async function maybeCurePoison(s: Session, poison: PoisonState, cureHp = Infinity): Promise<boolean> {
    const hitTick = sawPoisonMessage(s.sdk.getState()?.gameMessages, poison.seenTick);
    // The message comes only when the poison starts. A poison hit stays on the screen for 3 ticks: its end cycle counts it once.
    const splat = poisonSplat(s.client);
    if (hitTick > poison.seenTick || splat > (poison.splat ?? 0)) {
        poison.seenTick = Math.max(poison.seenTick, hitTick);
        poison.splat = Math.max(poison.splat ?? 0, splat);
        poison.poisoned = true;
    }
    if (!poison.poisoned || cover(s.sdk.getInventory()) <= 0 || (s.sdk.getState()?.player?.hp ?? 0) > cureHp) return false;
    poison.immuneUntil = await antipoison(s);
    poison.poisoned = false;
    return true;
}

async function antipoison(s: Session, tries = 3): Promise<number> {
    const inv = s.sdk.getInventory();
    const dose = antidotes.find(d => countById(inv, d.id));
    const potion = inv.find(i => i.id === dose?.id);
    const drink = potion?.optionsWithIndex.find(o => /^drink$/i.test(o.text));
    if (!dose || !potion || !drink) throw Error('Slayer needs antipoison');
    if (!(await s.sdk.sendUseItem(potion.slot, drink.opIndex)).success ||
        !await waitUntil(s, () => s.sdk.getInventory().some(i => i.slot === potion.slot && i.id === dose.next), { timeoutTicks: 6 })) {
        // A level-up box or an eat on the same tick can refuse the drink.
        if (tries > 1) return antipoison(s, tries - 1);
        throw Error('Slayer antipoison dose unconfirmed');
    }
    const drankAt = s.tick();
    const expires = drankAt + dose.duration;
    // consume_effects.rs2 runs inv_setslot then p_delay(2) on drankAt, blocking inputs through drankAt + 2.
    const delay = drankAt + 3 - s.tick();
    if (delay > 0) await waitTicks(s, delay);
    return expires;
}

type BankRequest = { id: number; amount: number };
/** With a function, `reqs` picks from the open bank: a run that resumed at its camp has no view of it. */
async function withdrawFromNearestBank(
    s: Session,
    walk: Walk,
    stop: () => boolean,
    reqs: readonly BankRequest[] | ((bank: Stock) => readonly BankRequest[]),
    label: string,
    /** Deposits what the requests need the room of. */
    room?: () => Promise<unknown>,
): Promise<boolean> {
    if (typeof reqs !== 'function' && !reqs.length && !room) return true;
    await leaveCamp(s, walk, stop);
    const p = s.sdk.getState()?.player;
    if (!p) throw Error(label + ' bank start unknown');
    if (!s.sdk.getState()?.bank.isOpen) await walk(slayerBank(p, () => accountOf(s)), 4);
    if (!(await ensureBankOpen(s, { requireObservation: true, stop })).ok || stop()) return false;
    try {
        await room?.();
        const wanted = typeof reqs === 'function' ? reqs(s.bankView?.() ?? []) : reqs;
        return !wanted.length || (await withdrawFastOrBot(s, [...wanted])).ok;
    } finally { if (s.sdk.getState()?.bank.isOpen) await s.bot.closeBank(); }
}

/** The Hitpoints that the next row starts with, at the least. */
const HAND_OVER_HP = 60;
/** Ends the run outside the camp, with no poison and HAND_OVER_HP. On foot the way out of the Taverley chambers passes the poison
 *  spiders after the last dose: a run ended poisoned at 31 HP with no food, and the quest after it failed (hosted run
 *  51706275123 seed 8). A teleport passes no spider. Else one bank stop gives the antidote and the food.
 *  Case extra:slayer-hand-over-poison. */
export async function slayerHandOver(s: Session, walk: Walk, stop: () => boolean, poison: PoisonState,
    deps: { leave?: typeof leaveCamp; withdraw?: typeof withdrawFromNearestBank; eat?: typeof eatBeforeWalk } = {}): Promise<void> {
    const player = () => s.sdk.getState()?.player, hp = () => player()?.hp ?? 0, pack = () => s.sdk.getInventory();
    const fit = async () => {
        await maybeCurePoison(s, poison);
        return !poison.poisoned && (hp() >= HAND_OVER_HP || await (deps.eat ?? eatBeforeWalk)(s, HAND_OVER_HP - 1, stop));
    };
    const p = player(), from = hp(), since = s.tick();
    const inside = !!p && (p.worldZ > 6400 || inZanarisRealm(p) || inSlayerTowerUpper(p));
    const teleport = inside && canCastCamelot(pack(), s.sdk.getSkill('Magic')?.level ?? 1);
    if (teleport) await walk(SEERS_BANK, 4);
    else await (deps.leave ?? leaveCamp)(s, walk, stop);
    let ok = await fit(), taken: BankRequest[] = [];
    if (!ok && !stop()) {
        await (deps.withdraw ?? withdrawFromNearestBank)(s, walk, stop, bank => {
            const antidote = poison.poisoned ? antidoteWithdrawals(pack(), bank, 1, 1) : [];
            return taken = [...antidote, ...dagannothFood([...pack(), ...antidote.map(r => ({ id: r.id, count: r.amount }))], bank, 0, Math.max(0, 99 - hp()))];
        }, 'Slayer hand-over');
        ok = await fit();
    }
    console.log('SLAYER_HAND_OVER ' + JSON.stringify({ ok, teleport, ticks: s.tick() - since, hp: [from, hp()], poisoned: poison.poisoned, taken }));
}

const LOST_VICTIM_SKIP_TICKS = 50;
/** A chased NPC that left the view before any hit. One that was hit may be dead, and its Slayer credit still comes. */
export const lostUnhitVictim = (o: { canPull: boolean; active: boolean; target: boolean; hit: boolean }): boolean =>
    o.canPull && !o.active && !o.target && !o.hit;

/** The longest way to a target is 30 tiles, which a walk takes in 30 ticks. */
const CHASE_TICKS = 40;
/** A chase that brought neither a hit nor a tile beside the target. Our own steps count as progress for shouldDropStalledSlayerTarget. */
export const chaseEnded = (o: { now: number; victimSince: number; hit: boolean; beside: boolean }): boolean =>
    !o.hit && !o.beside && o.now - o.victimSince >= CHASE_TICKS;
/** The walk to the next fight belongs to the killing swing. A target that only left the view is no kill: this walk brought it back into
 *  view, the next click took it out again, and that went on for 84 ticks beside other dwarves (hosted run 52697452811, seed 14). */
export const killWalkDue = (o: { canPull: boolean; hit: boolean; lastKill: boolean; bone: boolean }): boolean =>
    !o.canPull && o.hit && !o.lastKill && !o.bone;

/** Poisons an unpoisoned dragon dagger with an owned weapon poison and wields it again: 4 damage each 30 ticks on the target. */
async function poisonDragonDagger(s: Session, stop: () => boolean): Promise<boolean> {
    const held = (id: number) => countById(s.sdk.getInventory(), id);
    if (!held(WEAPON_POISON) || stop()) return false;
    const wielded = s.sdk.getEquipment().find(i => i.id === DRAGON_DAGGER);
    if (wielded) {
        if (s.sdk.getInventory().length >= 28 || !(await s.bot.unequipItem(wielded)).success) return false;
        await waitUntil(s, () => held(DRAGON_DAGGER) > 0, { timeoutTicks: 5 });
    }
    const slots = daggerPoisonSlots(s.sdk.getInventory());
    if (slots) {
        await s.sdk.sendUseItemOnItem(slots.poison, slots.dagger);
        await waitUntil(s, () => held(DRAGON_DAGGER_P) > 0, { timeoutTicks: 5 });
    }
    const dagger = held(DRAGON_DAGGER_P) ? DRAGON_DAGGER_P : DRAGON_DAGGER;
    if (!held(dagger)) return false;
    await equipBatchFastOrBot(s, [dagger], { stop });
    return dagger === DRAGON_DAGGER_P;
}

/** Coins that the bank stop before the dagger takes: its price and the pack coins of the tasks after it. With the price alone
 *  the pack kept 500 of 25,000 coins, and FastHaggis skipped 62 basilisks for a shield of 5,000. */
export const daggerCoins = (held: number, banked: number): number => Math.max(0, Math.min(banked, DRAGON_DAGGER_COINS + SLAYER_PACK_COINS - held));

/** Takes the staff, the diamond, the poison and the coins of the dagger, and cuts an uncut diamond. True when the pack holds what
 *  the market asks for. */
async function packDragonDagger(s: Session, walk: Walk, stop: () => boolean, extra: readonly { id: number; amount: number }[] = []): Promise<boolean> {
    const held = (id: number) => countById(s.sdk.getInventory(), id);
    const worn = (id: number) => s.sdk.getEquipment().some(i => i.id === id);
    const reqs = extra.filter(r => !held(r.id));
    if (!held(DRAMEN_STAFF) && !worn(DRAMEN_STAFF)) reqs.push({ id: DRAMEN_STAFF, amount: 1 });
    const gem = marketDiamond(id => held(id) + countById(s.bankView?.() ?? [], id), s.sdk.getSkill('Crafting')?.level ?? 1) ?? [DIAMOND];
    for (const id of gem) if (!held(id) && !reqs.some(r => r.id === id)) reqs.push({ id, amount: 1 });
    if (!held(WEAPON_POISON) && countById(s.bankView?.() ?? [], WEAPON_POISON) > 0) reqs.push({ id: WEAPON_POISON, amount: 1 });
    // Enough coins for the dagger in the pack need no bank stop.
    const coins = held(995) >= DRAGON_DAGGER_COINS && !reqs.length ? 0 : daggerCoins(held(995), countById(s.bankView?.() ?? [], 995));
    if (coins > 0) reqs.push({ id: 995, amount: coins });
    if (reqs.length && !(await withdrawFromNearestBank(s, walk, stop, reqs, 'Slayer Dragon dagger'))) return false;
    if (!stop()) await joinItems(s, CHISEL, UNCUT_DIAMOND, DIAMOND);
    return (held(DRAMEN_STAFF) > 0 || worn(DRAMEN_STAFF)) && held(DIAMOND) > 0 && held(995) >= 30_060;
}

async function buyDragonDagger(s: Session, walk: Walk, stop: () => boolean): Promise<boolean> {
    const profile = PROFILES.jukat_dagger!;
    const realm = profile.realm!;
    const oldWeapon = s.sdk.getEquipment().find(i => i.slot === 3)?.id;
    if (!(await packDragonDagger(s, walk, stop))) return false;
    const p = () => s.sdk.getState()?.player;
    let bought = false;
    try {
        if ((!p() || !inZanarisRealm(p()!)) && !(await enterZanaris(s, walk, stop))) return false;
        if (!p() || !inZanarisRealm(p()!) || stop()) return false;
        if (p()!.worldX < realm.toll.x) {
            await walkLocal(s, { x: realm.toll.stand.x, z: realm.toll.stand.z, level: 0 }, 0, stop, 120);
            const passed = await talkThroughLoc(s, realm.toll, realm.toll.say, () => (p()?.worldX ?? 0) >= realm.toll.x, stop, 60);
            if (!passed || stop()) return false;
        }
        await walkLocal(s, { x: profile.npcSpot.x, z: profile.npcSpot.z, level: 0 }, 3, stop, 120);
        if (stop() || !(await openShopAgain(s, profile.npc, stop)).success) return false;
        try {
            const item = s.sdk.getState()?.shop.shopItems.find(i => i.id === DRAGON_DAGGER);
            const cash = countById(s.sdk.getInventory(), 995);
            if (!stop() && item && item.count >= 1 && item.buyPrice > 0 && item.buyPrice <= cash - 60 && s.sdk.getInventory().length < 28) {
                await s.bot.buyFromShop(item, 1);
                bought = await waitUntil(s, () => countById(s.sdk.getInventory(), DRAGON_DAGGER) > 0, { timeoutTicks: 8 });
            }
        } finally { await s.bot.closeShop(); }
        if (bought && !stop()) {
            if (!await poisonDragonDagger(s, stop) && countById(s.sdk.getInventory(), DRAGON_DAGGER) > 0) {
                await equipBatchFastOrBot(s, [DRAGON_DAGGER], { stop });
            }
        }
        return bought;
    } finally {
        if (!bought && oldWeapon && oldWeapon !== DRAMEN_STAFF && countById(s.sdk.getInventory(), oldWeapon) > 0 && !stop()) {
            await equipBatchFastOrBot(s, [oldWeapon], { stop }).catch(() => undefined);
        }
        const cur = p();
        if (cur && inZanarisRealm(cur) && !canTeleportOutOfMorytania(s.sdk.getInventory(), s.sdk.getSkill('Magic')?.level ?? 1) && !stop()) {
            await leaveZanaris(s, stop).catch(() => undefined);
        }
    }
}

async function buyRuneSword(s: Session, walk: Walk, stop: () => boolean): Promise<boolean> {
    const needCoins = Math.max(0, 21_000 - countById(s.sdk.getInventory(), 995));
    if (needCoins > 0 && !(await withdrawFromNearestBank(s, walk, stop, [{ id: 995, amount: needCoins }], 'Slayer Rune sword'))) return false;
    if (countById(s.sdk.getInventory(), 995) < 20_860 || s.sdk.getInventory().length >= 28) return false;
    const p = () => s.sdk.getState()?.player;
    await leaveCamp(s, walk, stop, false, true);
    await walk(CHAMP_GUILD_OUTSIDE, 1);
    if ((p()?.worldZ ?? 9999) > 3362) {
        await clickLocUntil(s, CHAMP_GUILD_DOOR, () => (p()?.worldZ ?? 9999) <= 3362, stop, 'Champions Guild enter');
    }
    if ((p()?.level ?? 0) === 0) {
        await walkLocal(s, { x: 3189, z: 3358, level: 0 }, 1, stop, 40);
        await clickLocUntil(s, CHAMP_GUILD_STAIRS_UP, () => (p()?.level ?? 0) === 1, stop, 'Champions Guild stairs up');
    }
    await walkLocal(s, { x: 3191, z: 3351, level: 1 }, 2, stop, 40);
    let bought = false;
    if (!stop() && (await openShopAgain(s, /^scavvo$/i, stop)).success) {
        try {
            const item = s.sdk.getState()?.shop.shopItems.find(i => i.id === RUNE_SWORD);
            const cash = countById(s.sdk.getInventory(), 995);
            if (!stop() && item && item.count >= 1 && item.buyPrice > 0 && item.buyPrice <= cash - 60 && s.sdk.getInventory().length < 28) {
                await s.bot.buyFromShop(item, 1);
                bought = await waitUntil(s, () => countById(s.sdk.getInventory(), RUNE_SWORD) > 0, { timeoutTicks: 8 });
            }
        } finally { await s.bot.closeShop(); }
    }
    if (bought && !stop()) await equipBatchFastOrBot(s, [RUNE_SWORD], { stop });
    if ((p()?.level ?? 0) === 1 && !canTeleportOutOfMorytania(s.sdk.getInventory(), s.sdk.getSkill('Magic')?.level ?? 1) && !stop()) {
        await walkLocal(s, { x: 3188, z: 3354, level: 1 }, 1, stop, 40);
        await clickLocUntil(s, CHAMP_GUILD_STAIRS_DOWN, () => (p()?.level ?? 1) === 0, stop, 'Champions Guild stairs down');
        await walkLocal(s, { x: 3191, z: 3362, level: 0 }, 1, stop, 40);
        await clickLocUntil(s, CHAMP_GUILD_DOOR, () => (p()?.worldZ ?? 0) >= 3363, stop, 'Champions Guild exit');
    }
    return bought;
}

const questPointsOf = (s: Session): number =>
    (s.client as { varServ?: Record<number, number> } | undefined)?.varServ?.[101] ?? accountOf(s)?.varps?.qp ?? 0;

function weaponUpgradeOf(s: Session, remainingXp: number): SlayerWeaponUpgrade {
    const eq = s.sdk.getEquipment(), inv = s.sdk.getInventory(), bank = s.bankView?.() ?? [];
    return chooseSlayerWeaponUpgrade({
        weaponId: eq.find(i => i.slot === 3)?.id, remainingXp, totalCoins: countById(inv, 995) + countById(bank, 995),
        ownedIds: new Set([...eq, ...inv, ...bank].map(i => i.id)),
        attackLevel: s.sdk.getSkill('Attack')?.baseLevel ?? 1, craftingLevel: s.sdk.getSkill('Crafting')?.level ?? 1, questPoints: questPointsOf(s),
        hasLostCity: (questFlags(s.client) ?? []).some(f => /lost city|zanaris/i.test(f.name) && f.state === 'complete'),
    });
}

async function maybeUpgradeWeapon(s: Session, upgrade: SlayerWeaponUpgrade, walk: Walk, stop: () => boolean) {
    if (!upgrade) return;
    const inv = s.sdk.getInventory();
    const attackLevel = s.sdk.getSkill('Attack')?.baseLevel ?? 1, questPoints = questPointsOf(s);
    if (upgrade === 'dragon_dagger') {
        if (await buyDragonDagger(s, walk, stop)) return;
        // Fallback to Rune sword if Jakut stock/entry was unavailable.
        if (attackLevel >= 40 && questPoints >= 32 && countById(s.sdk.getInventory(), 995) + countById(s.bankView?.() ?? [], 995) >= 22_000) {
            await buyRuneSword(s, walk, stop);
        }
        return;
    }
    if (upgrade === 'rune_sword') {
        await buyRuneSword(s, walk, stop);
        return;
    }
    if (countById(inv, 995) < 2_140 || inv.length >= 28) return;
    await leaveCamp(s, walk, stop);
    await walk(VARROCK_SWORDS, 3);
    if (stop() || !(await openShopAgain(s, /^Shop (?:keeper|assistant)$/i, stop)).success) return;
    try {
        const item = s.sdk.getState()?.shop.shopItems.find(i => i.id === ADAMANT_SWORD);
        const cash = countById(s.sdk.getInventory(), 995);
        if (stop() || !item || item.count < 1 || item.buyPrice <= 0 || item.buyPrice > cash - 60) return;
        await s.bot.buyFromShop(item, 1);
        await waitUntil(s, () => countById(s.sdk.getInventory(), ADAMANT_SWORD) > 0, { timeoutTicks: 8 });
    } finally { await s.bot.closeShop(); }
    if (!stop() && countById(s.sdk.getInventory(), ADAMANT_SWORD) > 0) {
        await equipBatchFastOrBot(s, [ADAMANT_SWORD], { stop });
    }
}

const PICKAXE_IDS = [1275, 1271, 1273, 1269, 1267, 1265] as const;

/** The coins that a ruby leaves for the runes and fares of the grind. */
const RUBY_COINS_LEFT = 1_000;

/** Buys the ball of wool, and on the way the ruby of the better amulet when the merchant has it. */
async function buyAmuletParts(s: Session, walk: Walk, stop: () => boolean, ruby: boolean): Promise<void> {
    const held = (id: number) => countById(s.sdk.getInventory(), id);
    const buy = async (npc: RegExp, at: { x: number; z: number; level: number }, id: number, coinsLeft: number) => {
        await walk(at, 2);
        if (stop() || !(await openShopAgain(s, npc, stop)).success) return;
        try {
            const item = s.sdk.getState()?.shop.shopItems.find(i => i.id === id);
            if (stop() || !item || item.count < 1 || item.buyPrice <= 0 || item.buyPrice > held(995) - coinsLeft) return;
            await s.bot.buyFromShop(item, 1);
            await waitUntil(s, () => held(id) > 0, { timeoutTicks: 8 });
        } finally { await s.bot.closeShop(); }
    };
    const from = s.tick();
    let why: string | undefined;
    try {
        await leaveCamp(s, walk, stop);
        if (ruby) await buy(ARDOUGNE_GEM_MERCHANT_NPC, ARDOUGNE_GEM_MERCHANT, RUBY, RUBY_COINS_LEFT);
        await buy(AEMAD_NPC, AEMAD_SHOP, BALL_OF_WOOL, 0);
    } catch (e) { why = e instanceof Error ? e.message : String(e); }
    console.log('SLAYER_AMULET_PARTS ' + JSON.stringify({ looked: ruby, ruby: held(RUBY), wool: held(BALL_OF_WOOL), ticks: s.tick() - from, ...(why ? { why } : {}) }));
}

/** Makes and wears a better neck item when the rest of the grind pays for the trip. A failed trip costs its ticks and no more. */
/** The slots over 28 at the fullest moment of the amulet trip. The mould that the trip buys and the ore that it mines come on top of
 *  the kit. The wool, the bar and the finished amulet each replace an item. Case extra:slayer-amulet-full-pack. */
export const amuletPackOver = (pack: number, kit: number, plan: { goldBar: boolean; mould: boolean }): number =>
    pack + kit + (plan.mould ? 0 : 1) + (plan.goldBar ? 0 : 1) - 28;

async function maybeMakeAmulet(s: Session, remainingXp: number, walk: Walk, stop: () => boolean): Promise<boolean> {
    const pack = () => s.sdk.getInventory();
    const count = (id: number) => countById(pack(), id) + countById(s.bankView?.() ?? [], id) + (s.sdk.getEquipment().some(e => e.id === id) ? 1 : 0);
    const level = (k: string) => s.sdk.getSkill(k)?.baseLevel ?? 1;
    const flags = questFlags(s.client) ?? [];
    const done = (name: string) => flags.some(f => f.name === name && f.state === 'complete');
    const pickaxe = PICKAXE_IDS.find(id => count(id) > 0);
    const stock = () => ({
        craftingLevel: level('Crafting'), magicLevel: level('Magic'), runecraftLevel: level('Runecraft'), cosmics: count(COSMIC_RUNE),
        goldBars: count(GOLD_BAR), amuletMoulds: count(AMULET_MOULD), ballsOfWool: count(BALL_OF_WOOL), shears: count(SHEARS),
        // A mined ore has to become a bar: gold takes Smithing 40.
        hasPickaxe: pickaxe !== undefined && level('Smithing') >= 40,
        legendsDone: done('Legends Quest'), watchtowerDone: done('Watch Tower'), familyCrestDone: done('Family Crest'),
    });
    const onShelf = !ardougneRubyGone(s.name ? lastArdougneRubyOpen(s.name) : undefined, shelfClock());
    const ruby = onShelf && wantsRuby({ remainingXp, count, stock: stock() });
    if (!stop() && pack().length <= 26 && (ruby || wantsAmuletParts({ remainingXp, count, stock: stock() }))) {
        if (ruby && countById(pack(), 995) < RUBY_COINS + RUBY_COINS_LEFT) await fillPurse(s, walk, stop, true);
        await buyAmuletParts(s, walk, stop, onShelf && count(RUBY) + count(amuletSpec('amulet_of_strength').uncut) === 0);
    }
    const plan = chooseSlayerAmulet({ remainingXp, count, stock: stock() });
    if (!plan || stop()) return false;
    const spec = amuletSpec(plan.kind), from = s.tick();
    // The law, air and earth runes of the walks come from the same stacks, so the pack takes 5 element runes over the spell.
    const kit: [number, number][] = [[count(spec.gem) > 0 ? spec.gem : spec.uncut, 1], ...(count(spec.gem) > 0 ? [] : [[CHISEL, 1] as [number, number]]),
        [COSMIC_RUNE, 1], [spec.rune, spec.runes + 5], [plan.wool ? BALL_OF_WOOL : SHEARS, 1],
        ...(plan.mould ? [[AMULET_MOULD, 1] as [number, number]] : []), plan.goldBar ? [GOLD_BAR, 1] : [pickaxe!, 1]];
    const reqs = kit.map(([id, n]) => ({ id, amount: Math.min(n, count(id)) - countById(pack(), id) })).filter(r => r.amount > 0);
    // The bank visit before the next task gives the meals back.
    const over = amuletPackOver(pack().length, reqs.length, plan), meals = pack().filter(i => PLAIN_FOOD.includes(i.id)).length;
    if (over > meals) {
        console.log('SLAYER_AMULET ' + JSON.stringify({ ...plan, made: false, why: 'pack ' + pack().length + ' + ' + reqs.length }));
        return false;
    }
    let made = false, why: string | undefined;
    try {
        const room = over > 0 ? () => depositPack(s, i => !PLAIN_FOOD.includes(i.id)) : undefined;
        if (!(await withdrawFromNearestBank(s, walk, stop, reqs, 'Slayer amulet', room))) throw Error('withdrawal failed');
        made = await runAmuletTrip(s, plan.kind, to => walk(to, 1), s.tick() + 900);
        if (made) await equipBatchFastOrBot(s, [spec.product], { stop });
    } catch (e) {
        why = e instanceof Error ? e.message : String(e);
        if (s.sdk.getState()?.shop?.isOpen) await s.bot.closeShop();
    }
    console.log('SLAYER_AMULET ' + JSON.stringify({ ...plan, made, ticks: s.tick() - from, ...(why ? { why } : {}) }));
    return true;
}

// The rub of a games necklace lands 47 tiles from Turael, and the Falador Teleport 180. A whole row of 1.0 million Slayer XP
// skips 5 to 15 tasks, and the necklace holds 8 charges.
const NECKLACE_TICKS_PER_SKIP = 50, NECKLACE_XP_PER_SKIP = 130_000, NECKLACE_CHARGES = 8;
/** Crafting level for sapphire_necklace (jewellery.struct:44) and Magic level for enchant_lvl1 (magic_spells.dbrow:10). */
export const GAMES_NECKLACE_CRAFT_LEVEL = 22, GAMES_NECKLACE_MAGIC_LEVEL = 7;
/** Ticks that the necklace adds to the way to Chaeldar, by the parts that the bank lacks. */
const NECKLACE_COST = { parts: 14, gem: 38, bar: 28, mould: 30 } as const;
const HERQUIN = { x: 2945, z: 3335, level: 0 }, FALADOR_FURNACE = { x: 2974, z: 3369, level: 0 };
/** The gold bar in the vault under Varrock West Bank (m49_153.jm2). A spell passes the gate north of it (blockrange=no). */
const VAULT_BAR = { x: 3192, z: 9822 }, VAULT_GATE = { x: 3192, z: 9826, level: 0 };
export const holdsGamesNecklace = (items: Stock): boolean => GAMES_NECKLACE_IDS.some(id => countById(items, id) > 0);

export interface NecklacePlan {
    gem: 'bank' | 'shop';
    bar: 'bank' | 'vault';
    mould?: 'bank' | 'shop';
    count?: 1 | 2;
    extraVaultBar?: boolean;
    /** The bank stop before it takes these. */
    parts: { id: number; amount: number }[];
    ticks: number;
}

/** The parts of one or two games necklaces when their charges pay for them. No wool is required (jewellery.rs2:84).
 *  When `buyMould` is enabled (high Slayer stage), Dommik sells the necklace mould near Al Kharid furnace. */
export function planGamesNecklace(o: {
    remainingXp: number;
    crafting: number;
    magic: number;
    count: (id: number) => number;
    buyMould?: boolean;
    coins?: number;
    highStage?: boolean;
}): NecklacePlan | null {
    const { count } = o, spec = amuletSpec('games_necklace');
    const minCraft = Math.max(GAMES_NECKLACE_CRAFT_LEVEL, spec.craftLevel);
    if (GAMES_NECKLACE_IDS.some(id => count(id) > 0) || o.crafting < minCraft || count(COSMIC_RUNE) < 1) return null;
    const hasMould = count(NECKLACE_MOULD) >= 1;
    if (!hasMould && (!o.buyMould || (o.coins ?? 0) < 50)) return null;
    const mould: 'bank' | 'shop' = hasMould ? 'bank' : 'shop';
    const cutCount = count(spec.gem), uncutCount = count(CHISEL) > 0 ? count(spec.uncut) : 0;
    const ownedGems = cutCount + uncutCount;
    const gem: 'bank' | 'shop' = ownedGems > 0 ? 'bank' : 'shop';
    const ownedBars = count(GOLD_BAR);
    const bar: 'bank' | 'vault' = ownedBars > 0 ? 'bank' : 'vault';
    const minMagic = o.buyMould ? (bar === 'vault' ? 33 : GAMES_NECKLACE_MAGIC_LEVEL) : 37;
    if (o.magic < minMagic) return null;
    if (!o.buyMould && (count(563) < 12 || count(556) < 40 || count(555) < 8)) return null;
    if (o.buyMould && (count(555) < 1 || (bar === 'vault' && (count(563) < 2 || count(556) < 4)))) return null;
    let targetCount: 1 | 2 = 1;
    let extraVaultBar = false;
    if (o.highStage && o.remainingXp >= 300_000 && count(COSMIC_RUNE) >= 2 && ownedGems >= 2 && count(555) >= 2) {
        if (ownedBars >= 2) {
            targetCount = 2;
        } else if (ownedBars === 1 && o.magic >= 33 && count(563) >= 15 && count(556) >= 45) {
            targetCount = 2;
            extraVaultBar = true;
        }
    }
    const ticks = NECKLACE_COST.parts
        + (mould === 'shop' ? NECKLACE_COST.mould : 0)
        + (gem === 'shop' ? NECKLACE_COST.gem : 0)
        + (bar === 'vault' || extraVaultBar ? NECKLACE_COST.bar : 0);
    const maxCharges = NECKLACE_CHARGES * targetCount;
    const expectedSkips = Math.min(maxCharges, o.remainingXp / (o.highStage ? 60_000 : NECKLACE_XP_PER_SKIP));
    if (expectedSkips * NECKLACE_TICKS_PER_SKIP < 1.5 * ticks) return null;
    const parts: { id: number; amount: number }[] = [];
    if (mould === 'bank') parts.push({ id: NECKLACE_MOULD, amount: 1 });
    parts.push({ id: COSMIC_RUNE, amount: targetCount });
    if (bar === 'bank') parts.push({ id: GOLD_BAR, amount: extraVaultBar ? 1 : targetCount });
    if (gem === 'bank') {
        const takeCut = Math.min(targetCount, cutCount);
        const takeUncut = Math.max(0, targetCount - takeCut);
        if (takeCut > 0) parts.push({ id: spec.gem, amount: takeCut });
        if (takeUncut > 0) parts.push({ id: spec.uncut, amount: takeUncut });
        if (takeUncut > 0 || (cutCount === 0 && count(CHISEL) > 0)) parts.push({ id: CHISEL, amount: 1 });
    } else if (count(CHISEL) > 0) {
        parts.push({ id: CHISEL, amount: 1 });
    }
    return {
        gem,
        bar,
        ...(mould === 'shop' ? { mould } : {}),
        ...(targetCount > 1 ? { count: targetCount } : {}),
        ...(extraVaultBar ? { extraVaultBar } : {}),
        parts,
        ticks,
    };
}

async function grabVaultGoldBar(s: Session, walk: Walk, stop: () => boolean): Promise<boolean> {
    const before = countById(s.sdk.getInventory(), GOLD_BAR);
    await walk(VAULT_GATE, 0);
    const lies = () => (s.sdk.getState()?.groundItems ?? []).some(i => i.id === GOLD_BAR && i.x === VAULT_BAR.x && i.z === VAULT_BAR.z);
    if (!await waitUntil(s, lies, { timeoutTicks: 4 })) return false;
    // The walk can click the gate as its last step. The gate holds the player for some ticks and drops the first cast.
    for (let cast = 0; cast < 3 && countById(s.sdk.getInventory(), GOLD_BAR) <= before && lies() && !stop(); cast++) {
        await waitUntil(s, st => !st.player?.delayed, { timeoutTicks: 5 });
        await s.sdk.sendSpellOnGroundItem(VAULT_BAR.x, VAULT_BAR.z, GOLD_BAR, componentId('magic:telekinetic_grab'));
        await waitUntil(s, () => countById(s.sdk.getInventory(), GOLD_BAR) > before, { timeoutTicks: 8 });
    }
    await waitUntil(s, st => !st.player?.delayed, { timeoutTicks: 3 });
    return countById(s.sdk.getInventory(), GOLD_BAR) > before;
}

/** Makes one or two games necklaces on the way to Chaeldar. Never loops; logs MILESTONE on completion or failure. */
async function makeGamesNecklace(s: Session, plan: NecklacePlan, walk: Walk, stop: () => boolean): Promise<boolean> {
    const spec = amuletSpec('games_necklace'), from = s.tick();
    const held = (id: number) => countById(s.sdk.getInventory(), id);
    const targetCount = plan.count ?? 1;
    let made = 0, why: string | undefined;
    try {
        const missing = plan.parts
            .map(r => ({ id: r.id, amount: Math.max(0, r.amount - held(r.id)) }))
            .filter(r => r.amount > 0);
        if (held(spec.rune) < targetCount && countById(s.bankView?.() ?? [], spec.rune) > 0) {
            missing.push({ id: spec.rune, amount: targetCount - held(spec.rune) });
        }
        const slotsNeeded = missing.reduce((n, r) => n + (r.id === COSMIC_RUNE || r.id === spec.rune ? (held(r.id) === 0 ? 1 : 0) : r.amount), 0)
            + (plan.mould === 'shop' && !held(NECKLACE_MOULD) ? 1 : 0)
            + (plan.bar === 'vault' || plan.extraVaultBar ? 1 : 0);
        if (s.sdk.getInventory().length + slotsNeeded > 27) throw Error('pack ' + s.sdk.getInventory().length + '+' + slotsNeeded);
        if (missing.length && !(await withdrawFromNearestBank(s, walk, stop, missing, 'Slayer games necklace'))) throw Error('withdrawal failed');
        if (plan.gem === 'shop') {
            await walk(HERQUIN, 3);
            if (!(await openShopAgain(s, /^Herquin$/i, stop)).success) throw Error('gem shop closed');
            const shelf = s.sdk.getState()?.shop.shopItems ?? [];
            const gem = [spec.gem, ...(held(CHISEL) ? [spec.uncut] : [])].map(id => shelf.find(i => i.id === id && i.count > 0)).find(Boolean);
            if (!gem) throw Error('no sapphire on the shelf');
            await s.bot.buyFromShop(gem, 1);
            await waitUntil(s, () => held(gem.id) > 0, { timeoutTicks: 8 });
            await s.bot.closeShop();
        }
        if (plan.bar === 'vault') {
            if (!(await grabVaultGoldBar(s, walk, stop))) throw Error('no gold bar from the vault');
        } else if (plan.extraVaultBar) {
            try {
                await grabVaultGoldBar(s, walk, stop);
            } catch (e) {
                if (stop()) throw e;
            }
        }
        if (plan.mould === 'shop' && !held(NECKLACE_MOULD)) {
            await leaveCamp(s, walk, stop, false, true);
            await walk(DOMMIK_SHOP, 2);
            await buyFromDommik(s, [{ id: NECKLACE_MOULD, label: 'necklace mould' }]);
            if (!held(NECKLACE_MOULD)) throw Error('necklace mould purchase failed');
        }
        await walk(plan.mould === 'shop' ? AL_KHARID_FURNACE : FALADOR_FURNACE, 1);
        const craftable = Math.min(targetCount, held(GOLD_BAR), held(COSMIC_RUNE), held(spec.gem) + (held(CHISEL) ? held(spec.uncut) : 0));
        if (craftable <= 1 && held(spec.product) === 0) {
            if (await makeAmuletAtFurnace(s, 'games_necklace', s.tick() + 40)) made = 1;
        } else {
            for (let i = 0; i < craftable && !stop(); i++) {
                if (held(spec.gem) === 0 && held(spec.uncut) > 0) await joinItems(s, CHISEL, spec.uncut, spec.gem);
                if (held(spec.moulded) === 0 && held(GOLD_BAR) > 0 && held(spec.gem) > 0) {
                    const bar = s.sdk.getInventory().find(x => x.id === GOLD_BAR);
                    const furnace = s.sdk.findNearbyLoc(/furnace/i);
                    if (!bar || !furnace) throw Error('no gold bar or furnace for games necklace');
                    const beforeMould = held(spec.moulded);
                    await s.sdk.sendUseItemOnLoc(bar.slot, furnace.x, furnace.z, furnace.id);
                    await waitUntil(s, () => stop() || !!s.sdk.getState()?.interface?.isOpen, { timeoutTicks: 8 });
                    const menu = amuletMenu('games_necklace');
                    await s.sdk.sendClickComponentWithOption(componentId(menu.component), menu.option!, menu.slot!);
                    await waitUntil(s, () => stop() || held(spec.moulded) > beforeMould, { timeoutTicks: 8 });
                }
                const beforeProd = held(spec.product);
                for (let attempt = 0; attempt < 3 && held(spec.product) === beforeProd && !stop(); attempt++) {
                    if (held(COSMIC_RUNE) < 1 || held(spec.rune) < spec.runes) break;
                    if (s.sdk.getDialog()?.isOpen) await s.sdk.sendClickDialog(0);
                    const neck = s.sdk.getInventory().find(x => x.id === spec.strung);
                    if (!neck) break;
                    await s.direct?.({ type: 'spellOnItem', slot: neck.slot, spellComponent: componentId(spec.spell), reason: 'SDK' });
                    await waitUntil(s, () => stop() || held(spec.product) > beforeProd, { timeoutTicks: 6 });
                }
                if (held(spec.product) > beforeProd) {
                    made++;
                    await waitTicks(s, 1);
                    await waitUntil(s, st => stop() || !st.player?.delayed, { timeoutTicks: 2 });
                }
            }
        }
    } catch (e) {
        if (stop()) throw e;
        why = e instanceof Error ? e.message : String(e);
        if (s.sdk.getState()?.shop?.isOpen) await s.bot.closeShop();
    }
    const mould = s.sdk.getInventory().find(i => i.id === NECKLACE_MOULD);
    if (made > 0 && mould) await s.sdk.sendDropItem(mould.slot);
    console.log('SLAYER_NECKLACE ' + JSON.stringify({ gem: plan.gem, bar: plan.bar, mould: plan.mould ?? 'bank', target: targetCount, planned: plan.ticks, made, ticks: s.tick() - from, ...(why ? { why } : {}) }));
    console.log('MILESTONE slayer necklace ok=' + (made > 0) + ' made=' + made + ' target=' + targetCount + ' mould=' + (plan.mould ?? 'bank') + ' ticks=' + (s.tick() - from) + (why ? ' why=' + why : ''));
    return made > 0;
}

/** Beside the Magic Guild store, where the sale of the row's spare gear ends (spare-alch.ts). */
export function atGuildStore(p: { worldX: number; worldZ: number; level: number } | null | undefined): boolean {
    const at = PROFILES.magic_guild!.npcSpot!;
    return !!p && p.level === at.level && Math.max(Math.abs(p.worldX - at.x), Math.abs(p.worldZ - at.z)) <= 10;
}

/** Air/Water rune top-up so banked and looted Law runes fund cross-map teleports across the full 1-99 grind: from Aubury, or
 *  from the Magic Guild store when the account stands there. `keep` coins stay for the weapon bought after it. */
async function maybeBuyTeleportRunes(s: Session, remainingXp: number, walk: Walk, stop: () => boolean, keep = 0): Promise<boolean> {
    const inv = s.sdk.getInventory();
    const eq = s.sdk.getEquipment();
    const bank = s.bankView?.() ?? [];
    const magic = s.sdk.getSkill('Magic')?.level ?? 1;
    const owned = (id: number) => countById(inv, id) + countById(bank, id);
    const ownsMirror = eq.some(i => i.id === MIRROR_SHIELD) || owned(MIRROR_SHIELD) > 0;
    const plan = shouldBuyTeleportRunes(remainingXp, magic, owned(563), owned(556), owned(555), owned(995) - keep, owned(557));
    if (!plan || countById(inv, 995) < 1_500) return false;
    const minReserve = runeCoinFloor(ownsMirror, keep, countById(bank, 995), owned(556));
    if (countById(inv, 995) <= minReserve + 200) return false;
    const extraSlots = (plan.air > 0 && countById(inv, 556) === 0 ? 1 : 0) + (plan.water > 0 && countById(inv, 555) === 0 ? 1 : 0) + (plan.earth && countById(inv, 557) === 0 ? 1 : 0);
    if (inv.length + extraSlots > 28) return false;
    const inGuild = atGuildStore(s.sdk.getState()?.player);
    if (!inGuild) {
        await leaveCamp(s, walk, stop);
        await walk(AUBURY_RUNES, 3);
    }
    if (stop() || !(await openShopAgain(s, inGuild ? PROFILES.magic_guild!.npc : /^Aubury$/i, stop)).success) return false;
    let bought = false;
    try {
        for (const [id, want] of [[557, plan.earth ?? 0], [555, plan.water], [556, plan.air]] as const) {
            if (want <= 0 || stop()) continue;
            const item = s.sdk.getState()?.shop.shopItems.find(i => i.id === id);
            const cash = countById(s.sdk.getInventory(), 995);
            if (!item || item.count <= 0 || item.buyPrice <= 0) continue;
            const buyQty = affordableRunes(want, item.count, inGuild ? GUILD_SHELF : AUBURY_SHELF, cash - minReserve);
            if (buyQty <= 0) continue;
            const before = countById(s.sdk.getInventory(), id);
            await s.bot.buyFromShop(item, buyQty);
            if (await waitUntil(s, () => countById(s.sdk.getInventory(), id) >= before + buyQty, { timeoutTicks: 8 })) bought = true;
        }
    } finally { await s.bot.closeShop(); }
    console.log('SLAYER_RUNES ' + JSON.stringify({ shop: inGuild ? 'Magic Guild' : 'Aubury', ...plan, bought, coins: countById(s.sdk.getInventory(), 995) }));
    return bought;
}

/** One Magic Guild visit for the laws of the tasks left. A failed visit costs the teleports, not the run. */
async function maybeBuyLaws(s: Session, remainingXp: number, walk: Walk, stop: () => boolean, highStage = false): Promise<boolean> {
    const inv = s.sdk.getInventory(), bank = s.bankView?.() ?? [];
    // With no bank read the laws there are unknown.
    if (!bank.length) return false;
    const owned = (id: number) => countById(inv, id) + countById(bank, id);
    const order = slayerLawOrder(remainingXp, s.sdk.getSkill('Magic')?.level ?? 1, owned(563), owned(995), highStage);
    if (!order || guildShelfTooFew(s.name, order) !== null) return false;
    try {
        await leaveCamp(s, walk, stop);
        await runGuildRunes(s, order, stop);
    } catch (e) {
        if (stop()) throw e;
        console.log('SLAYER_LAWS_FAILED ' + String(e));
    }
    return true;
}

async function maybeDrinkSlayerPrayer(s: Session, fighting: boolean): Promise<boolean> {
    const base = s.sdk.getSkill('Prayer')?.baseLevel ?? 1, inv = s.sdk.getInventory();
    if (!slayerPrayerDrinkDue(s.sdk.getState()?.prayers?.prayerPoints ?? 0, base, fighting)) return false;
    const id = PRAYER_POTION_DRINK_ORDER.find(p => inv.some(i => i.id === p));
    return id !== undefined && drinkSlayerPotion(s, { slot: inv.find(i => i.id === id)!.slot, id, next: PRAYER_POTION_NEXT[id]! });
}

/** Drinks the next Antifire dose. Returns the first tick without its protection, or null. */
async function drinkAntifire(s: Session): Promise<number | null> {
    const inv = s.sdk.getInventory(), id = [...ANTIFIRE_IDS].reverse().find(p => inv.some(i => i.id === p)), at = s.tick();
    if (id === undefined || !await drinkSlayerPotion(s, { slot: inv.find(i => i.id === id)!.slot, id, next: ANTIFIRE_NEXT[id]! })) return null;
    const until = at + ANTIFIRE_TICKS;
    console.log('SLAYER_ANTIFIRE ' + JSON.stringify({ at, until, doses: antifireDoses(s.sdk.getInventory()), hp: s.sdk.getState()?.player?.hp }));
    return until;
}

async function maybeDrinkSlayerBoost(s: Session, taskName: string): Promise<boolean> {
    const pick = pickSlayerBoostPotion(taskName, s.sdk.getSkill('Attack'), s.sdk.getSkill('Strength'), s.sdk.getInventory());
    return !!pick && drinkSlayerPotion(s, pick);
}

async function drinkSlayerPotion(s: Session, pick: { slot: number; id: number; next: number }): Promise<boolean> {
    const inv = s.sdk.getInventory();
    const item = inv.find(i => i.slot === pick.slot && i.id === pick.id);
    const drink = item?.optionsWithIndex?.find(o => /^drink$/i.test(o.text));
    if (!item || !drink) return false;
    if (!(await s.sdk.sendUseItem(item.slot, drink.opIndex)).success) return false;
    const confirmed = await waitUntil(
        s,
        () => s.sdk.getInventory().some(i => i.slot === item.slot && i.id === pick.next),
        { timeoutTicks: 6 },
    );
    if (!confirmed) return false;
    const drankAt = s.tick();
    // consume_effects.rs2 runs inv_setslot then p_delay(2) on drankAt, blocking inputs through drankAt + 2.
    const delay = drankAt + 3 - s.tick();
    if (delay > 0) await waitTicks(s, delay);
    if (pick.next === 229 && typeof s.direct === 'function') {
        const empty = s.sdk.getInventory().find(i => i.slot === item.slot && i.id === 229);
        if (empty) {
            await s.direct({ type: 'dropItem', slot: empty.slot, reason: 'SDK' }).catch(() => undefined);
            await waitUntil(s, () => !s.sdk.getInventory().some(i => i.slot === empty.slot && i.id === 229), { timeoutTicks: 4 });
        }
    }
    return true;
}

/** A camp whose monsters hit with melee only takes the protection on the attack ticks. */
export const slayerPulses = (protection: number, ids: readonly number[]): boolean =>
    protection === PROTECT.melee && ids.every(id => (npcAttackStyles().get(id) ?? ['melee']).every(style => style === 'melee'));

/**
 * The first hit of a new victim is blocked only below 70 % of the Hitpoints. The early prayer costs about 2 ticks a kill, and
 * 3 replays of slayer-99 went from 94 to 109 altar trips with it (hosted runs 52599797153 and 52600651523). The damage
 * without it, 457 a row, is less than the Hitpoints that come back in the same ticks.
 */
export const slayerVictimGuard = (p: { hp: number; maxHp: number } | null | undefined): boolean => !!p && p.hp < 0.7 * p.maxHp;

/**
 * No food left and less than 60 % of the Hitpoints. Two fire giants land a hit now and then between the pulses: 185 damage
 * in 66 kills took an account without food to the floor of its Hitpoints, and the row ended (hosted run 52598852391).
 */
export const slayerHpCareful = (p: { hp: number; maxHp: number } | null | undefined, pack: Stock): boolean =>
    !!p && p.hp < 0.6 * p.maxHp && countById(pack, PLAIN_FOOD) === 0;

/** Fire giants land 0.9 damage a kill, the most of all tasks, and up to three attack. With food the account eats at 60. */
const FIRE_GIANT_EAT_HP = 60;

/**
 * The account leaves its camp for food: it holds none, and the next hit starts the escape of the HP floor. After an altar
 * trip from the fire giants it stands outside the camp already. Then it goes when the rest of the task would end under the
 * line of two giants (44): they take 0.5 Hitpoints a kill more than come back in the same ticks. The trip to Alfonse costs
 * about 300 ticks. The dagannoths and the cave crawlers have food rules of their own.
 */
export const slayerFoodTripDue = (name: string, left: number, p: { hp: number; maxHp: number } | null | undefined, pack: Stock, floor: number, outside: boolean): boolean =>
    !!p && name !== 'dagannoth' && name !== 'cave crawlers' && countById(pack, PLAIN_FOOD) === 0
        && (p.hp <= floor || outside && name === 'fire giants' && p.hp - 0.5 * left < 44);

/**
 * The Prayer points that the protection needs for the rest of a task, with a fifth on top and the points for the way out.
 * After three kills the ticks that the prayer was on give the points of a kill (0.2 a tick). Before that the model of
 * the kill counts twice: a monster with a high defence takes almost two times its ticks.
 */
export const slayerProtectNeed = (killTicks: number, left: number, pulsed: boolean, seen?: { onTicks: number; kills: number }): number =>
    12 + Math.ceil(1.2 * Math.max(0, left) * (seen && seen.kills >= 3 ? 0.2 * seen.onTicks / seen.kills : 2 * killTicks * (pulsed ? 0.05 : 0.2)));

/** Prayer reserve kept above slayerAltarDue (<8 idle, <4 fighting) so boost never compromises protection or exit safety. */
const SLAYER_BOOST_RESERVE = 12, SLAYER_ALTAR_IDLE = 8;
/** Superhuman Strength (+10%, drain 6) with Amulet of strength at 99 Strength gives +2 max hits (24->26, 3.53 t/pt);
 *  an extra 200-tick Lumbridge altar trip pays only when at least 57 points of it go to swings (57 * 3.53 > 200). */
const SUPERHUMAN_TRIP_MIN_PTS = 57;

export interface SlayerBoostBudget {
    points: number;
    basePrayer: number;
    left: number;
    killTicks: number;
    weaponSpeed: number;
    pulsed: boolean;
    potionDoses: number;
    /** Target NPC attack interval in ticks (npcThreat attackRate; e.g. 5 for fire giants, 4 for demons). */
    npcAttackRate?: number;
    seen?: { onTicks: number; kills: number };
    /** Conservative lower bound on mid-task altar trips already unavoidable for protection alone, minus trips taken. */
    mandatoryTripsLeft?: number;
    /** Extra points kept for leaving a camp on foot when no teleport runes are carried. */
    footReserve?: number;
    /** Prayer bonus from worn items (equip.rs2:193 resistance = 60 + 2 * bonus). */
    prayerBonus?: number;
    /** Committed once per task via slayerSuperhumanTaskPays when wearing Amulet of strength at 99 Strength. */
    superhumanCommitted?: boolean;
    /** Protection prayer is intentionally off for weak monsters above 60% HP. */
    noProtect?: boolean;
}

/** Expected total damage ceiling below which a high-Defence melee Slayer task skips protection prayer above 60% HP. */
export const SLAYER_NO_PROTECT_MAX_DAMAGE = 65;

/** Expected HP lost across `left` melee kills at `defenceLevel` without protection prayer (conservative 0 armour bonus). */
export function slayerTaskExpectedDamage(
    ids: readonly number[],
    left: number,
    defenceLevel: number,
    killTicks: number,
    threatOf: (id: number) => { attackRoll: number; attackRate: number; maxHit: number } | undefined = npcThreat,
): number {
    if (left <= 0 || defenceLevel < 1) return 0;
    const defRoll = (defenceLevel + 8) * 64;
    let worstPerKill = 0;
    for (const id of ids) {
        const t = threatOf(id);
        if (!t) return Infinity;
        const atkRoll = t.attackRoll;
        const hitChance = atkRoll > defRoll
            ? 1 - (defRoll + 2) / (2 * (atkRoll + 1))
            : atkRoll / (2 * (defRoll + 1));
        const swings = Math.max(1, killTicks / Math.max(1, t.attackRate));
        const perKill = swings * hitChance * (t.maxHit / 2);
        if (perKill > worstPerKill) worstPerKill = perKill;
    }
    return left * worstPerKill;
}

/** True when a weak melee task on a high-Defence account leaves protection prayer off until HP falls below 60%. */
export function slayerWeakNoProtect(o: {
    highStage: boolean;
    taskName: string;
    ids: readonly number[];
    left: number;
    defenceLevel: number;
    killTicks: number;
    pulsed: boolean;
    threatOf?: (id: number) => { attackRoll: number; attackRate: number; maxHit: number } | undefined;
}): boolean {
    if (!o.highStage || !o.pulsed || o.defenceLevel < 90 || o.taskName === 'cave crawlers' || o.taskName === 'hellhounds') return false;
    const threatOf = o.threatOf ?? npcThreat;
    if (o.ids.some(id => (threatOf(id)?.maxHit ?? Infinity) > 3)) return false;
    return slayerTaskExpectedDamage(o.ids, o.left, o.defenceLevel, o.killTicks, threatOf) < SLAYER_NO_PROTECT_MAX_DAMAGE;
}

/** Re-enables protection prayer on a weak-monster task whenever Hitpoints drop below 60%. */
export const slayerWeakProtectActive = (p: { hp: number; maxHp: number } | null | undefined): boolean =>
    !p || p.hp < 0.6 * p.maxHp;

/**
 * Conservative lower bound on mid-task altar trips that protection alone must take for a task of `kills`.
 * Scales protection by 0.95 so boost never assumes an extra altar trip that protection would not take.
 */
export function slayerMandatoryAltarTrips(killTicks: number, kills: number, pulsed: boolean, basePrayer: number, npcAttackRate = 4, prayerBonus = 0): number {
    const usable = Math.max(1, basePrayer - SLAYER_ALTAR_IDLE);
    const res = 60 + 2 * Math.max(0, prayerBonus);
    const duty = pulsed ? 1 / Math.max(1, npcAttackRate) : 1;
    const protPerKill = Math.max(0, killTicks) * duty * (12 / res);
    return Math.floor(Math.max(0, 0.95 * Math.max(0, kills) * protPerKill) / usable);
}

/**
 * True when committing 1-tick swing-pulsed Superhuman Strength (+10%, drain 6) for the whole task beats any extra
 * 200-tick Lumbridge altar trips it causes. Only applies at 99 Strength with Amulet of strength (+2 max hits 24->26,
 * 3.53 ticks saved per prayer point => requires >= 57 Superhuman points per extra altar trip).
 */
export function slayerSuperhumanTaskPays(
    killTicks: number,
    kills: number,
    weaponSpeed: number,
    pulsed: boolean,
    basePrayer: number,
    npcAttackRate = 4,
    prayerBonus = 0,
): boolean {
    if (basePrayer < 80 || kills <= 0) return false;
    const usable = Math.max(1, basePrayer - SLAYER_ALTAR_IDLE);
    const res = 60 + 2 * Math.max(0, prayerBonus);
    const duty = pulsed ? 1 / Math.max(1, npcAttackRate) : 1;
    const protPts = kills * Math.max(0, killTicks) * duty * (12 / res);
    const superPts = kills * (Math.max(1, killTicks) / Math.max(1, weaponSpeed)) * (6 / res);
    const tripsProt = Math.ceil(Math.max(0, protPts - usable) / usable);
    const tripsSuper = Math.ceil(Math.max(0, protPts + superPts - usable) / usable);
    const extraTrips = Math.max(0, tripsSuper - tripsProt);
    return extraTrips === 0 || superPts >= extraTrips * SUPERHUMAN_TRIP_MIN_PTS;
}

/**
 * Chooses 1-tick swing-pulsed boost prayers for one tick of a Slayer task without adding losing 200-tick altar trips.
 * - With Prayer potions: Ultimate Strength + Incredible Reflexes down to 7 points.
 * - Without potions: keeps at least SLAYER_BOOST_RESERVE + footReserve points untouched for protection and exit.
 *   Spends free points inside the task's unavoidable altar-trip budget on Ultimate Strength, adding Incredible
 *   Reflexes when free points also cover Ultimate Strength for the entire remainder of the task.
 *   When `superhumanCommitted` holds (decided once per task by slayerSuperhumanTaskPays), falls back to
 *   Superhuman Strength (+10%, drain 6) on swings where Ultimate Strength has no free slack.
 */
export function slayerBoostPlan(b: SlayerBoostBudget): { ultimate: boolean; reflexes: boolean; superhuman: boolean } {
    if (b.potionDoses > 0) {
        const ok = b.points > 6;
        return { ultimate: ok, reflexes: ok, superhuman: false };
    }
    const reserve = SLAYER_BOOST_RESERVE + Math.max(0, b.footReserve ?? 0);
    if (b.points <= reserve) {
        return { ultimate: false, reflexes: false, superhuman: false };
    }
    const res = 60 + 2 * Math.max(0, b.prayerBonus ?? 0);
    const drainPerTick = 12 / res;
    const duty = b.pulsed ? 1 / Math.max(1, b.npcAttackRate ?? 4) : 1;
    const protPerKill = b.noProtect ? 0
        : b.seen && b.seen.kills >= 3
            ? (b.seen.onTicks / b.seen.kills) * drainPerTick
            : Math.max(0, b.killTicks) * duty * drainPerTick;
    const remProtNeed = Math.ceil(1.1 * Math.max(0, b.left) * protPerKill);
    const usableTrip = Math.max(1, b.basePrayer - SLAYER_ALTAR_IDLE);
    const totalBudget = (b.points - reserve) + Math.max(0, b.mandatoryTripsLeft ?? 0) * usableTrip;
    const freeSpare = totalBudget - remProtNeed;
    const ultPtsPerKill = (Math.max(1, b.killTicks) / Math.max(1, b.weaponSpeed)) * drainPerTick;
    if (freeSpare > 0) {
        const remUltNeed = Math.ceil(Math.max(0, b.left) * ultPtsPerKill);
        return { ultimate: true, reflexes: freeSpare > remUltNeed, superhuman: false };
    }
    if (b.superhumanCommitted) {
        return { ultimate: false, reflexes: false, superhuman: true };
    }
    return { ultimate: false, reflexes: false, superhuman: false };
}

/** What the pulse reads from the state of one tick, or null for an account that cannot use the prayer. */
export function slayerPulseView(state: ReturnType<Session['sdk']['getState']>, client: unknown, prayer: number, poisonOnly: boolean, victim?: number) {
    const prayers = state?.prayers;
    if (!state?.player || state.player.isDead || !prayers?.activePrayers || (prayers.prayerLevel ?? 0) < prayerLevelOf(prayer)) return null;
    const self = resolveSelfSlot(state, client);
    const fought = state.nearbyNpcs.find(n => n.index === victim && n.hp !== 0 && n.distance <= 2);
    return {
        ...(fought ? { victim: { index: fought.index, id: fought.id } } : {}),
        attackers: state.nearbyNpcs.filter(n => n.hp !== 0 && isNpcTargetingMe(state, n, self)).map(n => ({ index: n.index, id: n.id })),
        swung: swungNpcs(state, self),
        hits: poisonOnly ? [] : (state.combatEvents ?? []).filter(e => e.type === 'damage_taken' && e.targetType === 'player').map(e => ({ tick: e.tick, damage: e.damage })),
        protectOn: !!prayers.activePrayers[prayer],
        points: prayers.prayerPoints ?? 0,
        dialogOpen: !!state.dialog?.isOpen,
    };
}

type HuntSite = { site: Camp; leave: boolean; food?: boolean; atoll?: AtollTrip; atollStalled?: boolean };

async function hunt(s: Session, task: { name: SlayerTaskName; left: number }, done: () => boolean, stop: () => boolean, walk: Walk, poison: PoisonState, remainingXp = 0, crowd: HuntSite = { site: slayerCamp(task.name, k => s.sdk.getSkill(k)?.baseLevel ?? 1), leave: false }, highStage = false): Promise<number> {
    const bones = slayerBones(s);
    const eater = s as { eatAtHp?: number };
    let site: Camp = task.name === 'blue dragons' && bones.pay() ? GROWN_DRAGON_CAMP : crowd.site;
    const inCaveTask = FREMENNIK_CAVE_TASKS.has(task.name);
    const crawlers = task.name === 'cave crawlers';
    const burrow = task.name === 'kalphite';
    const hellhounds = task.name === 'hellhounds';
    const waterfall = task.name === 'fire giants';
    const iceTask = task.name === 'ice giants' || task.name === 'ice warriors';
    const volcanoTask = task.name === 'lesser demons';
    const tower = Object.hasOwn(TOWER_SLAYER_LEVEL, task.name);
    const trolls = task.name === 'trolls';
    const shadowWarriors = task.name === 'shadow warriors';
    const taverleyTask = TAVERLEY_TASKS.has(task.name);
    const guards = crowd.site === ATOLL_GUARD_CAMP;
    const deferProtect = tower || trolls || waterfall || guards;
    const protection = task.name === 'dagannoth' ? PROTECT.missiles : task.name === 'infernal mages' ? PROTECT.magic : PROTECT.melee;
    const mirror = MIRROR_TASKS.has(task.name);
    const leafBlade = LEAF_BLADE_TASKS.has(task.name);
    if (!guards) await slayerSupplies(s, task.name, walk, stop, task.left, poison);
    let proofUntil = 0, antifireTry = 0;
    const grownPay = () => task.name === 'blue dragons' && grownDragonsPay({ whip: s.sdk.getEquipment().some(i => i.id === WHIP),
        doses: antifireDoses(s.sdk.getInventory()), proofTicks: proofUntil - s.tick() });
    if (grownPay()) site = GROWN_DRAGON_CAMP;
    const muffs = () => s.sdk.getEquipment().some(i => i.id === EARMUFFS);
    const mirrorWorn = () => s.sdk.getEquipment().some(i => i.id === MIRROR_SHIELD);
    const leafBladeWorn = () => s.sdk.getEquipment().some(i => i.id === LEAF_BLADED_SPEAR);
    const antiDragonWorn = () => s.sdk.getEquipment().some(i => i.id === ANTI_DRAGON_SHIELD);
    if (task.name === 'banshees' && !muffs()) {
        if (!(await equipBatchFastOrBot(s, [EARMUFFS], { stop })).ok || !muffs()) throw Error('equip earmuffs before banshees');
    }
    if (mirror && !mirrorWorn()) {
        if (!(await equipBatchFastOrBot(s, [MIRROR_SHIELD], { stop })).ok || !mirrorWorn()) throw Error('equip mirror shield before ' + task.name);
    }
    if (taverleyTask && !antiDragonWorn()) {
        if (!(await equipBatchFastOrBot(s, [ANTI_DRAGON_SHIELD], { stop })).ok || !antiDragonWorn()) throw Error('equip anti-dragon shield before ' + task.name);
    }
    const weaponNow = () => s.sdk.getEquipment().find(i => i.slot === 3);
    const prevWeaponId = leafBlade && !leafBladeWorn() ? weaponNow()?.id : undefined;
    const prevShieldId = leafBlade && !leafBladeWorn() ? s.sdk.getEquipment().find(i => i.slot === 5)?.id : undefined;
    if (leafBlade && !leafBladeWorn()) {
        if (!(await equipBatchFastOrBot(s, [LEAF_BLADED_SPEAR], { stop })).ok || !leafBladeWorn()) throw Error('equip leaf-bladed spear before ' + task.name);
    }
    const local = (p: Point, radius: number) => walkLocal(s, p, radius, stop, 80);
    let blade = weaponNow()?.id;
    const enterSite = async (noSpells = false) => {
        const stepWalk: Walk = noSpells ? (p, tol) => walk(p, tol, { noSpells: true }) : walk;
        if (guards) {
            if (!inAtollVillage(s.sdk.getState()?.player)) {
                if (!crowd.atoll) throw Error('no way to Ape Atoll');
                await leaveCamp(s, walk, stop, false, true);
                await walk(STRONGHOLD_GROUND, 4);
                const lack = [GREEGREE, MSPEAK_AMULET].filter(id => !countById(s.sdk.getInventory(), id) && !s.sdk.getEquipment().some(i => i.id === id));
                if (lack.length && !await withdrawFromNearestBank(s, walk, stop, lack.map(id => ({ id, amount: 1 })), 'Slayer Ape Atoll')) throw Error('no greegree for Ape Atoll');
                if (!near(s, STRONGHOLD_GROUND, 20)) await walk(STRONGHOLD_GROUND, 4);
                if (stop()) return;
                await crowd.atoll(s, stop);
                if (stop()) return;
            }
            // The guards leave a monkey alone. The weapon takes the place of the greegree, so the protection comes first.
            prayer ??= forceProtect();
            if (!await waitUntil(s, st => st.prayers?.activePrayers?.[PROTECT.melee] === true, { timeoutTicks: 5 })) throw Error('no melee protection for the Monkey Guards');
            if (weaponNow()?.id === GREEGREE) {
                if (blade === undefined || blade === GREEGREE) blade = s.sdk.getInventory().find(i => TIER1_MELEE_WEAPONS.has(i.id) || RUNE_OR_BETTER_WEAPONS.has(i.id))?.id;
                if (blade === undefined || !(await equipBatchFastOrBot(s, [blade], { stop })).ok) throw Error('no weapon for the Monkey Guards');
            }
            if (!stop()) await local(site, 3);
            return;
        }
        if (inCaveTask) {
            const inside = inFremCave(s.sdk.getState()?.player);
            if (!inside) {
                await leaveCamp(s, stepWalk, stop, false, !noSpells);
                await stepWalk(CAVE, 2);
            }
            if (!inside && !stop()) await passage(s, stepWalk, CAVE, CAVE_EXIT, 4499);
        } else if (burrow) {
            if (!near(s, BURROW_EXIT, 35)) {
                await leaveCamp(s, stepWalk, stop, false, !noSpells);
                const pack = s.sdk.getInventory();
                if (!stop() && [ROPE, PASS].some(id => !countById(pack, id))) await slayerSupplies(s, task.name, walk, stop, task.left, poison);
                await passage(s, stepWalk, BURROW, BURROW_EXIT, 3828);
            }
        } else if (waterfall) {
            if (!inWaterfallDungeon(s.sdk.getState()?.player)) {
                await leaveCamp(s, stepWalk, stop, false, !noSpells);
                await enterWaterfall(s, stepWalk, stop);
            }
        } else if (iceTask) {
            if (!inAsgarnianIce(s.sdk.getState()?.player)) {
                await leaveCamp(s, stepWalk, stop, false, !noSpells);
                await passage(s, stepWalk, ICE_SURFACE, ICE_CAVE, 1759);
            }
        } else if (volcanoTask) {
            if (!inKaramjaVolcano(s.sdk.getState()?.player)) {
                await leaveCamp(s, stepWalk, stop, false, !noSpells);
                await passage(s, stepWalk, VOLCANO_SURFACE, VOLCANO_CAVE, 492);
            }
        } else if (tower) {
            if (!inSlayerTowerUpper(s.sdk.getState()?.player)) {
                await enterSlayerTowerUpper(s, stepWalk, stop);
            }
        } else if (shadowWarriors) {
            if (!inLegendsBasement(s.sdk.getState()?.player)) {
                await enterLegendsBasement(s, stepWalk, stop);
            }
        } else if (task.name === 'dagannoth') {
            await enterLighthouseCavern(s, stepWalk, stop);
        } else if (taverleyTask) {
            if (site === GROWN_DRAGON_CAMP && grownPay()) {
                await enterTaverleyLadder(s, stepWalk, stop);
                for (let i = 0; i < 3 && !stop() && antifireDue(proofUntil - s.tick(), 'gate') && antifireDoses(s.sdk.getInventory()) > 0; i++) proofUntil = await drinkAntifire(s) ?? proofUntil;
                // No protection, no grown dragon.
                if (proofUntil <= s.tick()) site = crowd.site;
            }
            await enterTaverleyCamp(s, site, stepWalk, stop, poison);
        } else if (task.name === 'ghosts') {
            await enterTaverleyLadder(s, stepWalk, stop);
            if (!stop()) await walkLocal(s, site, 4, stop, 200);
        } else {
            await leaveCamp(s, stepWalk, stop, isEdgeDest(site), !noSpells);
            const eadgar = (questFlags(s.client) ?? []).some(f => /eadgar/i.test(f.name) && f.state === 'complete');
            if (trolls && !stop()) {
                // The middle of the arena is already within 60 tiles of camp, but still behind the north gate.
                const approach = trollApproach(s.sdk.getState()?.player);
                const onFoot = approach === 'west' && !near(s, site, 60)
                    && (noSpells || !(eadgar && trollheimRunes(s.sdk.getInventory(), s.bankView?.() ?? [], s.sdk.getSkill('Magic')?.level ?? 1)));
                if (onFoot) await stepWalk(TROLL_ARENA_WEST, 1);
                if (onFoot || approach === 'north') await crossTrollArena(s, stop);
            }
        }
        if (!stop()) await stepWalk(site, 4);
    };
    // A melee camp gets the protection on the attack ticks only (prayer-guard/pulse.ts), and the guard protects the ways by
    // the monsters in view. The other camps hold the protection: Magic for the infernal mages, Missiles for the dagannoths.
    // No prayer stops the fire of a grown dragon: the shield and the Antifire potion do. The prayer is only for the bite.
    const pulsed = !guards && slayerPulses(protection, grownPay() ? site.ids.filter(id => !GROWN_DRAGON_CAMP.first!.includes(id)) : site.ids);
    const forceProtect = () => (pulsed ? null : protectSessionPrayer(s.sdk, protection, 'steady'));
    let prayer = deferProtect ? null : forceProtect();
    let lastSpecAt = -99;
    let fightTicks: ReturnType<typeof watchFightTicks> | undefined, respawns: ReturnType<typeof watchNpcRespawns> | undefined;
    // Ultimate Strength takes the max hit of the dragon dagger from 20 to 22 and drains a point in 5 swings. An altar trip
    // takes about 200 ticks, the gain of all its points, so the boost gets only the points that the protection does not need.
    // The pulse holds the guard: each trip and walk releases it first.
    let pulse: ReturnType<typeof createProtectPulse> | undefined, maxHit = 0, potionDoses = 0;
    const endPulse = () => pulse?.release(prayer !== null);
    const dodge = guards ? guardDodge(s) : undefined;
    let dodging = false;
    const noTarget: Partial<Record<NoTargetReason, number>> = {};
    let others: number | undefined;
    const exit = task.name === 'dagannoth' ? dagannothExitWatch() : undefined;
    hpFloorOf(s)?.configure({ plannedLowHp: exit && (() => exit(s.sdk.getState()?.player, s.tick())) });
    try {
        await enterSite();
        if (stop()) return 0;
        // The fight ticks by cause for each task (swing-gaps.ts). A bank, altar or food trip is `away`.
        fightTicks = watchFightTicks(s, { ids: new Set(site.ids), speed: () => inferWeaponSpeedTicks(weaponNow()?.id, weaponNow()?.name),
            away: () => !near(s, site, 45) });
        prayer ??= forceProtect();
        const splats = splatReader();
        let swingSeen = s.tick(), credited = 0, altarTrips = 0;
        const npcRate = Math.max(1, ...site.ids.map(id => npcThreat(id)?.attackRate ?? 4));
        const startBasePrayer = s.sdk.getSkill('Prayer')?.baseLevel ?? 43;
        const startWeapon = weaponNow();
        const startDefence = s.sdk.getSkill('Defence')?.baseLevel ?? 1;
        const prayerBonus = wornPrayerBonus(s.sdk.getEquipment());
        const weakNoProtect = slayerWeakNoProtect({
            highStage,
            taskName: task.name,
            ids: site.ids,
            left: task.left,
            defenceLevel: startDefence,
            killTicks: slayerKillTicks(site, 0),
            pulsed,
        });
        console.log('SLAYER_PROTECT_POLICY ' + JSON.stringify({
            task: task.name,
            left: task.left,
            weakNoProtect,
            expectedDmg: Math.round(slayerTaskExpectedDamage(site.ids, task.left, startDefence, slayerKillTicks(site, 0)) * 10) / 10,
            prayerBonus,
        }));
        const mandatoryTrips = weakNoProtect ? 0 : slayerMandatoryAltarTrips(slayerKillTicks(site, 0), task.left, pulsed, startBasePrayer, npcRate, prayerBonus);
        const superhumanCommitted = !weakNoProtect
            && (s.sdk.getSkill('Strength')?.baseLevel ?? 0) >= 99
            && s.sdk.getEquipment().some(i => i.id === AMULET_OF_STRENGTH)
            && (startWeapon?.id === DRAGON_SCIMITAR || startWeapon?.id === WHIP)
            && slayerSuperhumanTaskPays(slayerKillTicks(site, 0), task.left, inferWeaponSpeedTicks(startWeapon?.id, startWeapon?.name), pulsed, startBasePrayer, npcRate, prayerBonus);
        const boostDecision = (points: number) => {
            const st = s.sdk.getState(), inv = s.sdk.getInventory();
            const basePrayer = s.sdk.getSkill('Prayer')?.baseLevel ?? 0;
            const magic = s.sdk.getSkill('Magic')?.level ?? 1;
            const footOf = canTeleportOutOfMorytania(inv, magic) ? 0 : basePrayer;
            const exitCap = inHellhoundChambers(st?.player) ? HOUND_PRAYER.exit : FOOT_RESERVE;
            const footReserve = footOf > 0 ? Math.min(exitCap, Math.floor(footOf / 4)) : 0;
            const w = weaponNow();
            return slayerBoostPlan({
                points,
                basePrayer,
                left: task.left - credited,
                killTicks: slayerKillTicks(site, 0),
                weaponSpeed: inferWeaponSpeedTicks(w?.id, w?.name),
                pulsed,
                npcAttackRate: npcRate,
                potionDoses: prayerDoses(inv),
                seen: { onTicks: pulse?.stats().onTicks ?? 0, kills: credited },
                mandatoryTripsLeft: Math.max(0, mandatoryTrips - altarTrips),
                footReserve,
                prayerBonus: wornPrayerBonus(s.sdk.getEquipment()),
                superhumanCommitted: superhumanCommitted && footReserve === 0,
                noProtect: weakNoProtect && !slayerWeakProtectActive(st?.player),
            });
        };
        pulse = createProtectPulse({
            tick: () => s.tick(),
            view: () => slayerPulseView(s.sdk.getState(), s.client, protection, splats.fresh(s.client)?.poisonOnly ?? false,
                slayerVictimGuard(s.sdk.getState()?.player) ? victim : undefined),
            toggle: prayerIndex => s.direct?.({ type: 'togglePrayer', prayerIndex, reason: 'SDK' }),
            hold: () => holdSessionPrayer(s.sdk),
            rate: id => npcThreat(id)?.attackRate ?? 4,
            prayer: protection,
            steady: !pulsed,
            careful: () => slayerHpCareful(s.sdk.getState()?.player, s.sdk.getInventory()),
            skipProtect: weakNoProtect ? () => !slayerWeakProtectActive(s.sdk.getState()?.player) : undefined,
            boost: {
                prayer: ULTIMATE_STRENGTH,
                firstSwing: true,
                speed: () => inferWeaponSpeedTicks(weaponNow()?.id, weaponNow()?.name),
                spare: points => (s.sdk.getSkill('Prayer')?.baseLevel ?? 0) >= prayerLevelOf(ULTIMATE_STRENGTH) && (guards || boostDecision(points).ultimate),
                fallback: {
                    prayer: SUPERHUMAN_STRENGTH,
                    on: () => !!s.sdk.getState()?.prayers?.activePrayers?.[SUPERHUMAN_STRENGTH],
                    spare: points => (s.sdk.getSkill('Prayer')?.baseLevel ?? 0) >= prayerLevelOf(SUPERHUMAN_STRENGTH) && boostDecision(points).superhuman,
                },
                second: {
                    prayer: INCREDIBLE_REFLEXES,
                    on: () => !!s.sdk.getState()?.prayers?.activePrayers?.[INCREDIBLE_REFLEXES],
                    spare: points => (s.sdk.getSkill('Prayer')?.baseLevel ?? 0) >= prayerLevelOf(INCREDIBLE_REFLEXES) && (guards || boostDecision(points).reflexes),
                },
                view: () => {
                    const st = s.sdk.getState(), fight = st?.player?.combat;
                    const own = (st?.combatEvents ?? []).filter(e => e.tick > swingSeen && e.targetType === 'npc'
                        // StateCollector names the player as the source only while it faces the target, and a step away from a guard ends that.
                        && (e.type === 'damage_dealt' && e.sourceType === 'player'
                            || guards && e.targetIndex === victim && e.type === 'damage_taken' && !st?.nearbyPlayers?.length));
                    const swung = own.length > 0;
                    maxHit = Math.max(maxHit, ...own.map(e => e.damage));
                    swingSeen = Math.max(swingSeen, ...(st?.combatEvents ?? []).map(e => e.tick));
                    return { on: !!st?.prayers?.activePrayers?.[ULTIMATE_STRENGTH], swung,
                        engaged: dodging || fight?.targetType === 'npc' && !!st?.nearbyNpcs.some(n => n.index === fight.targetIndex && n.hp !== 0 && n.distance <= 2) };
                },
            },
        });
        const rooms = CAMP_ROOMS[task.name] !== undefined;
        const plan = burrow || rooms || task.name === 'rats' ? (await sessionWalker(s)).plan : undefined;
        let walkPlan = plan;
        if (!walkPlan) void sessionWalker(s).then(w => { walkPlan = w.plan; }, () => undefined);
        respawns = watchNpcRespawns(s, new Set(site.ids));
        // A stand behind a wall is no stand: the way to it must be short.
        const between = killWalk(s, { spotter: respawns.spotter, inReach: (from, to) => {
            if (!walkPlan || Math.max(Math.abs(to.x - activeSite.x), Math.abs(to.z - activeSite.z)) > 15) return false;
            const corners = walkPlan(site.level, from, to), end = corners.at(-1);
            return end?.x === to.x && end.z === to.z && expandPath(from, corners).length <= KILL_WALK_MAX_STEPS;
        } });
        const maxSteps = rooms ? ROOM_MAX_PATH_STEPS : undefined;
        const xp = () => s.sdk.getSkill('Slayer')?.experience ?? -1;
        let activeSite: Camp = site;
        const escapes = hpFloorOf(s)?.stats().escapes ?? 0;
        let last = xp(), since = s.tick(), victim: number | undefined, lostAt: number | undefined;
        let victimSince = -1, victimLastProgress = -1, victimLastHp: number | undefined, lastRefusalTick = -1;
        let lastPosX: number | undefined, lastPosZ: number | undefined;
        let lastRepositionAt = -99, lastPatrolAt = -99, emptySince: number | undefined;
        let lastLevelClick = -99;
        let crowdBox = slayerSiteBox(site);
        let campFrom = s.tick(), ownDamage = 0, damageAt = s.tick(), victimHit = false, victimBeside = false;
        const skipNpcUntil = new Map<number, number>();
        while (!stop()) {
            observeSpecialAttackInputDelay(s);
            const state = s.sdk.getState();
            const player = state?.player;
            if (!state || !player || xp() < last) throw Error('Slayer state lost');
            if (hpFloorOf(s)?.escaping()) { await waitTicks(s, 1); continue; }
            if (task.name === 'dagannoth') eater.eatAtHp = dagannothEatAt(s.sdk.getInventory());
            else if (waterfall) eater.eatAtHp = FIRE_GIANT_EAT_HP;
            const foodTrip = (outside: boolean) => {
                const p = s.sdk.getState()?.player;
                const escaped = (hpFloorOf(s)?.stats().escapes ?? 0) > escapes;
                if (!escaped && !slayerFoodTripDue(task.name, task.left - credited, p, s.sdk.getInventory(), hpFloorOf(s)?.line().floor ?? 0, outside)) return false;
                console.log('SLAYER_FOOD_TRIP ' + JSON.stringify({ hp: p?.hp, escaped, floor: hpFloorOf(s)?.line().floor, outside, kills: credited, left: task.left - credited }));
                crowd.food = true;
                return true;
            };
            if (xp() > last) {
                last = xp();
                since = s.tick();
                lastRepositionAt = -99;
                emptySince = undefined;
                ownDamage = 0;
                credited++;
                victim = undefined;
                lostAt = undefined;
                victimSince = -1;
                victimLastProgress = -1;
                victimLastHp = undefined;
                // Free Rune scimitar upgrade from own Fire Giant kill.
                if (waterfall && wantsDroppedScimitar(weaponNow()?.id) && s.sdk.getInventory().length < 28) {
                    const scim = (state.groundItems ?? []).find(g => g.id === RUNE_SCIMITAR && g.reachable !== false && g.distance <= 8 && canSessionLootGroundItem(s, g));
                    if (scim) {
                        const r = await s.bot.pickupItem(scim);
                        if (r.success && countById(s.sdk.getInventory(), RUNE_SCIMITAR) > 0) {
                            await equipBatchFastOrBot(s, [RUNE_SCIMITAR], { stop });
                        }
                    }
                }
                // Zero-gp own-kill Law rune pickup (~2t for 2-3 Laws vs ~150-300t saved per teleport).
                if (!done()) {
                    const invNow = s.sdk.getInventory();
                    const ownedLaws = countById(invNow, 563) + countById(s.bankView?.() ?? [], 563);
                    const hasLawRoom = invNow.length < 28 || countById(invNow, 563) > 0;
                    if (shouldLootSlayerLawRunes(ownedLaws, remainingXp, hasLawRoom)) {
                        const laws = (state.groundItems ?? []).find(
                            g => g.id === 563 && g.reachable !== false && g.distance <= 5 && canSessionLootGroundItem(s, g),
                        );
                        if (laws) await s.bot.pickupItem(laws);
                    }
                    const coins = slayerCoinDrop((state.groundItems ?? []).filter(g => g.reachable !== false && canSessionLootGroundItem(s, g)),
                        countById(invNow, 995) + countById(s.bankView?.() ?? [], 995));
                    if (coins && (invNow.length < 28 || countById(invNow, 995) > 0)) await s.bot.pickupItem(coins);
                }
                if (credited === task.left || done()) {
                    await bones.last();
                    return credited;
                }
                const owned = [...s.sdk.getInventory(), ...(s.bankView?.() ?? [])];
                const lastDose = crawlers && !poison.poisoned && s.tick() < poison.immuneUntil && !crawlersOnFood(countById(owned, 995), owned)
                    && crawlerTripDue(s.sdk.getInventory(), task.left - credited);
                if (lastDose) console.log('SLAYER_CRAWLER_TRIP ' + JSON.stringify({ hp: player.hp, left: task.left - credited, immune: poison.immuneUntil - s.tick() }));
                if (lastDose || crawlers && poison.poisoned && (player.hp ?? 99) <= CRAWLER_CURE_HP && !cover(s.sdk.getInventory())
                    && (!crawlersOnFood(countById(owned, 995), owned) || dagannothRestockDue(player.hp ?? 99, s.sdk.getInventory()) && slayerFoodHeal(s.bankView?.() ?? []) > 0)) {
                    endPulse();
                    await slayerSupplies(s, task.name, walk, stop, task.left - credited, poison);
                    await enterSite();
                    since = campFrom = s.tick();
                    continue;
                }
            }
            if (site === GROWN_DRAGON_CAMP && ((player.hp ?? 99) <= GROWN_DRAGON_LEAVE_HP && !slayerFoodHeal(s.sdk.getInventory()) || !bones.pay() && !grownPay())) {
                console.log('SLAYER_GROWN_DRAGONS ' + JSON.stringify({ kills: credited, left: task.left - credited, hp: player.hp }));
                endPulse();
                site = crowd.site;
                await enterSite();
                activeSite = site;
                crowdBox = slayerSiteBox(site);
                skipNpcUntil.clear();
                emptySince = victim = lostAt = undefined;
                since = campFrom = s.tick();
                continue;
            }
            if (credited < task.left && foodTrip(!near(s, site, 60))) return credited;
            const free = !state.dialog?.isOpen && !isInputDelayed(s, s.tick());
            let drank = free && await maybeDrinkSlayerPrayer(s, victim !== undefined);
            if (drank) potionDoses++;
            else if (free && site === GROWN_DRAGON_CAMP && s.tick() >= antifireTry && grownPay() && antifireDue(proofUntil - s.tick(), victim === undefined ? 'idle' : 'fight')) {
                const until = await drinkAntifire(s);
                if (until === null) antifireTry = s.tick() + 2;
                else { proofUntil = until; drank = true; }
            }
            if (drank) {
                // The drink ends the attack.
                const fought = victim === undefined ? undefined : s.sdk.getState()?.nearbyNpcs.find(n => n.index === victim && n.hp !== 0);
                const op = fought && findAttackOp(fought);
                if (fought && op !== undefined) void s.direct?.({ type: 'interactNpc', npcIndex: fought.index, optionIndex: op, reason: 'SDK' });
                continue;
            }
            if (guards && statueDue(state.prayers?.prayerPoints ?? 0, s.sdk.getSkill('Prayer')?.baseLevel ?? 43, victim !== undefined)) {
                endPulse();
                await prayAtAtollStatue(s, stop, dodge!.toStatue);
                lostAt = emptySince = undefined;
                if (victim !== undefined) victimLastProgress = s.tick();
                continue;
            }
            // Not only after a kill: the points also fall on the walks and waits between two kills.
            const footOf = canTeleportOutOfMorytania(s.sdk.getInventory(), s.sdk.getSkill('Magic')?.level ?? 1) ? 0 : state.prayers?.prayerLevel ?? 0;
            const skipWeakAltar = weakNoProtect && !slayerWeakProtectActive(player);
            if (!skipWeakAltar && !prayerDoses(s.sdk.getInventory()) && slayerAltarDue(state.prayers?.prayerPoints ?? 0, victim !== undefined, footOf, inHellhoundChambers(player) ? HOUND_PRAYER.exit : undefined)) {
                endPulse();
                if (deferProtect) { prayer?.release(); prayer = null; }
                let altarPlan: SlayerAltarOption | undefined;
                await rechargeSlayerPrayer(s, walk, stop, 'Slayer', {
                    camp: { taskName: task.name, site, highStage, onPlan: p => { altarPlan = p; } },
                });
                if (!stop() && slayerAltarDue(s.sdk.getState()?.prayers?.prayerPoints ?? 0, false)) await rechargeSlayerPrayer(s, walk, stop, 'Slayer again');
                if (stop()) break;
                if (slayerAltarDue(s.sdk.getState()?.prayers?.prayerPoints ?? 0, false)) throw Error('Slayer altar trip gave no Prayer points');
                altarTrips++;
                if (credited < task.left && foodTrip(true)) return credited;
                // Each way into the hellhound chambers needs a dose of its own. When the purse cannot pay the rest, the knights do (case extra:slayer-hellhounds-purse), or
                // Turael replaces the task.
                const paid = () => {
                    const stock = [...s.sdk.getInventory(), ...(s.bankView?.() ?? [])];
                    return houndDosesPaid(task.left - credited, countById(stock, 995), stock);
                };
                // The knight trip can end early with too few coins.
                if (task.name === 'hellhounds' && !paid() && !(await fillPurse(s, walk, stop, true) && paid())) {
                    console.log('SLAYER_HOUNDS_UNPAID ' + JSON.stringify({ kills: credited, left: task.left - credited }));
                    crowd.leave = true;
                    return credited;
                }
                if (taverleyTask) await slayerSupplies(s, task.name, walk, stop, task.left - credited);
                await enterSite(altarPlan !== undefined && altarPlan.mode !== 'two-law');
                activeSite = site;
                skipNpcUntil.clear();
                emptySince = victim = lostAt = undefined;
                if (deferProtect && !stop()) prayer ??= forceProtect();
                since = campFrom = s.tick();
                continue;
            }
            for (const e of state.combatEvents ?? []) {
                if (e.tick <= damageAt || e.type !== 'damage_dealt' || e.sourceType !== 'player' || e.targetType !== 'npc' || !(e.damage > 0)) continue;
                if (e.targetIndex !== victim) continue;
                ownDamage += e.damage;
                victimHit = true;
            }
            damageAt = Math.max(damageAt, ...(state.combatEvents ?? []).map(e => e.tick));
            const inBoxNow = (state.nearbyPlayers ?? []).filter(o => o.x >= crowdBox.minX && o.x <= crowdBox.maxX && o.z >= crowdBox.minZ && o.z <= crowdBox.maxZ).length;
            others = meanOthers(others, inBoxNow);
            const { minTicks: minStall, maxTicks: maxStall } = slayerStallBudget(task.name, site === GROWN_DRAGON_CAMP || guards, victim !== undefined && victimHit);
            const stalled = slayerCreditStalled(s.tick(), since, victim, state.combatEvents, maxStall, minStall);
            if (victim === undefined && s.tick() - campFrom >= 50) {
                const left = task.left - credited, gap = s.tick() - since;
                if (turaelReplaces(task.name) && crowdLeaves(site, left, others, gap >= minStall ? gap : 0)) {
                    console.log('SLAYER_CROWD ' + JSON.stringify({ task: task.name, left, others: Math.round(others * 10) / 10, killTicks: Math.round(slayerKillTicks(site, others)), gap, act: 'skip' }));
                    crowd.leave = true;
                    return credited;
                }
                // The rest of the task costs less than a new one, or Turael gives the same one. The wait costs no tick logged out.
                if (stalled && isCrowdStall(site, others, ownDamage)) {
                    throw Error('contested ' + task.name + ' left=' + left + ' ' + waitOfflineText(CROWD_WAIT_TICKS));
                }
            }
            // With other players in the camp a lost target ends in the crowd rule above, not here.
            if (slayerHuntEnded({ now: s.tick(), since, victim, victimSince }, state.combatEvents, { minTicks: minStall, maxTicks: maxStall })
                && !(isCrowdStall(site, others, ownDamage) && s.tick() - since < 2 * maxStall)) {
                const gap = s.tick() - since, left = task.left - credited;
                console.log('SLAYER_NO_CREDIT ' + JSON.stringify({ task: task.name, left, ticks: gap, at: [player.worldX, player.worldZ], victim: victim ?? null, npcs: state.nearbyNpcs.filter(n => site.ids.includes(n.id)).length }));
                // The guards can heal through every hit. Leave by the normal teleport and finish the assignment on Karamja.
                if (guards) {
                    crowd.atollStalled = true;
                    return credited;
                }
                // Turael gives another task. His own tasks he gives again, so the camp fills while the account is logged out.
                if (turaelReplaces(task.name)) {
                    crowd.leave = true;
                    return credited;
                }
                throw Error('no Slayer credit after ' + gap + ' ticks on ' + task.name + ' left=' + left + ' ' + waitOfflineText(EMPTY_CAMP_TICKS));
            }
            if (task.name === 'banshees' && !muffs()) throw Error('earmuffs missing');
            if (mirror && !mirrorWorn()) throw Error('mirror shield missing');
            if (taverleyTask && !antiDragonWorn()) throw Error('anti-dragon shield missing');
            if (task.name === 'dagannoth' && dagannothRestockDue(player.hp ?? 99, s.sdk.getInventory(), task.left - credited)) {
                endPulse();
                const tripFrom = s.tick(), teleport = canCastCamelot(s.sdk.getInventory(), s.sdk.getSkill('Magic')?.level ?? 1);
                // The walk out along the coast costs about 80 ticks. The missile prayer stays on until the teleport lands.
                if (!teleport) await leaveLighthouseCavern(s, stop);
                else await walk(SEERS_BANK, 4);
                prayer?.release();
                prayer = null;
                await slayerSupplies(s, task.name, walk, stop, task.left - credited, poison);
                if (slayerFoodHeal(s.sdk.getInventory()) <= DAGANNOTH_EXIT_HEAL) {
                    console.log('DAGANNOTH_FOOD_OUT ' + JSON.stringify({ kills: credited, left: task.left - credited }));
                    crowd.leave = true;
                    return credited;
                }
                await enterSite();
                console.log('DAGANNOTH_FOOD_TRIP ' + JSON.stringify({ ticks: s.tick() - tripFrom, left: task.left - credited, teleport }));
                prayer = forceProtect();
                victim = undefined;
                lostAt = undefined;
                since = campFrom = s.tick();
                continue;
            }
            if (await maybeCurePoison(s, poison, crawlers ? CRAWLER_CURE_HP : undefined)) {
                continue; // Refresh combat state after curing unexpected poison (e.g. Taverley Poison spiders).
            }
            if (victim === undefined && !state.dialog?.isOpen && !isInputDelayed(s, s.tick())) {
                if (await maybeDrinkSlayerBoost(s, task.name)) {
                    continue; // Refresh state after Super Attack/Strength drink delay.
                }
            }
            const now = s.tick();
            const movedThisTick = lastPosX !== undefined && (player.worldX !== lastPosX || player.worldZ !== lastPosZ);
            lastPosX = player.worldX;
            lastPosZ = player.worldZ;
            const self = resolveSelfSlot(state, s.client);
            let active = state.nearbyNpcs.find(n => n.index === victim && n.hp !== 0 && site.ids.includes(n.id));
            if (guards && now - since >= 150 && (now - since) % 10 === 0) {
                console.log('ATOLL_FIGHT ' + JSON.stringify({ gap: now - since, victim, hp: active?.hp, ownDamage,
                    at: [player.worldX, player.worldZ], foe: [active?.tileX, active?.tileZ], animation: player.animId, points: state.prayers?.prayerPoints }));
            }
            if (victim !== undefined) {
                const dealtDamage = (state.combatEvents ?? []).some(
                    e => e.type === 'damage_dealt' && e.sourceType === 'player' && e.targetType === 'npc' &&
                        e.targetIndex === victim && e.damage > 0 && e.tick >= now - 1,
                );
                const hpDropped = active?.hp !== undefined && active.hp !== null && victimLastHp !== undefined && active.hp < victimLastHp;
                if (active?.hp !== undefined && active.hp !== null) {
                    victimLastHp = victimLastHp === undefined ? active.hp : Math.min(victimLastHp, active.hp);
                }
                if (movedThisTick || (player.animId ?? -1) !== -1 || dealtDamage || hpDropped) {
                    victimLastProgress = now;
                }
                const refusalAfter = Math.max(victimSince, lastRefusalTick);
                const refusalTick = sawTargetRefusalMessage(state.gameMessages, refusalAfter);
                const targetedByOther = !!active && isNpcTargetingOtherPlayer(state, active, self);
                if (active && active.distance <= 1) victimBeside = true;
                const chased = chaseEnded({ now, victimSince, hit: victimHit, beside: victimBeside });
                if (chased) console.log('SLAYER_CHASE_ENDED ' + JSON.stringify({ task: task.name, npc: victim, at: [player.worldX, player.worldZ], ticks: now - victimSince }));
                if (chased || shouldDropStalledSlayerTarget({ now, victimSince, lastProgressTick: victimLastProgress, refusalTick, targetedByOther, hit: victimHit })) {
                    if (refusalTick > lastRefusalTick) lastRefusalTick = refusalTick;
                    skipNpcUntil.set(victim, now + (chased ? LOST_VICTIM_SKIP_TICKS : 20));
                    victim = undefined;
                    lostAt = undefined;
                    victimSince = -1;
                    victimLastProgress = -1;
                    victimLastHp = undefined;
                    active = undefined;
                }
            }
            dodging = !!dodge && !!active && victimHit && (active.hp ?? 99) <= GUARD_HEAL_HP && !state.dialog?.isOpen;
            const toggled = pulse.tick();
            if (dodging) {
                const way = dodge!.tick(active!, findAttackOp(active!) ?? 2, inferWeaponSpeedTicks(weaponNow()?.id, weaponNow()?.name),
                    Math.max(-1, ...(state.combatEvents ?? []).filter(e => e.targetType === 'npc' && e.targetIndex === victim
                        && (e.type === 'damage_dealt' || e.type === 'damage_taken' && !state.nearbyPlayers?.length)).map(e => e.tick)));
                if (!way) {
                    skipNpcUntil.set(victim!, now + 10);
                    victim = lostAt = undefined;
                }
                await waitTicks(s, 1);
                continue;
            }
            const noFight = victim === undefined && !state.nearbyNpcs.some(n => site.ids.includes(n.id) && n.hp !== 0);
            if (await bones.take(noFight)) continue;
            if (bones.bury(noFight)) {
                await waitTicks(s, 1);
                continue;
            }
            const levelUp = isLevelUpDialog(state);
            if (levelUp && active) {
                const sentAt = s.tick();
                await attackNpcNonBlocking(s, active, { xp, stop });
                if (s.tick() !== sentAt) continue;
            } else if (!active || player.combat?.targetType !== 'npc' || player.combat.targetIndex !== victim) {
                // A dying NPC loses its target before the server queues Slayer credit. Do not pull the next
                // spawn across the last kill of a task.
                if (victim !== undefined && !active) lostAt ??= s.tick();
                const canPull = victim === undefined || active || s.tick() - (lostAt ?? s.tick()) >= 3;
                // The click waits for the credit. An attack click on the killing swing, for a target 3 or more steps away, lost ticks:
                // the server refuses it while the dying monster holds the fight (player_in_combat_check). Ticks between kills with and
                // without it, 3 seeds each: extra:slayer-site-cockatrice 0.9 and 0.6, extra:slayer-site-lesser-demons 1.2 and 0.8,
                // extra:slayer-site-hellhounds 3.7 and 1.8, extra:slayer-site-monkeys 7.1 and 4.9.
                const hunted = task.name === 'dagannoth' && dagannothFoodShort(player.hp ?? 99, s.sdk.getInventory(), task.left - credited)
                    ? { ...activeSite, spare: activeSite.first } : activeSite;
                if (dodge && canPull) for (const n of dodge.shut(state.nearbyNpcs.filter(n => site.ids.includes(n.id) && n.hp !== 0))) skipNpcUntil.set(n.index, now + 1);
                const target = canPull ? slayerTarget(s, hunted, victim, plan, { maxSteps, excluded: skipNpcUntil, now }) : undefined;
                // The way round a ridge took the dwarf at 3029,3447 out of view, and back at the camp the bot chased it again
                // past a dwarf one tile away, until the stall guard ended the stage (extra:slayer-cockatrice-bank-coins with a basilisk task, seed 12).
                if (victim !== undefined && lostUnhitVictim({ canPull: !!canPull, active: !!active, target: !!target, hit: victimHit })) {
                    skipNpcUntil.set(victim, now + LOST_VICTIM_SKIP_TICKS);
                    victim = undefined;
                    lostAt = undefined;
                }
                // The walk to the next fight uses the cooldown of the killing swing. A bone of this kill is worth more than the walk.
                if (killWalkDue({ canPull: !!canPull, hit: victimHit, lastKill: credited + 1 >= task.left, bone: !canPull && bones.pay() })) {
                    const next = slayerTarget(s, hunted, undefined, plan, { maxSteps, excluded: skipNpcUntil, now });
                    if (next) between.toward(next);
                    else between.toSpawn();
                }
                if (target) emptySince = undefined;
                else if (canPull) {
                    const why = noTargetReason(state.nearbyNpcs.filter(n => site.ids.includes(n.id)).map(n => ({ hp: n.hp, reachable: n.reachable, distance: n.distance,
                        taken: isNpcTargetingOtherPlayer(state, n, self) || (n.inCombat && !isNpcTargetingMe(state, n, self)), failed: (skipNpcUntil.get(n.index) ?? -Infinity) > now })));
                    noTarget[why] = (noTarget[why] ?? 0) + 1;
                }
                // An attack clears the level-up modal. After kill credit the next valid pull
                // does both jobs. Keep Continue for a camp with no eligible target.
                if (levelUp && !target && !state.dialog?.isWaiting && s.tick() - lastLevelClick >= 2) {
                    const sentAt = s.tick();
                    lastLevelClick = sentAt;
                    await s.sdk.sendClickDialog(0);
                    if (s.tick() !== sentAt) continue;
                }
                // A pursuit can end outside sight of the spawn cluster or inside a fenced enclosure.
                // Recenter when empty (cooldown-gated) and rotate across the rooms of a camp when one clears.
                if (!levelUp && canPull && !target) {
                    emptySince ??= now;
                    if (between.toSpawn(rooms ? ROOM_SPAWN_WAIT_TICKS : undefined)) {
                        await waitTicks(s, 1);
                        continue;
                    }
                    if (!near(s, activeSite, 2) && now - lastRepositionAt >= 15) {
                        lastRepositionAt = now;
                        emptySince = now;
                        endPulse();
                        if (rooms || guards) await walkLocal(s, activeSite, 2, stop, 100);
                        else await walk(activeSite, 2);
                        continue;
                    }
                    const patrol = rooms && now - emptySince >= 6 && now - lastPatrolAt >= 20
                        ? nextSlayerPatrolPoint(task.name, activeSite)
                        : null;
                    if (patrol) {
                        activeSite = { ...patrol, ids: site.ids };
                        lastPatrolAt = now;
                        emptySince = undefined;
                        endPulse();
                        await walkLocal(s, activeSite, 3, stop, 100);
                        continue;
                    }
                }
                if (target) {
                    if (isInputDelayed(s, s.tick())) {
                        await waitTicks(s, 1);
                        continue;
                    }
                    const picked = await applyOpenBoardStyle(s.sdk, 'Slayer', 'focus-last-melee');
                    if (picked === undefined) {
                        const agg = aggressiveFallbackStyle(s.sdk.getState()?.combatStyle, k => s.sdk.getSkill(k)?.baseLevel ?? 1);
                        if (agg !== undefined) await s.sdk.sendSetCombatStyle(agg).catch(() => undefined);
                    }
                    if (stop() || done()) break;
                    const sentAt = s.tick();
                    const hit = await attackNpcNonBlocking(s, target, { xp, stop });
                    if (hit.success) {
                        if (victim !== target.index) {
                            victimHit = victimBeside = false;
                            victimSince = sentAt;
                            victimLastProgress = sentAt;
                            victimLastHp = target.hp ?? undefined;
                        }
                        victim = target.index;
                        between.reset();
                        lostAt = undefined;
                    }
                    if (s.tick() !== sentAt) continue;
                }
            } else if (toggled) {
                // A prayer click ends the attack, as it does for the guard's own flick. Four clicks and the attack fill the 5 inputs.
                const opIndex = findAttackOp(active);
                if (opIndex !== undefined) void s.direct?.({ type: 'interactNpc', npcIndex: active.index, optionIndex: opIndex, reason: 'SDK' });
            } else if (!state.dialog?.isOpen && typeof s.direct === 'function') {
                const specBar = shouldFireSlayerSpec(weaponNow()?.id, state.specialEnergy, state.specialActive, active.hp, s.tick(), lastSpecAt);
                if (specBar) {
                    lastSpecAt = s.tick();
                    void s.direct({ type: 'clickComponent', componentId: componentId(specBar), reason: 'SDK' });
                }
            }
            await waitTicks(s, 1);
        }
        throw Error('Slayer hunt stopped');
    } finally {
        eater.eatAtHp = undefined;
        // The protection stays on until the teleport has left the temple.
        if (guards && inAtollVillage(s.sdk.getState()?.player)) await leaveAtoll(s, stop);
        endPulse();
        prayer?.release();
        if (pulse) console.log('SLAYER_PROTECT ' + JSON.stringify({ task: task.name, pulsed, ...pulse.stats(), maxHit, potionDoses }));
        if (dodge) console.log('ATOLL_DODGE ' + JSON.stringify(dodge.stats()));
        if (bones.buried()) console.log('SLAYER_BONES ' + JSON.stringify({ buried: bones.buried(), prayer: s.sdk.getSkill('Prayer')?.experience }));
        respawns?.dispose();
        if (fightTicks) {
            fightTicks.dispose();
            console.log(fightTicks.line() + ' task=' + task.name + ' weapon=' + (weaponNow()?.id ?? 0) + ' others=' + (others ?? 0).toFixed(1) + ' noTarget=' + JSON.stringify(noTarget));
        }
        if (leafBlade && !stop() && prevWeaponId !== undefined && prevWeaponId !== LEAF_BLADED_SPEAR) {
            const restoreIds = [prevWeaponId, ...(prevShieldId ? [prevShieldId] : [])].filter(id => countById(s.sdk.getInventory(), id) > 0);
            if (restoreIds.length > 0) await equipBatchFastOrBot(s, restoreIds, { stop });
        }
    }
}

type Stock = readonly {id: number; count: number}[];
export function slayerTrainSkill(level: (skill: string) => number) {
    return ['Attack', 'Strength', 'Defence'].sort((a, b) => level(a) - level(b))[0]!;
}

// Once Attack, Strength and Defence are all 99, openBoardStyle keeps whatever style was last used (often Defensive).
// Switch to Aggressive (+3 invisible Strength) for higher max hit on Slayer kills; keep the first dedicated Strength
// style (e.g. Lunge/Stab on shortswords, Slash on scimitars).
export function aggressiveFallbackStyle(
    tab: { known?: boolean; currentStyle: number; styles: readonly { index: number; trainsSkills: readonly string[] }[] } | null | undefined,
    level: (skill: string) => number,
): number | undefined {
    if (!tab?.known) return undefined;
    if (['Attack', 'Strength', 'Defence'].some(k => level(k) < 99)) return undefined;
    const isAgg = (s: { trainsSkills: readonly string[] }) => s.trainsSkills.length === 1 && s.trainsSkills[0] === 'Strength';
    const cur = tab.styles.find(s => s.index === tab.currentStyle);
    if (cur && isAgg(cur)) return undefined;
    return tab.styles.find(isAgg)?.index;
}

const SLAYER_STACKABLE_IDS: ReadonlySet<number> = new Set([995, 554, 555, 556, 557, 563]);
const slayerPackLimit = (hasNecklace: boolean) => hasNecklace ? 23 : 22;

export function slayerWithdrawals(pack: Stock, bank: Stock, magic = 1, maxCasts = 15, equipment: Stock = []) {
    const requests: {id: number; amount: number}[] = [];
    const have = (id: number) => countById(pack, id);
    let usedSlots = pack.length;
    const take = (id: number, amount: number) => {
        const n = Math.min(amount, countById(bank, id));
        if (n > 0) {
            requests.push({ id, amount: n });
            if (SLAYER_STACKABLE_IDS.has(id)) {
                if (have(id) === 0 && !requests.slice(0, -1).some(r => r.id === id)) usedSlots += 1;
            } else {
                usedSlots += n;
            }
        }
        return Math.max(n, 0);
    };
    take(995, SLAYER_PACK_COINS - have(995));
    for (const id of [GEM, ROPE, PASS, EARMUFFS, MIRROR_SHIELD, LEAF_BLADED_SPEAR, GLARIAL_AMULET, DRAMEN_STAFF]) take(id, 1 - have(id));
    const necklace = holdsGamesNecklace(pack) ? undefined : GAMES_NECKLACE_IDS.find(id => countById(bank, id) > 0);
    if (necklace) take(necklace, 1);
    const antiReqs = antidoteWithdrawals(pack, bank, 2 * bottle, Math.max(0, 2 - antidotes.reduce((n, d) => n + countById(pack, d.id), 0)));
    for (const r of antiReqs) { requests.push(r); usedSlots += r.amount; }
    // Camelot and Falador share the same law and air stacks. Load up to maxCasts
    // in one visit (plus Air buffer for mid-grind looted Laws) so later tasks need no bank stop.
    const owned = (id: number) => have(id) + countById(bank, id);
    const pair = Math.min(2, owned(563), Math.floor(owned(556) / 3));
    const casts = magic >= 45 ? Math.max(pair, Math.min(maxCasts, owned(563), Math.floor(owned(556) / 3))) : pair;
    if (magic >= 25 && casts && (owned(554) || (magic >= 31 && owned(557)) ||
        (magic >= 37 && owned(555)) || (magic >= 45 && owned(556) >= 5))) {
        take(563, casts - have(563));
        const airBuffer = maxCasts > 30 ? SLAYER_LOOT_LAW_AIR_BUFFER : 0;
        const airTarget = magic >= 45 ? Math.min(SLAYER_MAX_AIR_RUNES, (casts + airBuffer) * 5) : casts * 3;
        take(556, airTarget - have(556));
        const elemTarget = maxCasts > 30 ? casts + airBuffer : casts;
        take(554, elemTarget - have(554));
        if (magic >= 31) take(557, elemTarget - have(557));
        if (magic >= 37) take(555, elemTarget - have(555));
    }
    // Prayer potions keep the protection and both boosts on for the whole task, so fewer meals and a fuller pack.
    const potions = prayerDoses(pack) + prayerDoses(bank) >= SLAYER_LOW_PRAYER_DOSES;
    const first = potions && vialsFirst();
    // The key, the shield and the gem come last, so the pack keeps a slot for each of them that it lacks.
    const packRoom = first ? VIALS_FIRST_PACK - [DUSTY_KEY, ANTI_DRAGON_SHIELD, GEM].filter(id => !have(id) && !countById(equipment, id)).length : potions ? SLAYER_POTION_PACK - 3 : 20;
    let need = (first ? 3 : potions ? 4 : 6) - countById(pack, PLAIN_FOOD);
    for (const id of [385, 373, 379, 365, 361, 329, ...PLAIN_FOOD.filter(n => ![385, 373, 379, 365, 361, 329].includes(n))]) {
        if (need <= 0) break;
        need -= take(id, need);
    }
    // Withdraw already-banked Super Attack / Super Strength vials into spare slots (<= 20 total slots) for free combat DPS.
    const takeBoosts = (ids: readonly number[], maxVials: number) => {
        const heldVials = countById(pack, ids);
        let want = Math.min(maxVials - heldVials, Math.max(0, packRoom - usedSlots));
        for (const id of ids) {
            if (want <= 0) break;
            want -= take(id, want);
        }
    };
    if (first) takeBoosts(PRAYER_POTION_IDS, VIALS_FIRST);
    // Attack alone can fill the remaining slots. Keep one of each when both fit, then favour max hit.
    const strength = countById(pack, SUPER_STRENGTH_IDS);
    const room = packRoom - usedSlots;
    const reserveAttack = (room >= 2 || strength > 0) && !countById(pack, SUPER_ATTACK_IDS) && countById(bank, SUPER_ATTACK_IDS) > 0;
    takeBoosts(SUPER_STRENGTH_IDS, Math.min(potions ? 2 : 4, strength + room - Number(reserveAttack)));
    takeBoosts(SUPER_ATTACK_IDS, potions ? 2 : 4);
    if (potions && !first) takeBoosts(PRAYER_POTION_IDS, SLAYER_PRAYER_VIALS);
    // A Taverley task needs both items. Use spare room on this visit without displacing food or boosts
    // or forcing a bank trip when the master hands over the gem. A crowded pack gets the kit on assignment.
    // The bank-to-credit cases are extra:slayer-bank-taverley-blue-dragons, extra:slayer-bank-taverley-black-demons
    // and extra:slayer-bank-taverley-hellhounds. Subtract FIGHT_TICKS.fight from SLAYER_TASK_TICKS.ticks for the trip.
    const needShield = !have(ANTI_DRAGON_SHIELD) && !countById(equipment, ANTI_DRAGON_SHIELD);
    const slots = Number(!have(DUSTY_KEY)) + Number(needShield) + Number(!owned(GEM));
    if (owned(DUSTY_KEY) && (!needShield || owned(ANTI_DRAGON_SHIELD)) &&
        usedSlots + slots <= (first ? VIALS_FIRST_PACK : potions ? SLAYER_POTION_PACK : slayerPackLimit(holdsGamesNecklace(pack) || necklace !== undefined))) {
        if (!have(DUSTY_KEY)) take(DUSTY_KEY, 1);
        if (needShield) take(ANTI_DRAGON_SHIELD, 1);
    }
    return requests;
}

const armed = (s: Session) => {
    const weapon = s.sdk.getEquipment().find(i => i.slot === 3);
    return !!weapon && wornWeaponStyle(weapon.id) === 'melee';
};

export function slayerMinCoinReserve(ownedIds: ReadonlySet<number>): number {
    // An account with a Tier-1 melee weapon (Dragon dagger) buys only fares: Karamja boat 30 gp, Arhein rope 23 gp and
    // Shantay pass 5 gp. 100 gp cover them. The mirror shield does not count: 500 gp do not buy it, and the row skips its tasks.
    const hasTier1 = [...TIER1_MELEE_WEAPONS].some(id => ownedIds.has(id));
    return hasTier1 ? 100 : 500;
}

/** The protection stops the melee hits, so the body and legs give Prayer bonus and not armour. */
const slayerRobes = (s: Session) => prayerRobes([...s.sdk.getEquipment(), ...s.sdk.getInventory(), ...(s.bankObservation?.()?.items ?? s.bankView?.() ?? [])],
    { prayer: s.sdk.getSkill('Prayer')?.baseLevel ?? 1, defence: s.sdk.getSkill('Defence')?.baseLevel ?? 1 }, questFlags(s.client));

/** Whether the pack holds the fare, after one trip for coins when it does not. */
export async function fareHeld(lacks: () => boolean, fill: () => Promise<unknown>): Promise<boolean> {
    if (lacks()) await fill();
    return !lacks();
}

export const slayerBankTeleport = (p: Pos, pack: Stock, magic: number): boolean =>
    (inLighthouseCavern(p) || inTaverleyDungeon(p)) && canCastCamelot(pack, magic);

async function provision(s: Session, walk: Walk, stop: () => boolean, forceBank = false, maxCasts = 15, poison?: PoisonState) {
    const inv = () => s.sdk.getInventory();
    const ownedIds = (bank: Stock = s.bankView?.() ?? []) =>
        new Set([...s.sdk.getEquipment().map(i => i.id), ...inv().map(i => i.id), ...bank.map(i => i.id)]);
    const foodCount = countById(inv(), PLAIN_FOOD);
    const hp = s.sdk.getState()?.player?.hp ?? 99;
    const magic = s.sdk.getSkill('Magic')?.level ?? 1;
    const bankSnap = s.bankView?.() ?? [];
    const packOutOfTele = magic >= 25 && countById(inv(), 563) === 0 && countById(bankSnap, 563) >= 4
        && countById(inv(), 556) + countById(bankSnap, 556) >= 12;
    const lowFoodOrPoisoned = !!poison?.poisoned || foodCount === 0 || (foodCount < 2 && hp < 60);
    const packLimit = prayerDoses(inv()) > 0 ? vialsFirst() ? VIALS_FIRST_PACK : SLAYER_POTION_PACK : slayerPackLimit(holdsGamesNecklace(inv()));
    if (!forceBank && !lowFoodOrPoisoned && !packOutOfTele && armed(s) && inv().length <= packLimit && countById(inv(), 995) >= slayerMinCoinReserve(ownedIds())) return;
    const cavernTeleport = slayerBankTeleport(s.sdk.getState()?.player, inv(), magic);
    if (!cavernTeleport) await leaveCamp(s, walk, stop);
    const p = s.sdk.getState()?.player;
    if (!p) throw Error('Slayer bank start unknown');
    const bank = cavernTeleport ? SEERS_BANK : slayerBank(p, () => accountOf(s));
    if (!s.sdk.getState()?.bank.isOpen) await walk(bank, 4);
    if (!(await ensureBankOpen(s, { requireObservation: true, stop })).ok || stop()) throw Error('Slayer bank unavailable');
    let observedBank: Stock = s.bankView?.() ?? [];
    try {
        await depositPack(s, i => [995, GEM, EARMUFFS, MIRROR_SHIELD, LEAF_BLADED_SPEAR, GLARIAL_AMULET, DRAMEN_STAFF, DUSTY_KEY, ROPE, PASS, MONK_ROBE_TOP, MONK_ROBE_BOTTOM, 554, 555, 556, 557, 563].includes(i.id) || BOOST_POTION_IDS.has(i.id) || (PRAYER_POTION_IDS as readonly number[]).includes(i.id) || (GAMES_NECKLACE_IDS as readonly number[]).includes(i.id));
        const trainSkill = slayerTrainSkill(skill => s.sdk.getSkill(skill)?.baseLevel ?? 1);
        await reconcileCombatLoadout(s, { style: 'melee', trainSkill, bankOpen: true,
            leaveBankOpen: true, strict: true, label: 'Slayer', stop, pin: slayerRobes(s), loadout: { requireWeapon: true, allowSharedXp: true } });
        if (!armed(s) || stop()) throw Error('Slayer melee kit unavailable');
        observedBank = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank.items ?? observedBank;
        const requests = slayerWithdrawals(inv(), observedBank, s.sdk.getSkill('Magic')?.level, maxCasts, s.sdk.getEquipment());
        if (s.sdk.getEquipment().some(i => i.id === DRAGON_DAGGER) && countById(observedBank, WEAPON_POISON) > 0) requests.push({ id: WEAPON_POISON, amount: 1 });
        if (requests.length && !(await withdrawFastOrBot(s, requests)).ok) throw Error('Slayer bank withdrawal failed');
    } finally { if (s.sdk.getState()?.bank.isOpen) await s.bot.closeBank(); }
    // The bank is empty of coins here, so the knights pay the fare (fillPurse), as for the doses and the meals.
    const lacksFare = () => countById(inv(), 995) < slayerMinCoinReserve(ownedIds(observedBank));
    if (!await fareHeld(lacksFare, () => fillPurse(s, walk, stop, true))) throw Error('Slayer bank lacks fare and supply reserve');
    await poisonDragonDagger(s, stop);
    if (poison && !stop()) await maybeCurePoison(s, poison);
}

const ALFONSE = { x: 2793, z: 3188, level: 0 };
/** Six meals at Alfonse's prices, the boats and the coins that the next bank stop asks for. */
const MEAL_COINS = 1_500;
/** True for an account that has no fish in the pack or the bank and too few coins for Alfonse. */
export const mealCoinsShort = (pack: Stock, bank: Stock): boolean =>
    countById([...pack, ...bank], PLAIN_FOOD) === 0 && countById([...pack, ...bank], 995) < MEAL_COINS;
/**
 * Cooked fish from Alfonse in Brimhaven (brimhaven.inv karamja_fishrestaurant) for an account that holds none in the pack or
 * the bank: the eat guard eats only fish, and a run from 3 swordfish ate them before Slayer 99 (extra:slayer-row-sale-bare,
 * extra:slayer-buys-meals).
 */
export async function buySlayerMeals(s: Session, walk: Walk, stop: () => boolean, withdraw = withdrawFromNearestBank): Promise<number> {
    const held = (id: number | readonly number[]) => countById(s.sdk.getInventory(), id);
    const bank = s.bankView?.() ?? [];
    if (held(PLAIN_FOOD) || countById(bank, PLAIN_FOOD)) return 0;
    if (held(995) + countById(bank, 995) < MEAL_COINS) return 0;
    if (held(995) < MEAL_COINS) await withdraw(s, walk, stop, [{ id: 995, amount: MEAL_COINS - held(995) }], 'Slayer meals');
    await walk(ALFONSE, 3);
    if (stop() || !(await openShopAgain(s, /^alfonse the waiter$/i, stop)).success) return 0;
    try {
        for (const id of [379, 361, 373]) {
            const item = s.sdk.getState()?.shop.shopItems.find(i => i.id === id), before = held(id);
            const amount = item ? affordableBottles(6 - held(PLAIN_FOOD), item.count, item.buyPrice, held(995) - 100, 28 - s.sdk.getInventory().length) : 0;
            if (stop() || amount <= 0) continue;
            await s.bot.buyFromShop(item!, amount);
            await waitUntil(s, () => held(id) >= before + amount, { timeoutTicks: 8 });
        }
    } finally { await s.bot.closeShop(); }
    console.log('SLAYER_MEALS ' + JSON.stringify({ bought: held(PLAIN_FOOD), coins: held(995) }));
    return held(PLAIN_FOOD);
}

/** The laws, air runes and coins at each decision to refill the teleports. */
function logReload(s: Session, why: string, act: 'bank' | 'store' | 'purse' | 'none', more: object): void {
    const pack = s.sdk.getInventory(), bank = s.bankView?.() ?? [];
    const stock = (id: number) => [countById(pack, id), countById(bank, id)];
    console.log('SLAYER_RELOAD ' + JSON.stringify({ why, act, ...more, laws: stock(563), airs: stock(556), coins: stock(995) }));
}

export async function runSlayerTraining(s: Session, target: number, cap: number, interrupted: () => boolean, practiceCrowd?: PracticeCrowd, amuletXp?: number, atoll?: AtollTrip) {
    // A relog (waitOutCrowd) replaces `s`, whose ticks count from 0 again: `now` counts on.
    let relogTicks = 0, born = s.sdk.getState()?.player;
    const now = () => relogTicks + s.tick(), start = now();
    const poison: PoisonState = { seenTick: -1, poisoned: false, immuneUntil: -Infinity };
    // Ignore stale poison messages predating this session.
    for (const m of s.sdk.getState()?.gameMessages ?? []) {
        if ((m.tick ?? -1) > poison.seenTick) poison.seenTick = m.tick ?? -1;
    }
    const skill = () => s.sdk.getSkill('Slayer');
    const done = () => slayerGoal(skill(), target);
    const initial = skill()?.experience;
    const melee = ['Attack', 'Strength', 'Defence'].map(name => ({ name, startXp: s.sdk.getSkill(name)?.experience }));
    const points = () => s.sdk.getState()?.prayers?.prayerPoints ?? 0;
    // At the goal the way to the bank is the only cure for low Hitpoints.
    let atGoal = false;
    const stop = () => {
        const state = s.sdk.getState(), p = state?.player;
        return !p || !born || sessionDied(born, p) || p.isDead || (!atGoal && slayerHpSpent(p.hp, s.sdk.getInventory(), !!hpFloorOf(s))) || inWilderness(p.worldX, p.worldZ) ||
            now() - start >= cap || interrupted();
    };
    const walk: Walk = (p, radius, opts) => travel(s, p, radius, stop, opts);
    /** Logs out, runs `offline` and logs in again. False when the server refused the logout. */
    const relogAfter = async (label: string, offline: () => Promise<void>): Promise<boolean> => {
        const old = s, bank = old.bankView?.() ?? null;
        try {
            s = await relogSession(old, { beforeLogin: offline });
        } catch (error) {
            if (isRelogEnded(old)) throw error;
            console.log(label + ' refused ' + String(error).slice(0, 160));
            return false;
        }
        // The bank stays as it is while the account is logged out: without this view the next task starts with a bank trip.
        const view = s.bankView;
        s.bankView = () => view?.() ?? bank;
        relogTicks += old.tick();
        poison.immuneUntil -= old.tick();
        poison.seenTick = -1;
        born = s.sdk.getState()?.player;
        return true;
    };
    /** Waits logged out at the counter for the restock. */
    const waitForShelf = async (e: SlayerShelfEmpty): Promise<boolean> => {
        const clock = offlineClock({ live: process.env.SIM_LOCKSTEP !== '1', tick: () => s.tick() });
        if (!clock || !await relogAllowed(s)) return false;
        const waited = await relogAfter('SLAYER_SHELF_WAIT', () => clock.wait(e.wait));
        console.log('SLAYER_SHELF_WAIT ' + JSON.stringify({ id: e.id, wait: e.wait, waited }));
        return waited;
    };
    /** Waits logged out until the players of a camp leave room, and logs in again. Returns the last count. */
    const waitOutCrowd = async (name: string, site: Point, left: number, others: number): Promise<number> => {
        // In a camp the monsters hold the session in combat, and the server refuses the logout.
        if (!crowdLeaves(site, left, others) || resumesAtCamp(s.sdk.getState()?.player) || !await relogAllowed(s)) return others;
        const account = s.name, server = accountServer(account), live = isLiveWorld(server);
        const practice = practiceCrowd && { ...practiceCrowd, players: practiceCrowd.then ?? practiceCrowd.players };
        let wait: CrowdWait = { end: 'timeout', looks: 0, others };
        console.log('SLAYER_CROWD_WAIT ' + JSON.stringify({ task: name, left, others }));
        // Still logged in after a refusal: the crowd rule decides.
        if (!await relogAfter('SLAYER_CROWD_WAIT', async () => {
            wait = await waitCrowdGone({
                others, holds: n => crowdLeaves(site, left, n), stop: interrupted,
                count: async () => (await readSlayerCensus(account, server, practice))?.(name, slayerSiteBox(site)) ?? null,
                sleep: ms => live ? Bun.sleep(ms) : Promise.resolve(),
            });
            if (wait.end === 'stopped') throw Error('Slayer stopped in the crowd wait');
        })) return others;
        console.log('SLAYER_CROWD_WAIT ' + JSON.stringify({ task: name, left, ...wait }));
        return wait.others;
    };
    const highStage = target >= SLAYER_HIGH_STAGE_TARGET;
    let lawVisits = 0, airPurses = 0;
    let tasks = 0, kills = 0, skips = 0, weaponChecked = false, runesBought = false, kitBanked = false, taskFrom = start, crowded = false, kitTried = false;
    let lawPurseTried = false, stagePurseTried = false, chaeldarPurseFailed = false, monkRobesTried = false, necklaceFailed = false, mirrorTried = false;
    // A hunt that ended for food or a change of camp goes on with the same task.
    let resumeTask = false, atollStalled = false, shelfKey = '';
    while (!done()) {
        // A relog gives a new floor.
        hpFloorOf(s)?.configure({ resumes: () => !done() });
        if (stop()) throw Error('Slayer stopped by health, budget or owner hold');
        if (!hasSessionPrayerGuard(s.sdk) ||
            (born?.combatLevel ?? 0) < 70 || (s.sdk.getSkill('Prayer')?.baseLevel ?? 0) < 43 ||
            ['Attack', 'Strength'].some(k => (s.sdk.getSkill(k)?.baseLevel ?? 0) < 60)) {
            throw Error('Slayer needs combat 70, Attack and Strength 60, Prayer 43 with guard');
        }
        const remainingXp = Math.max(0, xpForLevel(target) - (skill()?.experience ?? 0));
        const atCamp = tasks === 0 && countById(s.sdk.getInventory(), GEM) > 0 && resumesAtCamp(s.sdk.getState()?.player);
        const startFlags = questFlags(s.client);
        const startCarriesStaff = countById(s.sdk.getInventory(), DRAMEN_STAFF) > 0;
        const startReachesChaeldar = canReachChaeldar(startCarriesStaff, startFlags);
        const startMaster = chooseSlayerMaster(
            remainingXp,
            startReachesChaeldar,
            countById(s.sdk.getInventory(), 995) + countById(s.bankView?.() ?? [], 995),
            [...s.sdk.getInventory(), ...(s.bankView?.() ?? [])],
            highStage ? SLAYER_TURAEL_FINISH_XP : 3_000,
        );
        const pNow = s.sdk.getState()?.player;
        const deferAltar = deferPreMasterAltar({
            highStage,
            preferred: startMaster,
            canLumbridge: canCastLumbridge(s.sdk.getInventory(), s.sdk.getSkill('Magic')?.level ?? 1),
            willAskMaster: !crowded && !atCamp && ((tasks > 0 && !resumeTask) || !countById(s.sdk.getInventory(), GEM)),
            inSafeExit: !!pNow && !inLighthouseCavern(pNow) && !inTrollGround(pNow) && !inZanarisRealm(pNow) && !inHellhoundChambers(pNow),
        });
        if (points() < 12 && !await maybeDrinkSlayerPrayer(s, false)) {
            if (deferAltar) {
                console.log('SLAYER_PRE_MASTER_ALTAR ' + JSON.stringify({ deferred: true, points: points(), master: startMaster }));
            } else {
                await rechargeSlayerPrayer(s, walk, stop, 'Slayer');
            }
        }
        if (stop() || (!deferAltar && points() < 12)) throw Error('Slayer needs at least 12 Prayer points before the next assignment');
        // Each hit closes the gem's dialog, so a login inside the lighthouse cavern leaves before it reads the task.
        if (tasks === 0 && inLighthouseCavern(s.sdk.getState()?.player)) {
            const guard = protectSessionPrayer(s.sdk, PROTECT.missiles, 'steady');
            try {
                await leaveCamp(s, walk, stop, false, true);
                await walk(SEERS_BANK, 4);
            } finally { guard?.release(); }
        }
        const maxCasts = remainingXp >= 150_000 ? 90 : 30;
        await maybeCurePoison(s, poison);
        // On full 1-99 runs, observe the bank once so pebble/amulet/shield/coins/runes are known.
        const bankUnknown = !atCamp && remainingXp >= 150_000 && !(s.bankView?.()?.length);
        const weaponCoins = () => weaponCoinsOf(weaponUpgradeOf(s, remainingXp));
        if (tasks === 0 && !bankUnknown && atGuildStore(s.sdk.getState()?.player)) runesBought = await maybeBuyTeleportRunes(s, remainingXp, walk, stop, weaponCoins());
        const potionStop = !atCamp && slayerPotionStopDue(s.sdk.getInventory(), s.bankView?.() ?? [], remainingXp);
        await provision(s, walk, stop, bankUnknown || kitBanked || potionStop, maxCasts, poison);
        kitBanked = false;
        if (!atCamp && highStage && !stagePurseTried) {
            const inv0 = s.sdk.getInventory(), eq0 = s.sdk.getEquipment(), bank0 = s.bankView?.() ?? [];
            const owned0 = [...inv0, ...eq0, ...bank0];
            const stagePurse = slayerPurseGoal({
                coins: countById(inv0, 995) + countById(bank0, 995),
                thieving: s.sdk.getSkill('Thieving')?.baseLevel ?? 1,
                reachesChaeldar: canReachChaeldar(countById(inv0, DRAMEN_STAFF) > 0, questFlags(s.client)),
                owned: owned0,
                remainingXp,
                ownsMirror: owned0.some(i => i.id === MIRROR_SHIELD),
                foodHeal: slayerFoodHeal(inv0) + slayerFoodHeal(bank0),
                laws: countById(inv0, 563) + countById(bank0, 563),
                magic: s.sdk.getSkill('Magic')?.level ?? 1,
                hp: s.sdk.getState()?.player?.hp,
                stageDone: stagePurseTried,
                highStage,
            });
            if (stagePurse?.reason === 'stage') {
                stagePurseTried = true;
                console.log('SLAYER_PURSE_DECISION ' + JSON.stringify({ ...stagePurse, coins: countById(inv0, 995) + countById(bank0, 995) }));
                await fillPurse(s, walk, stop, true, stagePurse.goal, 'stage');
            }
        }
        if (!countById(s.sdk.getInventory(), PLAIN_FOOD)) {
            // The knights pay the meals of an account with too few coins. Case extra:slayer-no-food-no-coins.
            if (mealCoinsShort(s.sdk.getInventory(), s.bankView?.() ?? [])) await fillPurse(s, walk, stop, true, SLAYER_PURSE_GOAL, 'meals');
            await buySlayerMeals(s, walk, stop);
        }
        if (!countById(s.sdk.getInventory(), PLAIN_FOOD)) {
            const paid = countById([...s.sdk.getInventory(), ...(s.bankView?.() ?? [])], 995) >= MEAL_COINS;
            const mealWait = paid && !stop() ? nextWait(`slayer-meals:${s.name}`, SHELF_WAITS) : 0;
            throw Error('Slayer needs food' + (mealWait ? ' contested shelf of Alfonse ' + waitRestockText(growingWait(300, mealWait)) : ''));
        }
        clearWaits(`slayer-meals:${s.name}`);
        if (atCamp) {
            console.log('SLAYER_RESUME at camp');
        } else if (!weaponChecked) {
            weaponChecked = true;
            const upgrade = weaponUpgradeOf(s, remainingXp);
            if (!runesBought && upgrade !== 'dragon_dagger') {
                runesBought = await maybeBuyTeleportRunes(s, remainingXp, walk, stop, weaponCoins());
            }
            if (highStage && !monkRobesTried) {
                const ownedSet = new Set([...s.sdk.getInventory(), ...s.sdk.getEquipment(), ...(s.bankView?.() ?? [])].map(i => i.id));
                const wantRobes = shouldFetchMonkRobes({
                    highStage,
                    remainingXp,
                    prayerLevel: s.sdk.getSkill('Prayer')?.baseLevel ?? 1,
                    ownedIds: ownedSet,
                    currentPrayerBonus: wornPrayerBonus(s.sdk.getEquipment()),
                    freeSlots: 28 - s.sdk.getInventory().length,
                    tried: monkRobesTried,
                });
                console.log('SLAYER_MONK_ROBES_DECISION ' + JSON.stringify({ wantRobes, remainingXp, prayerBonus: wornPrayerBonus(s.sdk.getEquipment()), freeSlots: 28 - s.sdk.getInventory().length }));
                if (wantRobes) {
                    monkRobesTried = true;
                    await fetchMonkRobes(s, walk, stop);
                }
            }
            const owned = [...s.sdk.getInventory(), ...s.sdk.getEquipment(), ...(s.bankView?.() ?? [])];
            const necklace = necklaceFailed ? null : planGamesNecklace({
                remainingXp,
                count: id => countById(owned, id),
                crafting: s.sdk.getSkill('Crafting')?.level ?? 1,
                magic: s.sdk.getSkill('Magic')?.level ?? 1,
                buyMould: highStage,
                coins: countById(s.sdk.getInventory(), 995) + countById(s.bankView?.() ?? [], 995),
                highStage,
            });
            // The market door leads from the dagger to Chaeldar, so the runes and the necklace come before it.
            if (upgrade === 'dragon_dagger' && (necklace || !runesBought) && await packDragonDagger(s, walk, stop, necklace?.parts) && !runesBought) {
                runesBought = await maybeBuyTeleportRunes(s, remainingXp, walk, stop, weaponCoins());
            }
            if (necklace && !(await makeGamesNecklace(s, necklace, walk, stop))) necklaceFailed = true;
            await maybeUpgradeWeapon(s, upgrade, walk, stop);
            const crafted = await maybeMakeAmulet(s, amuletXp ?? remainingXp, walk, stop);
            if (!runesBought && await maybeBuyTeleportRunes(s, remainingXp, walk, stop) || crafted) {
                await provision(s, walk, stop, true, maxCasts);
            }
        } else if (highStage && !necklaceFailed && !holdsGamesNecklace([...s.sdk.getInventory(), ...(s.bankView?.() ?? [])])) {
            const owned = [...s.sdk.getInventory(), ...s.sdk.getEquipment(), ...(s.bankView?.() ?? [])];
            const necklace = planGamesNecklace({
                remainingXp,
                count: id => countById(owned, id),
                crafting: s.sdk.getSkill('Crafting')?.level ?? 1,
                magic: s.sdk.getSkill('Magic')?.level ?? 1,
                buyMould: true,
                coins: countById(s.sdk.getInventory(), 995) + countById(s.bankView?.() ?? [], 995),
                highStage: true,
            });
            if (necklace && !(await makeGamesNecklace(s, necklace, walk, stop))) necklaceFailed = true;
        }
        const airsOwned = countById([...s.sdk.getInventory(), ...(s.bankView?.() ?? [])], 556), lawsOwned = countById([...s.sdk.getInventory(), ...(s.bankView?.() ?? [])], 563);
        if (!atCamp && airsOwned < SLAYER_LOW_AIRS && lawsOwned >= 8) {
            const pack = s.sdk.getInventory(), bank = s.bankView?.() ?? [];
            const goal = airPurseGoal(remainingXp, lawsOwned, airsOwned, countById(pack, 995), countById(bank, 995),
                countById([...pack, ...bank, ...s.sdk.getEquipment()], MIRROR_SHIELD) > 0,
                shelfNow(readShopSeenFor(s.name, "Aubury's Rune Shop"), 556, { stock: AUBURY_SHELF, refillTicks: 10 }) ?? undefined);
            const purse = goal > 0 && airPurses < 2;
            logReload(s, 'airs', purse ? 'purse' : 'store', { goal });
            if (purse) { airPurses++; await fillPurse(s, walk, stop, true, goal, 'airs'); }
            if (await maybeBuyTeleportRunes(s, remainingXp, walk, stop)) {
                await provision(s, walk, stop, true, maxCasts);
            }
        }
        // Two visits are enough: a store that sold too few laws refills one in 300 ticks.
        if (!atCamp && highStage && lawVisits < 2 && !lawPurseTried && s.bankView?.()?.length) {
            const all = [...s.sdk.getInventory(), ...(s.bankView?.() ?? [])];
            const goal = lawPurseGoal(remainingXp, s.sdk.getSkill('Magic')?.level ?? 1, countById(all, 563), countById(all, 995), s.sdk.getSkill('Thieving')?.baseLevel ?? 1);
            if (goal > 0) { lawPurseTried = true; await fillPurse(s, walk, stop, true, goal, 'laws'); }
        }
        if (!atCamp && lawVisits < 2 && await maybeBuyLaws(s, remainingXp, walk, stop, highStage)) {
            lawVisits++;
            await provision(s, walk, stop, true, maxCasts, poison);
        }
        const carriesStaff = countById(s.sdk.getInventory(), DRAMEN_STAFF) > 0;
        const reachesChaeldar = canReachChaeldar(carriesStaff, questFlags(s.client));
        if (!atCamp) {
            const invP = s.sdk.getInventory(), bankP = s.bankView?.() ?? [], ownedP = [...invP, ...bankP];
            const pursePlan = slayerPurseGoal({
                coins: countById(invP, 995) + countById(bankP, 995),
                thieving: s.sdk.getSkill('Thieving')?.baseLevel ?? 1,
                reachesChaeldar,
                owned: ownedP,
                remainingXp,
                ownsMirror: [...ownedP, ...s.sdk.getEquipment()].some(i => i.id === MIRROR_SHIELD),
                foodHeal: slayerFoodHeal(invP) + slayerFoodHeal(bankP),
                laws: countById(invP, 563) + countById(bankP, 563),
                magic: s.sdk.getSkill('Magic')?.level ?? 1,
                hp: s.sdk.getState()?.player?.hp,
                stageDone: true,
                highStage,
            });
            if (pursePlan && !(pursePlan.reason === 'chaeldar' && chaeldarPurseFailed)) {
                console.log('SLAYER_PURSE_DECISION ' + JSON.stringify({ ...pursePlan, coins: countById(invP, 995) + countById(bankP, 995) }));
                const ok = await fillPurse(s, walk, stop, pursePlan.reason === 'chaeldar', pursePlan.goal, pursePlan.reason);
                if (!ok && pursePlan.reason === 'chaeldar') chaeldarPurseFailed = true;
            }
        }
        const finishXp = highStage ? SLAYER_TURAEL_FINISH_XP : 3_000;
        const totalCoinsNow = countById(s.sdk.getInventory(), 995) + countById(s.bankView?.() ?? [], 995);
        const preferred = chooseSlayerMaster(remainingXp, reachesChaeldar, totalCoinsNow, [...s.sdk.getInventory(), ...(s.bankView?.() ?? [])], finishXp);
        console.log('SLAYER_MASTER ' + JSON.stringify({ master: preferred, remainingXp, reachesChaeldar, coins: totalCoinsNow, finishXp }));
        const earlyMirror = async (masterName: string) => {
            const invM = s.sdk.getInventory(), eqM = s.sdk.getEquipment(), bankM = s.bankView?.() ?? [];
            const ownsMirror = eqM.some(i => i.id === MIRROR_SHIELD) || countById(invM, MIRROR_SHIELD) > 0 || countById(bankM, MIRROR_SHIELD) > 0;
            const keepCoins = slayerCoinReserve(remainingXp, s.sdk.getSkill('Magic')?.baseLevel ?? 1, countById(invM, 563) + countById(bankM, 563));
            const want = shouldBuyMirrorShieldEarly({
                highStage,
                remainingXp,
                defenceLevel: s.sdk.getSkill('Defence')?.baseLevel ?? 1,
                slayerLevel: skill()?.baseLevel ?? 1,
                ownsMirror,
                packLen: invM.length,
                coins: countById(invM, 995),
                keepCoins,
                tried: mirrorTried,
            });
            if (!want) return;
            mirrorTried = true;
            let bought = false, why: string | undefined;
            try {
                const opened = await openShopAgain(s, new RegExp('^' + masterName + '$', 'i'), stop);
                if (!opened.success) throw Error('shop unavailable: ' + opened.message);
                try {
                    const item = s.sdk.getState()?.shop.shopItems.find(i => i.id === MIRROR_SHIELD);
                    const cash = countById(s.sdk.getInventory(), 995);
                    if (!item || item.count < 1 || item.buyPrice <= 0 || item.buyPrice > cash - 60) throw Error('mirror shield unavailable');
                    await s.bot.buyFromShop(item, 1);
                    bought = await waitUntil(s, () => countById(s.sdk.getInventory(), MIRROR_SHIELD) > 0, { timeoutTicks: 8 });
                } finally { await s.bot.closeShop(); }
            } catch (e) {
                if (stop()) throw e;
                why = e instanceof Error ? e.message : String(e);
            }
            console.log('MILESTONE slayer mirror-shield ok=' + bought + ' master=' + masterName + ' coins=' + countById(s.sdk.getInventory(), 995) + (why ? ' why=' + why : ''));
        };
        const talkOpts: MasterTalkOpts = { highStage, target, earlyMirror };
        // One read of the feed during the walk to the master counts the players at every camp. It costs no tick.
        let census: Census | null = null;
        let censusRead = false;
        void readSlayerCensus(s.name, accountServer(s.name), practiceCrowd).then(c => { census = c; censusRead = true; });
        const count = (name: string, site: Point) => census?.(name, slayerSiteBox(site)) ?? 0;
        let task = crowded ? await talkToMaster(s, 'turael', walk, stop, true, talkOpts) : await assignment(s, walk, stop, tasks === 0 || resumeTask, preferred, talkOpts);
        crowded = false;
        // A resumed task reads the gem in a few ticks and has no walk to hide the read.
        if (!censusRead) await waitUntil(s, () => censusRead, { timeoutTicks: 10 });
        const eq = s.sdk.getEquipment();
        const inv = s.sdk.getInventory();
        const bank = s.bankView?.() ?? [];
        const owned = (id: number) => eq.some(i => i.id === id) || countById(inv, id) > 0 || countById(bank, id) > 0;
        const flags = questFlags(s.client) ?? [];
        const questDone = (re: RegExp) => flags.some(f => re.test(f.name) && f.state === 'complete');
        const skipOpts = {
            hasWaterfallAccess: owned(GLARIAL_AMULET) || owned(GLARIAL_PEBBLE),
            hasMirrorShield: owned(MIRROR_SHIELD),
            scimitar: owned(DRAGON_SCIMITAR) || owned(WHIP),
            defenceLevel: s.sdk.getSkill('Defence')?.baseLevel ?? 1,
            coins: countById(inv, 995),
            slayerLevel: skill()?.baseLevel ?? 1,
            hasLegendsAccess: questDone(/^legends/i),
            hasLighthouseAccess: questDone(/^horror from the deep/i) && dagannothFoodEnough(slayerFoodHeal(inv) + slayerFoodHeal(bank), task.left)
                && Object.entries(STRONG_CAMP_LEVELS).every(([k, level]) => (s.sdk.getSkill(k)?.baseLevel ?? 1) >= level),
            // On foot the camp is past Turael: the stile, the rocks (Troll Stronghold) and the cave under Death Plateau.
            hasTrollAccess: questDone(/^troll stronghold/i),
            hasDustyKey: owned(DUSTY_KEY), dragonSlayerDone: questDone(/^dragon slayer/i),
            hasAntiDragonShield: owned(ANTI_DRAGON_SHIELD),
            hasLeafBladedSpear: owned(LEAF_BLADED_SPEAR),
            whipReady: eq.some(i => i.id === 4151) || (countById(inv, 4151) > 0 && (s.sdk.getSkill('Attack')?.baseLevel ?? 1) >= 70),
            attackLevel: s.sdk.getSkill('Attack')?.baseLevel ?? 1,
            totalCoins: countById(inv, 995) + countById(bank, 995),
            keepCoins: slayerCoinReserve(remainingXp, s.sdk.getSkill('Magic')?.baseLevel ?? 1, countById(inv, 563) + countById(bank, 563)),
            antipoisonPaid: houndDosesPaid(task.left, countById(inv, 995) + countById(bank, 995), [...inv, ...bank]),
            atCamp, left: task.left, remainingXp,
        };
        const kit = kitTried ? [] : taverleyKitDue(task.name, skipOpts, inv.length);
        if (kit.length) {
            kitTried = true;
            if (await regainTaverleyKit(s, kit, walk, stop)) skipOpts.hasAntiDragonShield = skipOpts.hasDustyKey = true;
        }
        if (shouldSkipSlayerTask(task.name, skipOpts)) {
            skips++;
            console.log('MILESTONE slayer skip=' + task.name + ' left=' + task.left);
            task = await talkToMaster(s, 'turael', walk, stop, true, talkOpts);
        }
        const siteFor = (name: string, left: number) => {
            if (!Object.hasOwn(ALL_SLAYER_CAMPS, name)) throw Error('unsupported Slayer assignment ' + name);
            const level = (k: string) => s.sdk.getSkill(k)?.baseLevel ?? 1, stock = [...s.sdk.getInventory(), ...s.sdk.getEquipment(), ...(s.bankView?.() ?? [])];
            const guards = name === 'monkeys' && atollGuardsPay({ stalled: atollStalled, trip: !!atoll, questDone: questDone(/^monkey madness/i), owns: id => stock.some(i => i.id === id), level,
                casts: Math.min(countById(stock, 563), countById(stock, 557), Math.floor(countById(stock, 556) / 3)), left });
            const camps = [...(guards ? [ATOLL_GUARD_CAMP] : []), ...slayerCamps(name as SlayerTaskName, level)], others = camps.map(c => count(name, c));
            const i = pickSlayerSite(camps, others, left);
            return { site: camps[i]!, others: others[i]! };
        };
        let at = siteFor(task.name, task.left);
        if (turaelReplaces(task.name)) at.others = await waitOutCrowd(task.name, at.site, task.left, at.others);
        if (turaelReplaces(task.name) && crowdLeaves(at.site, task.left, at.others)) {
            skips++;
            console.log('MILESTONE slayer skip=' + task.name + ' left=' + task.left + ' others=' + at.others);
            task = await talkToMaster(s, 'turael', walk, stop, true, talkOpts);
            at = siteFor(task.name, task.left);
        }
        const activeName = task.name as SlayerTaskName;
        console.log('SLAYER_TASK_START ' + JSON.stringify({ task: activeName, left: task.left, site: [at.site.x, at.site.z], others: at.others }));
        if (!atCamp && slayerTaskLaws(activeName, task.left) > teleportCasts(s.sdk.getInventory())) {
            const due = lawReloadDue(activeName, task.left, s.sdk.getInventory(), s.bankView?.() ?? [], s.sdk.getSkill('Magic')?.level ?? 1);
            logReload(s, activeName, due ? 'bank' : 'none', { left: task.left, need: slayerTaskLaws(activeName, task.left) });
            if (due) await provision(s, walk, stop, true, maxCasts, poison);
        }
        if (activeName === 'cave crawlers' && points() < crawlerPrayer(task.left)) {
            await rechargeSlayerPrayer(s, walk, stop, 'Slayer crawlers');
            if (stop() || points() < crawlerPrayer(task.left)) throw Error('Slayer crawler Prayer reserve unavailable');
        } else if (HIGH_HP_TASKS.has(activeName) && !prayerDoses(s.sdk.getInventory()) && points() < Math.min(25, (s.sdk.getSkill('Prayer')?.baseLevel ?? 43) - 2)) {
            await rechargeSlayerPrayer(s, walk, stop, 'Slayer ' + activeName);
        }
        const before = skill()!.experience;
        const crowd: HuntSite = { site: at.site, leave: false, atoll };
        const escapes = hpFloorOf(s)?.stats().escapes ?? 0;
        let credited = 0;
        try {
            credited = await hunt(s, { name: activeName, left: task.left }, done, stop, walk, poison, remainingXp, crowd, highStage);
        } catch (e) {
            if (e instanceof SlayerShelfEmpty) {
                shelfKey = `slayer-shelf:${s.name}:${e.id}`;
                const end = shelfEnd(e, nextWait(shelfKey, SHELF_WAITS));
                if (end instanceof SlayerShelfEmpty && await waitForShelf(end)) {
                    resumeTask = true;
                    continue;
                }
                if (!turaelReplaces(activeName)) throw end;
                console.log('MILESTONE slayer skip=' + activeName + ' left=' + task.left + ' shelf=' + e.id);
                clearWaits(shelfKey);
                resumeTask = false;
                crowded = true;
                skips++;
                continue;
            }
            // The floor refuses each walk during its escape, so the hunt ends in the middle of a step. The teleport ends the escape.
            if ((hpFloorOf(s)?.stats().escapes ?? 0) === escapes || !await waitUntil(s, () => !hpFloorOf(s)?.escaping(), { timeoutTicks: 12 })) throw e;
            console.log('SLAYER_ESCAPED ' + JSON.stringify({ task: activeName, hp: s.sdk.getState()?.player?.hp, error: String(e).slice(0, 120) }));
            crowd.food = true;
        }
        resumeTask = !!(crowd.food || crowd.atollStalled);
        atollStalled = activeName === 'monkeys' && resumeTask && (atollStalled || !!crowd.atollStalled);
        clearWaits(shelfKey);
        if (crowd.leave) { crowded = true; skips++; }
        if (!stop()) await maybeCurePoison(s, poison);
        kills += credited;
        tasks++;
        chaeldarPurseFailed = false;
        kitBanked = taskKitBanked(s.bankView?.() ?? [], [...s.sdk.getInventory(), ...s.sdk.getEquipment()]);
        console.log('MILESTONE slayer task=' + activeName + ' credited=' + credited + ' xp=' + (skill()!.experience - before));
        console.log('SLAYER_TASK_TICKS ' + JSON.stringify({ task: activeName, ticks: now() - taskFrom, at: now() - start, laws: countById(s.sdk.getInventory(), 563) + countById(s.bankView?.() ?? [], 563) }));
        taskFrom = now();
    }
    atGoal = true;
    await slayerHandOver(s, walk, stop, poison);
    // The next row keeps this session: its Hitpoints are not planned.
    hpFloorOf(s)?.configure({ plannedLowHp: undefined, resumes: undefined });
    const meleeXp = Object.fromEntries(melee.map(({ name, startXp }) => {
        const endXp = s.sdk.getSkill(name)?.experience;
        return [name, startXp == null || endXp == null ? null : endXp - startXp];
    }));
    return { tasks, kills, skips, xp: skill()!.experience - initial!, level: skill()!.baseLevel, ticks: now() - start, meleeXp };
}

export function parseSlayerTrainingArgs(argv: readonly string[], envCap = process.env.CAP) {
    const [account, ...args] = argv;
    const caps = args.filter(a => a.startsWith('CAP='));
    const crowds = args.filter(a => a.startsWith('CROWD='));
    const grinds = args.filter(a => a.startsWith('AMULET_XP='));
    const levels = args.filter(a => !a.startsWith('CAP=') && !a.startsWith('CROWD=') && !a.startsWith('AMULET_XP='));
    const amuletXp = grinds[0] === undefined ? undefined : Number(grinds[0].slice(10));
    const cap = Number(caps[0]?.slice(4) ?? envCap ?? 1_500_000), target = Number(levels[0] ?? 99);
    const crowd = crowds[0] === undefined ? undefined : /^CROWD=([a-z ]+):(\d+)(?:,(\d+))?$/.exec(crowds[0]);
    if (!account || levels.length > 1 || crowds.length > 1 || crowd === null || grinds.length > 1 || (amuletXp !== undefined && !(amuletXp > 0)) || caps.length > 1 || !Number.isSafeInteger(cap) || cap < 1 || !Number.isSafeInteger(target) || target < 2 || target > 99) {
        throw Error('Usage: bun scripts/route/slayer-training.ts <account> [targetLevel=99] [CAP=ticks] [CROWD=<task>:<players>[,<players at the next looks>], practice only] [AMULET_XP=<Slayer XP that prices the amulet, benches only>]');
    }
    return { account, cap, target, ...(crowd ? { crowd: { task: crowd[1]!, players: Number(crowd[2]), ...(crowd[3] ? { then: Number(crowd[3]) } : {}) } } : {}), ...(amuletXp === undefined ? {} : { amuletXp }) };
}

export async function runSlayerTrainingCli(argv: readonly string[] = process.argv.slice(2), atoll?: AtollTrip) {
    const { account, cap, target, crowd, amuletXp } = parseSlayerTrainingArgs(argv);
    const holds = stopFilePaths(account);
    if (isStopFilePresent(account, holds)) throw Error('Slayer owner stop before login');
    const s = await openBot(account);
    const offShop = hasIronmanLossGate(s.client) ? attachIronmanShopGuard(s, { account }) : undefined;
    let stopped = false;
    // The watch follows the new session of a crowd wait.
    const watch = watchWorkerStop(s, () => stopped, holds);
    const interrupt = () => { stopped = true; };
    process.once('SIGINT', interrupt);
    process.once('SIGTERM', interrupt);
    let detail: string, ok = false;
    try {
        const result = await runSlayerTraining(s, target, cap, watch.isStopped, crowd, amuletXp, atoll);
        detail = JSON.stringify({ ...result, levels: {
            Attack: s.sdk.getSkill('Attack')?.baseLevel, Strength: s.sdk.getSkill('Strength')?.baseLevel,
            Defence: s.sdk.getSkill('Defence')?.baseLevel, Hitpoints: s.sdk.getSkill('Hitpoints')?.baseLevel,
        } });
        ok = true;
    } catch (e) {
        detail = String(e);
    } finally {
        offShop?.();
        process.off('SIGINT', interrupt);
        process.off('SIGTERM', interrupt);
    }
    return await finish([s], ok, 'Slayer ' + detail);
}

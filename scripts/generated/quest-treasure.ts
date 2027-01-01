// Desert Treasure from any state of the quest. The Dig Site, The Tourist Trap, Temple of Ikov, Priest in Peril, Waterfall
// Quest and Troll Stronghold must be complete; Magic 59 for the blasts, Thieving 53, Firemaking 50, Prayer 43.
// Reward: 3 QP, 500,172 Magic XP after the server rate of 25 (dt_azzanadra.rs2 stat_advance 200069), and Ancient Magicks.
// The three words of the quest (varps 440 to 442) are transmitted, so a new login goes on where the last one stopped.
// packages/workers/src/quest/treasure.ts reads them and names the next leg.
// Bench: extra:treasure-live-rest plays it from the bank of a live account, extra:treasure-row-live the row with its goods, extra:treasure-dessous-bolts
// the vampire with bolts and lobsters, and extra:treasure-damis-runes the last guardian after the runes ran out. Law runes:
// extra:treasure-live-rest-laws has 22 for the whole quest, extra:treasure-ice-law-shop buys them, extra:treasure-ice-no-laws walks.
// ONLY=<leg> plays one leg and ends: smoke, ice, blood, shadow (Rasool, the chest, the ring and Damis), chest or start.
import { openQuest } from './quest-lib';
import {
    BLOOD, DAMIS_HALL, DAMIS_SPAWN, kiteStep, FIRE_BLAST, ICE, OBELISKS, POT_IDS, SHADOW, SPELLBOOK_VARP, TREASURE, TREASURE_ITEM as ITEM, TREASURE_VARPS, WATER_BLAST, WATER_BOLT, banked, boltsFor, deathsKept, runesLast,
    FIRE_BOLT, FIRE_BOLT_CHAOS, bestPot, blastCasts, buyRunesForDamis, damisHp, inDamisZone, ingredientsLeft, nextLeg, potStep, readTreasure, runesFor, spellFor, type Diamond, type Guardian, type GuardianSpell, type Leg,
} from '../../packages/workers/src/quest/treasure';
import { buyFromNpcShop, closeBankChecked, depositAllExcept, openBankChecked, prepHandle, unequipAll, withdrawIdsChecked } from '../../packages/workers/src/quest/prep-utils';
import { lightFire, takeAshes } from '../../packages/workers/src/gather/foraging';
import { chopRiverLog } from '../../packages/workers/src/gather/river-fire';
import { WOODCUTTING_AXES_DESC } from '../../packages/workers/src/gather/tools';
import { questSail } from '../../packages/workers/src/quest/helpers';
import { inKharidDesert } from '../../packages/workers/src/quest/sweep-plan';
import { isMorytaniaTile, reachStart } from '../../packages/workers/src/quest/sweep-travel';
import { walkFromBank } from '../../packages/core/src/bank-trip';
import { shelfStop } from '../../packages/core/src/shop-seen';
import { accountServer } from '../../packages/core/src/quest-complete';
import { bankStock, itemName } from '../../packages/core/src/trip';
import { rechargePrayerNearest } from '../../packages/core/src/altar';
import { getWorld } from '../../packages/core/src/bot';
import { sessionPoisoned } from '../../packages/core/src/sustain';
import { DEATH_REFILL_TICKS, LAW_REFILL_TICKS, runGuildRunes } from '../../packages/workers/src/market/spare-alch';
import { crossTrollArena, TROLL_ARENA_WEST } from '../../packages/workers/src/combat/slayer-training';
import { clearShelfWaits, shelfWaitText } from '../../packages/core/src/wait-offline';
import { declarePlannedWait } from '../../packages/core/src/status';
import { stealAtBakerTuck } from '../../packages/workers/src/gather/baker-tuck';
import { componentId } from '../../packages/core/src/logout';
import { mealsOwned, stockSlayerMeals } from '../route/morytania-prep';

type Spot = { x: number; z: number; level?: number; tol?: number };
type Fixed = { id: number; x: number; z: number };
const ARCHAEOLOGIST: Spot = { x: 3178, z: 3042 };
const TERRY: Spot = { x: 3355, z: 3334 };
const BARTENDER: Spot = { x: 3159, z: 2980 };
// Goods that lie beside the way: a tray of the Digsite gives charcoal in one search of eleven (area_digsite.rs2 specimen_tray)
// to who has a sample jar, the spice seller of East Ardougne has one spice, and Dunstan spikes climbing boots for an iron bar.
const JAR_CUPBOARD = { x: 3354, z: 3332, stand: { x: 3355, z: 3333, tol: 1 } };
const SPECIMEN_TRAY: Fixed = { id: 2375, x: 3353, z: 3386 };
const MASK_CUPBOARD = { x: 2574, z: 3334 };
const LOGS = 1511;
/** Normal trees near the market of East Ardougne. */
const MARKET_TREES: Spot = { x: 2664, z: 3289, tol: 2 };
const SMITHY_DOOR = { x: 2921, z: 3571 };
const DUNSTAN: Spot = { x: 2919, z: 3574 };
const STRENGTH_AMULET = 1725;
const JAR = 669, CLIMBING_BOOTS = 3105, IRON_BAR = 2351;
const EBLIS: Spot = { x: 3185, z: 2982 };
const EBLIS_HILL: Spot = { x: 3214, z: 2954 };
const SHANTAY_BANK = { x: 3308, z: 3120, level: 0 };
const PASS_NORTH: Spot = { x: 3304, z: 3119, tol: 1 };
const PASS: Fixed = { id: 2693, x: 3304, z: 3116 };
const RASOOL: Spot = { x: 2535, z: 3431 };
const TROLL_CHILD: Spot = { x: 2836, z: 3739, tol: 2 };
const MALAK: Spot = { x: 3497, z: 3477 };
const RUANTUN: Spot = { x: 3112, z: 9688 };
// The way down to him: the trapdoor in the north of Draynor, open for a while after the first click (vampire_trapdoor.rs2).
const SEWER_TRAP = { x: 3084, z: 3272 };
// Eblis' house has one way in, a curtain that the walker does not open.
const CURTAIN = { x: 3182, z: 2984 };
const HIGH_PRIEST: Spot = { x: 2851, z: 3348 };
const SEERS_BANK = { x: 2725, z: 3491, level: 0 };
const DRAYNOR_BANK = { x: 3093, z: 3243, level: 0 };
const VARROCK_EAST_BANK = { x: 3253, z: 3421, level: 0 };
const CANIFIS_BANK = { x: 3512, z: 3480, level: 0 };
const GRAVE: Fixed = { id: 6437, x: 3568, z: 3401 };
const GRAVE_SIDE: Spot = { x: 3570, z: 3400, tol: 1 };
const GARLIC_CUPBOARD: Spot = { x: 3096, z: 3269, level: 1 };
const WELL: Fixed = { id: 6279, x: 3310, z: 2962 };
const WELL_ROPE: Fixed = { id: 6439, x: 3205, z: 9379 };
// NE, SE, SW, NW as the server numbers them, with the tile to light each from. SE and NE first, then the two beside the
// chest: 731 tiles in all and 381 from the first flame to the chest. A torch burns 500 ticks (dt_smoke.rs2).
const TORCHES: readonly (Fixed & { bit: number; stand: Spot })[] = [
    { bit: 1, id: 6407, x: 3321, z: 9355, stand: { x: 3320, z: 9355 } }, { bit: 0, id: 6405, x: 3323, z: 9398, stand: { x: 3322, z: 9399 } },
    { bit: 3, id: 6411, x: 3207, z: 9395, stand: { x: 3207, z: 9396 } }, { bit: 2, id: 6409, x: 3204, z: 9350, stand: { x: 3205, z: 9350 } },
];
const BURNT_CHEST: Fixed = { id: 6420, x: 3248, z: 9364 };
const FIRE_GATE: Fixed = { id: 6451, x: 3305, z: 9375 };
const inFareedRoom = (x: number, z: number) => x >= 3305 && x <= 3325 && z >= 9361 && z <= 9393;
const LAHEEB_CHEST: Fixed = { id: 6448, x: 3169, z: 2967 };
const SHADOW_LADDER: Fixed = { id: 6560, x: 2547, z: 3421 };
const ICE_GATE: Fixed = { id: 5043, x: 2838, z: 3739 };
const ICE_CAVE: Fixed = { id: 6440, x: 2868, z: 3718 };
const KAMIL_WAY: readonly Spot[] = [{ x: 2895, z: 3728, tol: 2 }, { x: 2896, z: 3740, tol: 2 }, { x: 2897, z: 3751, tol: 2 }, { x: 2889, z: 3760, tol: 2 }];
const KAMIL_ZONE: Spot = { x: 2875, z: 3756, tol: 1 };
// Kamil waits at 2855,3757. The wolves stand east of the zone that calls him and come back after 20 ticks.
const KAMIL_REACH: Spot = { x: 2864, z: 3757 };
// Inside the ice gate, out of the wind.
// The west edge of the ice trolls: from here a blast reaches the spawns to x 2859.
const TROLL_FIELD: Spot = { x: 2849, z: 3733 };
const LEDGE: Fixed = { id: 6455, x: 2837, z: 3804 };
const SMALL_GATE: Fixed = { id: 6461, x: 2853, z: 3808 };
const ZAROS_ALTAR: Fixed = { id: 6552, x: 3232, z: 9311 };
/** Beside the altar once the quest is done (dia_down). It leads to the south side of the pyramid. */
const HALL_PORTAL: Fixed = { id: 6550, x: 3233, z: 9312 };
const PYRAMID_DOOR: Fixed = { id: 6545, x: 3233, z: 2899 };
const LADDERS: readonly (Fixed & { level: number; z0: number; z1: number })[] = [
    { id: 6497, x: 3233, z: 2897, level: 0, z0: 2880, z1: 2898 }, { id: 6498, x: 2909, z: 4964, level: 3, z0: 4900, z1: 5000 },
    { id: 6499, x: 2846, z: 4973, level: 2, z0: 4900, z1: 5000 }, { id: 6500, x: 2784, z: 4941, level: 1, z0: 4900, z1: 5000 },
];
const HALL_DOOR: Fixed = { id: 6553, x: 3234, z: 9324 };
// The way to the hall turns at x 3260. A scene that loaded in the west of the floor ends at x 3255, so the client finds no way to the
// door until it loads again near this tile.
const HALL_WAY = { x: 3246, z: 9333 };

const NPC = {
    archaeologist: /^archaeologist$/i, terry: /^archaeological expert$/i, bartender: /^bartender$/i, eblis: /^(eblis|fourdiamonds_elder2?)$/i,
    rasool: /^rasool$/i, child: /^(troll child|fourdiamonds_troll_child)$/i, malak: /^malak$/i, ruantun: /^ruantun$/i, priest: /^high priest$/i,
    bandit: /^bandit$/i, iceTroll: /^ice troll$/i, iceBlock: /^(ice block|troll_block_[12])$/i, azzanadra: /^azzanadra$/i, stranger: /^stranger$/i,
};
const RUNES = [ITEM.airRune, ITEM.waterRune, ITEM.fireRune, ITEM.earthRune, ITEM.lawRune, ITEM.deathRune, FIRE_BOLT.key];
/** Three locks at 50.2% each open the chest of Laheeb in 12.6% of the tries (dt_rasool.rs2 dt_bandit_lock), and a try with its lockpick
 *  takes about 85 ticks. One account in 1,300 needs more than this. */
const CHEST_TICKS = 4_500;
/** A lockpick takes a slot each. Six leave room for the seven meals, the runes and the Shantay pass, and the bandits round the chest carry more. */
const CHEST_PICKS = 6;
/** The coins that each kit holds. A Shantay pass costs 5. */
const PURSE = 100;
/** A spice costs 230 from its shelf of one, and the way to it takes a fare. */
const SPICE_PRICE = 230, SPICE_COINS = 400;
/** The bolts take a few more air runes than the blasts in their place, and each way home takes 5. */
const HOME_AIRS = 20;
const PROTECT = { magic: 12, melee: 14 } as const;
const RAPID_RESTORE = 6;
/** The least Magic for a trip into the ice: the Trollheim Teleport wants 61, and the way to Kamil takes about six levels. */
const ICE_MAGIC = 66;
/** Law runes for one trip into the ice and out, and what the Magic Guild sells when they lack. */
const ICE_LAWS = 3, LAWS_BOUGHT = 10;
/** Ten law runes cost 414 coins from a full shelf and 1,978 from one with 609 left. */
const LAW_PURSE = 600;
/** Looks at an empty shelf. A look costs a relog and the visit, and the way on foot is open. */
const LAW_LOOKS = 4;
/** West of the gate, where the troll child stands. */
const OUTSIDE_GATE: Spot = { x: 2833, z: 3739, tol: 1 };
const PRAYER_POTIONS = [2434, 139, 141, 143];
/** Weapons that the account can own, the best stab first: Dessous has almost no defence against it. */
const WEAPONS = [1231, 1215, 1305, 4587, 1333, 1329];
// Kamil leaves a super restore. An account without prayer potions keeps its doses for Damis and the pyramid.
const SUPER_RESTORES = [ITEM.superRestore, 3026, 3028, 3030];
const PRAYER_DOSES = [...PRAYER_POTIONS, ...SUPER_RESTORES];
/** What the pockets of the bandits and the desert leave in the pack: one dose of antipoison, an empty vial, an empty waterskin. */
const CHEST_JUNK = [179, 229, 1831];
const ANTIPOISON = [2448, 181, 183, 185, 2446, 175, 177, 179];
const WATERSKINS = [1823, 1825, 1827, 1829];
const CHOCOLATE_SLICE = 1901;
/** The goods of Eblis that the script finds on its way. */
const BESIDE_THE_WAY: readonly number[] = [ITEM.bones, ITEM.charcoal, ITEM.ashes];
const SWEETS = [ITEM.applePie, 2335, ITEM.cake, 1893, 1895, ITEM.chocolateCake, 1899, 1901, 1973, 2325, 2333, 1955, 1963, 2108];
const MASKS = [ITEM.gasMask, ITEM.faceMask];

const only = (process.argv.find(a => a.startsWith('ONLY='))?.slice(5) ?? '').toLowerCase();
const ONLY_LEGS: Readonly<Record<string, readonly Leg[]>> = { start: ['start'], smoke: ['smoke', 'place'], ice: ['ice'], blood: ['blood'], shadow: ['rasool', 'chest', 'ring', 'damis', 'place'], chest: ['chest'] };
if (only && !ONLY_LEGS[only]) throw Error(`ONLY=${only} is not one of ${Object.keys(ONLY_LEGS).join(', ')}`);
// quest-lib finds the recorded talk plans by this name. Inside the row runner the process has another script name.
const handoff = globalThis as { QUEST_SCRIPT_ID?: string };
const prevQuestId = handoff.QUEST_SCRIPT_ID;
handoff.QUEST_SCRIPT_ID = 'quest-treasure';
const q = await openQuest({ cap: 20_000, eatAt: 50, burst: true, lowHpPlanned: true, lumbridgeOk: true });
const p = prepHandle(q);
try {
    const word = (n: number): number => (q.s.client as { var?: number[] } | undefined)?.var?.[n] ?? 0;
    const state = () => readTreasure(word(TREASURE_VARPS.main), word(TREASURE_VARPS.bits), word(TREASURE_VARPS.bits2));
    const held = (id: number) => q.cnt(id);
    const heldOf = (ids: readonly number[]) => ids.reduce((n, id) => n + held(id), 0);
    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    const at = (s: Spot, r = 0) => q.lvl() === (s.level ?? 0) && q.near(s.x, s.z, r);
    const worn = () => q.s.sdk.getEquipment().filter((i: any) => i.count > 0);
    const wears = (id: number) => worn().some((i: any) => i.id === id);
    const note = (tag: string, o: object) => console.log(`TREASURE_${tag} ${JSON.stringify({ ...o, t: q.T() })}`);
    // The bank of the last login (the status file), until this run opens one.
    const seenBank = bankStock(q.s.name, { server: accountServer(q.s.name) });
    let bank: Record<number, number> | undefined = seenBank && Object.fromEntries([...Object.values(ITEM), ...POT_IDS, ...q.food, ...PRAYER_DOSES, ...ANTIPOISON, ...WATERSKINS, ...SWEETS, ITEM.faceMask]
        .map(id => [id, id === ITEM.coins ? seenBank.coins : seenBank.items?.[itemName(id) ?? ''] ?? 0]));
    const owned = (id: number) => held(id) + (wears(id) ? 1 : 0) + (bank?.[id] ?? 0);

    const shut = async () => {
        if (!q.dialogOpen() && ((q.s.client as any)?.mainModalId ?? -1) === -1) return;
        await q.s.direct({ type: 'closeModal', reason: 'SDK' });
        await q.waitUntil(() => !q.dialogOpen() && ((q.s.client as any)?.mainModalId ?? -1) === -1, 3);
    };
    const pages = async (ok: () => boolean, ticks = 60, pats: RegExp[] = []) => { if (!ok() || q.dialogOpen()) await q.converse(pats, () => ok() && !q.dialogOpen(), ticks); };
    const wear = async (id: number) => {
        const item = wears(id) ? undefined : q.inv().find((i: any) => i.id === id);
        if (!item) return;
        await q.s.bot.equipItem(item as any);
        await q.waitUntil(() => wears(id), 4);
    };
    const takeOff = async (id: number) => {
        const i = worn().find((e: any) => e.id === id);
        if (!i || q.inv().length >= 28) return;
        await q.step(`remove ${id}`, () => q.s.direct({ type: 'useEquipmentItem', slot: i.slot, optionIndex: 1, reason: 'SDK' }), () => !wears(id), 4);
    };
    let mainHand: number | undefined = worn().find((i: any) => i.slot === 3 && i.id !== ITEM.staffFire && i.id !== ITEM.staffWater)?.id
        ?? q.inv().find((i: any) => /dagger|scimitar|sword|mace|battleaxe$/i.test(i.name ?? '') && !/pickaxe/i.test(i.name ?? ''))?.id;

    // The pass costs one ticket southwards (quest_desertrescue shantay_pass). Shantay sells it beside his bank chest.
    const south = () => inKharidDesert({ x: x(), z: z(), level: q.lvl() });
    const crossSouth = async () => {
        if (!held(ITEM.shantayPass)) {
            await q.travel('Shantay', { x: 3306, z: 3121, tol: 2 });
            await buyFromNpcShop(p, /^shantay$/i, [{ id: ITEM.shantayPass, pattern: /^shantay pass$/i, wantTotal: 1 }]);
            if (q.st()?.shop?.isOpen) await q.s.bot.closeShop();
        }
        await q.travel('Shantay pass', PASS_NORTH);
        await q.step('pass south', async () => {
            await q.opLoc(q.findLoc((l: any) => /shantay pass/i.test(l.name ?? '') && Math.abs(l.x - PASS.x) <= 2) ?? PASS, 1);
            await q.converse([/that poster doesn't scare me/i], () => z() <= 3115, 25);
        }, () => z() <= 3115, 6, 4);
    };
    const within = async (label: string, to: Spot) => { if (!at(to, to.tol ?? 0)) await q.walk(label, [{ x: to.x, z: to.z, tol: to.tol ?? 0 }]); };
    const inHouse = () => q.lvl() === 0 && x() >= 3183 && x() <= 3188 && z() >= 2979 && z() <= 2988;
    const curtain = async (inward: boolean) => {
        if (inHouse() === inward) return;
        await within('curtain', { x: inward ? 3181 : 3183, z: 2984, tol: inward ? 1 : 0 });
        await q.openDoor('curtain', CURTAIN.x, CURTAIN.z);
        await within('curtain passed', { x: inward ? 3184 : 3181, z: inward ? 2983 : 2984 });
    };
    const go = async (label: string, to: Spot, reserve?: ReadonlyMap<number, number>) => {
        await shut();
        if (inHouse()) await curtain(false);
        if (at(to, to.tol ?? 2)) return;
        if (inKharidDesert({ x: to.x, z: to.z, level: to.level ?? 0 }) && !south() && z() < 6400) await crossSouth();
        // The walker has no link over the Salve or through the gate of Mort Myre: those are steps of the crossing.
        const there = { x: to.x, z: to.z, level: to.level ?? 0 }, here = { x: x(), z: z(), level: q.lvl() };
        if (isMorytaniaTile(there) && (!isMorytaniaTile(here) || (here.z < 3458) !== (there.z < 3458))) await reachStart(q.s, await getWorld(), there);
        if (at(to, to.tol ?? 2)) return;
        await q.travel(label, { ...there, tol: to.tol ?? 2 }, reserve ? { reserve } : {});
    };
    const goEblis = async () => {
        if (inHouse()) return;
        await go('Bandit Camp', { x: 3180, z: 2984, tol: 1 });
        await curtain(true);
    };
    const attackable = (n: any) => n.optionsWithIndex?.some((o: any) => /^attack$/i.test(o.text));
    const attackers = (): any[] => {
        const self = (q.s.client as any)?.selfSlot;
        return typeof self !== 'number' ? [] : ((q.st()?.nearbyNpcs ?? []) as any[])
            .filter(n => n.targetIndex === 32768 + self && n.hp !== 0 && n.distance <= 10 && n.reachable !== false && attackable(n)).sort((a, b) => a.distance - b.distance);
    };
    const attacker = () => attackers()[0];
    // Outside multi-combat the server refuses each target but the one that hit the player in the last eight ticks
    // (player_combat.rs2 "I'm already under attack"), and the client does not show which one that is. A refused target rests, and the
    // next attacker takes its place.
    const refusals = () => q.msgCount(/already under attack/i);
    let aimed = -1, refusedAt = refusals();
    const resting = new Map<number, number>();
    // Only what stands beside the player can have hit him, and a blow at anything further would take him off his tile.
    const aim = (first: any, reach = 2): any => {
        if (refusals() > refusedAt) { refusedAt = refusals(); if (aimed >= 0) resting.set(aimed, q.T() + 8); }
        const free = (n: any) => (resting.get(n.index) ?? -1) <= q.T();
        const n = first && free(first) ? first : attackers().find(a => a.distance <= reach && free(a)) ?? first;
        aimed = n?.index ?? -1;
        return n;
    };

    // ---- Fights. One protection at a time, kept on for the whole fight, and one blow each time the last one is over.
    let prayed: { index: number; hold: { release(): void } } | undefined;
    const protect = (index: number | undefined) => {
        if (prayed?.index === index) return;
        prayed?.hold.release();
        prayed = index === undefined ? undefined : { index, hold: q.protectPrayer(index, 'steady') };
    };
    let castReady = 0;
    const magicNow = () => q.s.sdk.getSkill('Magic')?.level ?? 1;
    const ready = (spells: readonly GuardianSpell[]) => { const sp = spellFor(spells, magicNow(), held); return sp && q.castsWith(sp.runes) ? sp : undefined; };
    // Whoever strikes or casts at Fareed from right beside him loses the weapon and the cast (dt_fareed.rs2 dt_fareed_disarm), and with
    // an empty hand nothing happens. So the staff goes away once and the runes pay, or without them he is met from a distance.
    let emptyHanded = false;
    const besideFareed = (n: any) => /^fareed$/i.test(n.name) && Math.abs(n.x - x()) + Math.abs(n.z - z()) === 1;
    const FAREED_ROOM = [{ x: 3315, z: 9377 }, { x: 3310, z: 9369 }, { x: 3310, z: 9385 }, { x: 3321, z: 9377 }];
    const awayFromFareed = async (n: any): Promise<boolean> => {
        if (held(ITEM.waterRune) >= 3 && q.inv().length < 28) {
            const staff = worn().find((i: any) => i.slot === 3);
            if (staff) await q.step('empty hand', () => q.s.bot.unequipItem(staff as any), () => !worn().some((i: any) => i.slot === 3), 4);
            emptyHanded = true;
            return true;
        }
        const far = (t: { x: number; z: number }) => Math.max(Math.abs(t.x - n.x), Math.abs(t.z - n.z));
        const to = FAREED_ROOM.reduce((a, b) => far(b) > far(a) ? b : a);
        await q.s.direct({ type: 'walkTo', x: to.x, z: to.z, running: true, reason: 'SDK' });
        await q.waitTicks(2);
        return false;
    };
    const cast = async (n: any, spell: GuardianSpell, patience = 2): Promise<boolean> => {
        if (q.T() < castReady) return false;
        if (besideFareed(n) && !(emptyHanded && held(ITEM.waterRune) >= 3) && !await awayFromFareed(n)) return false;
        // Only against him: every later spell wants its staff again.
        if (!/^fareed$/i.test(n.name) || held(ITEM.waterRune) < 3) emptyHanded = false;
        if (!emptyHanded && !await q.wieldCastStaff(spell.runes)) return false;
        const runes = held(spell.key), sent = q.T();
        await q.s.direct({ type: 'spellOnNpc', npcIndex: n.index, spellComponent: componentId(spell.comp), reason: 'SDK' });
        await q.waitUntil(() => held(spell.key) < runes, patience);
        if (held(spell.key) >= runes) return false;
        castReady = sent + 5;
        return true;
    };
    const drinkPrayer = async () => {
        const points = q.st()?.prayers?.prayerPoints ?? 0, base = q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1;
        if (points > Math.min(25, base / 3)) return;
        const id = PRAYER_DOSES.find(i => held(i) > 0);
        if (id === undefined) return;
        await q.s.direct({ type: 'useInventoryItem', slot: q.slot(id)!, optionIndex: 1, reason: 'SDK' });
        await q.waitTicks(1);
    };
    // The cold kills an account that stays (chill.rs2), and the way back is long. Without food it leaves by a teleport while the
    // hitpoints last, and the leg starts again with a new kit: the server keeps the trolls, Kamil and the parents.
    class Cold extends Error {}
    const RESTORES = [131, 129, 127, 2430, ...SUPER_RESTORES];
    const beyondGate = () => x() < 2944 && z() >= 3712 && z() < 3840 && (q.lvl() > 0 ? x() >= 2816 : x() >= 2838);
    const icy = () => x() >= 2816 && x() < 2944 && z() >= 3712 && z() < 3840;
    /** The hitpoints at which a fight outside the cold gives up with its last meal. */
    let bailHp = 60;
    const coldBail = async () => {
        const magic = magicNow(), meals = q.inv().filter((i: any) => q.food.includes(i.id)).length, fed = meals > 0;
        // Every other fight ends the same way. Damis keeps his form (dt_damis.rs2), and for Dessous the pot is filled again.
        // The guard of the hitpoints stops the run when the last meal is gone, so it goes with that meal in hand.
        if (!icy()) { if (meals <= 1 && q.hp() < bailHp && attacker()) await leaveCold('food'); return; }
        // Without points and without a potion each blow lands: two trolls took twelve sharks in a hundred ticks.
        if (prayerLeft() === 0 && !hasPotion() && attacker()) await leaveCold('prayer');
        // Kamil leaves a super restore, and the bank can hold a restore potion: one sip is 34 levels or more of a skill at 99.
        const sip = magic < 60 ? RESTORES.find(i => held(i) > 0) : undefined;
        if (sip !== undefined) { await q.s.direct({ type: 'useInventoryItem', slot: q.slot(sip)!, optionIndex: 1, reason: 'SDK' }); await q.waitTicks(1); return; }
        // Below Magic 35 no blast is left for Kamil, and below 25 the last way out, the Varrock teleport, closes too.
        if (magic >= (state().kamilDead ? 31 : FIRE_BOLT.level) && (q.hp() > 35 || fed)) return;
        await leaveCold('cold');
    };
    const prayerLeft = () => q.st()?.prayers?.prayerPoints ?? 0;
    const hasPotion = () => PRAYER_DOSES.some(i => held(i) > 0);
    const HOMES = [['magic:camelot_teleport', 2757, 3478], ['magic:varrock_teleport', 3213, 3424], ['magic:falador_teleport', 2965, 3378]] as const;
    let leftOnFoot = false;
    const leaveCold = async (why: string) => {
        for (const [comp, tx, tz] of HOMES) {
            if (!q.canCast(comp)) continue;
            protect(undefined);
            await q.teleport('out of the cold', comp, tx, tz);
            note('COLD', { why, hp: q.hp(), prayer: prayerLeft(), trolls: state().trolls, ice: state().ice });
            throw new Cold(why);
        }
        // Without a teleport the gate of the ice is the way out. It opens from the inside at each stage (dt_ice.rs2 ice_gate), and beyond it nothing fights or freezes the account.
        if (!beyondGate()) return;
        note('ON_FOOT', { why, from: [x(), z(), q.lvl()], hp: q.hp(), laws: held(ITEM.lawRune) });
        // The walk is the retreat. The next kit ends the plan for low hitpoints.
        q.planLowHp(true);
        await q.travel('out of the ice', { ...OUTSIDE_GATE });
        protect(undefined);
        if (beyondGate()) return;
        leftOnFoot = true;
        note('COLD', { why, hp: q.hp(), prayer: prayerLeft(), trolls: state().trolls, ice: state().ice, foot: true });
        throw new Cold(why);
    };
    // The way out of the ice is a teleport of one law rune, and the Trollheim Teleport into it takes two. Without them each trip walks about 700 ticks
    // both ways, so an account with coins buys them first. An empty shelf refills while the account is logged out.
    const lawsForIce = async () => {
        const key = `treasure-laws:${q.s.name.toLowerCase()}`;
        if (owned(ITEM.lawRune) >= ICE_LAWS) return clearShelfWaits(key);
        if (magicNow() >= 66 && owned(ITEM.coins) >= LAW_PURSE) {
            const r = await runGuildRunes(q.s, { alch: false, laws: LAWS_BOUGHT, held: {}, keepCoins: PURSE });
            note('LAWS', { bought: r.bought, coins: r.coins, ticks: r.ticks });
            bank = await openBankChecked(p, 'after the laws');
            await closeBankChecked(p);
            if (owned(ITEM.lawRune) >= ICE_LAWS) return clearShelfWaits(key);
            const wait = shelfWaitText(key, { missing: ICE_LAWS - owned(ITEM.lawRune), every: LAW_REFILL_TICKS }, LAW_LOOKS);
            if (wait) await q.fail(`the ice wants ${ICE_LAWS} law runes and the account has ${owned(ITEM.lawRune)}, ${wait}`);
        }
        note('NO_LAWS', { laws: owned(ITEM.lawRune), coins: owned(ITEM.coins) });
    };
    interface Fight { label: string; foe: () => any; over: () => boolean; spells?: readonly GuardianSpell[]; guard?: (foe: any) => number | undefined; seek?: Spot; ticks?: number;
        /** Open floor: the caster runs over it in front of a slower foe, and stops only for each spell. */ room?: typeof DAMIS_HALL;
        /** The foe fell and stood up again, so the health bar of 0 is old. */ risen?: () => boolean }
    const fight = async (f: Fight): Promise<boolean> => {
        const t0 = q.T(), hp0 = q.hp(), food0 = q.inv().filter((i: any) => q.food.includes(i.id)).length, deaths0 = held(ITEM.deathRune);
        let casts = 0, blow = -9, gone = 0, lastCast = q.T(), beside = 0;
        try { while (!f.over() && q.T() - t0 < (f.ticks ?? 500)) {
            await q.guard(f.label);
            await coldBail();
            const main = f.foe(), n = aim(main, f.room ? 1 : 2);
            gone = main ? 0 : gone + 1;
            if (gone > (f.seek ? 60 : 25)) break;
            if (f.guard) protect(f.guard(n));
            await drinkPrayer();
            if (q.T() - lastCast > 25 && n) { lastCast = q.T(); note('STALL', { foe: f.label, me: [x(), z()], n: [n.name, n.x, n.z, n.hp, n.distance], attackers: attackers().map(a => `${a.name}@${a.x},${a.z}`) }); }
            if (q.dialogOpen()) { await shut(); continue; }
            if (!n && f.seek && !at(f.seek, 1) && q.T() % 4 === 0) await q.s.direct({ type: 'walkTo', x: f.seek.x, z: f.seek.z, running: true, reason: 'SDK' });
            const bolt = f.room && main ? ready(f.spells ?? []) : undefined;
            if (f.room && main && bolt) {
                const me = { x: x(), z: z() };
                if (Math.abs(main.x - me.x) + Math.abs(main.z - me.z) <= 1) beside++;
                // While he falls and stands up again no spell reaches him, and the caster runs on.
                const wait = main.hp !== 0 || f.risen?.() ? Math.max(0, castReady - q.T()) : 3;
                const next = kiteStep(me, main, f.room, wait, q.st()?.player?.runEnergy ?? 0);
                if (process.argv.includes('KITE_LOG=1')) console.log(`KITE t=${q.T()} me=${me.x},${me.z} foe=${main.x},${main.z} wait=${wait} pray=${prayerLeft()} hp=${q.hp()} ${next.cast ? 'cast' : `${next.x},${next.z}`}`);
                if (next.cast) {
                    if (await cast(main, bolt, 1)) { casts++; lastCast = q.T(); } else castReady = Math.max(castReady, q.T() + 2);
                    continue;
                }
                if (next.x !== me.x || next.z !== me.z) await q.s.direct({ type: 'walkTo', x: next.x, z: next.z, running: next.running, reason: 'SDK' });
                await q.waitTicks(1);
                continue;
            }
            if (!n || n.hp === 0) { await q.waitTicks(1); continue; }
            const spell = ready(f.spells ?? []);
            if (spell) { if (await cast(n, spell)) { casts++; lastCast = q.T(); } else await q.waitTicks(1); continue; }
            lastCast = q.T();
            await q.wieldWeaponBack();
            if (!q.engaged(n) && q.T() - blow > 3) { blow = q.T(); await q.attack(n); }
            await q.waitTicks(1);
        }
        } finally { note('FIGHT', { foe: f.label, won: f.over(), ...(f.room ? { beside, run: q.st()?.player?.runEnergy } : {}), ticks: q.T() - t0, casts, deaths: deaths0 - held(ITEM.deathRune), magic: magicNow(), hp: [hp0, q.hp()], food: food0 - q.inv().filter((i: any) => q.food.includes(i.id)).length, prayer: q.st()?.prayers?.prayerPoints }); }
        return f.over();
    };
    const npcs = (re: RegExp): any[] => ((q.st()?.nearbyNpcs ?? []) as any[]).filter(n => re.test(n.name)).sort((a, b) => a.distance - b.distance);
    const clearAttackers = async () => {
        if (!attacker()) return;
        await fight({ label: 'attacker', foe: attacker, over: () => !attacker(), guard: n => n ? PROTECT.melee : undefined, ticks: 120 });
        protect(undefined);
    };
    // A won diamond can bring the Stranger (dt_stranger.rs2): poisoned dagger, 80 hitpoints, melee only.
    const talk = async (label: string, re: RegExp, spot: Spot, pats: RegExp[], ok: () => boolean, max = 80) => {
        const n = q.npc(re);
        if (!n || !at(spot, 9) || n.distance > 7 || n.reachable === false) await go(label, { ...spot, tol: 3 });
        for (let k = 0; k < 5 && !ok(); k++) {
            await clearAttackers();
            await q.talk(label, re, pats, () => ok() || !!attacker(), { x: spot.x, z: spot.z }, max, true);
        }
        if (!ok()) await q.fail(`talk ${label} gave nothing`);
        // Some people go back to their menu when all is done.
        await pages(() => true, 40, [...pats, /^Nothing, thanks/i]);
    };

    // ---- Bank stops.
    interface Take { ids: readonly number[]; count: number; note?: number; must?: boolean }
    let refills = 0;
    // The trip banks the whole pack, so what the script knew of the bank before it is wrong.
    // It also banks the last meals, and the poison of the chest takes up to 105 hitpoints without a cure. So the account eats and drinks the
    // cure first. Nobody fights it there: low hitpoints end no trip that fetches the food.
    const mealTrip = async (count: number) => {
        q.planLowHp(true);
        await q.feedTo((q.s.sdk.getSkill('Hitpoints')?.baseLevel ?? 10) - 10, 'meal trip');
        const got = await stockSlayerMeals(q.s, count);
        bank = await openBankChecked(p, 'after the meals');
        await closeBankChecked(p);
        return got;
    };
    const load = async (label: string, takes: readonly Take[], meals: number, where?: { x: number; z: number; level: number }, full = false): Promise<void> => {
        const mealsHeld = () => q.inv().filter((i: any) => q.food.includes(i.id) && !SWEETS.includes(i.id)).length;
        const short = (t: Take) => Math.max(0, t.count - heldOf(t.ids) - (t.note ? held(t.note) : 0) - (t.ids.some(wears) ? 1 : 0));
        if (takes.every(t => !short(t)) && mealsHeld() >= (full ? meals : Math.min(meals, 4))) {
            // A rest for Magic makes its meal trip without a load behind it, and the retreat must work again from here.
            q.planLowHp(false);
            return;
        }
        if (where && inKharidDesert(where) !== south() && !south()) await q.travel(`${label} bank`, { ...where, tol: 3 });
        await shut();
        // A meal trip ends in Catherby, and the walk of a bank stop has no way over the Salve.
        if (where && isMorytaniaTile(where) && !isMorytaniaTile({ x: x(), z: z(), level: q.lvl() })) await go(`${label} bank`, { ...where, tol: 4 });
        bank = await openBankChecked(p, label, where);
        const stock = (id: number) => bank?.[id] ?? 0;
        // Bad luck at the chest of Laheeb can eat the whole stock, and no part with a fight or a trap starts without a meal.
        const cure = [...ANTIPOISON].reverse().find(id => stock(id) > 0);
        const cured = () => !sessionPoisoned(q.s.sdk, q.T());
        if (cure !== undefined && !cured() && heldOf(ANTIPOISON) === 0 && q.inv().length < 28) {
            await withdrawIdsChecked(p, [{ id: cure, amount: 1 }]);
            await closeBankChecked(p);
            await q.waitUntil(cured, 6);
            note('CURE', { cured: cured() });
            bank = await openBankChecked(p, label, where);
        }
        if (meals >= 7 && mealsHeld() + q.food.filter(f => !SWEETS.includes(f)).reduce((n, id) => n + stock(id), 0) < 4 && ++refills <= 4) {
            await closeBankChecked(p);
            note('MEALS', await mealTrip(14));
            return load(label, takes, meals, where, full);
        }
        // A step before the quest can leave the weapon in the bank: the glass trip to Entrana does.
        mainHand ??= WEAPONS.find(id => held(id) > 0 || stock(id) > 0);
        const keep = new Set<number>([...RUNES, ITEM.coins, ITEM.shantayPass, ITEM.etchings, ITEM.translation, ITEM.ring, ITEM.cross, ITEM.fireKey, ITEM.garlic, ITEM.garlicPowder, ...POT_IDS,
            ...Object.values(OBELISKS).map(o => o.diamond), ...takes.flatMap(t => [...t.ids, ...(t.note ? [t.note] : [])]), ...(mainHand === undefined ? [] : [mainHand])]);
        // An earlier trip can leave more lockpicks in the pack than the kit wants.
        if (held(ITEM.lockpick) > CHEST_PICKS) keep.delete(ITEM.lockpick);
        await depositAllExcept(p, keep);
        bank = Object.fromEntries((q.st()?.bank?.items ?? []).map((r: any) => [r.id, r.count]));
        const out: { id: number; amount: number }[] = [], missing: number[] = [];
        for (const t of takes) {
            let need = short(t);
            for (const id of t.ids) {
                const amount = Math.min(need, stock(id) - out.reduce((n, t) => n + (t.id === id ? t.amount : 0), 0));
                if (amount <= 0) continue;
                need -= amount;
                if (t.note && amount > 1) {
                    const row = (q.st()?.bank?.items ?? []).find((r: any) => r.id === id);
                    if (row) await q.s.bot.withdrawItem(row, amount, { asNote: true });
                    await q.waitUntil(() => held(t.note!) >= amount, 4);
                } else out.push({ id, amount });
            }
            if (need > 0) missing.push(t.ids[0]!);
        }
        for (const [id, want] of [[ITEM.lawRune, 12], [ITEM.earthRune, 20], [ITEM.waterRune, 60], [ITEM.fireRune, 60]] as const) {
            if (held(id) < want && stock(id) > 0) out.push({ id, amount: Math.min(stock(id), want - held(id)) });
        }
        if (mainHand !== undefined && !wears(mainHand) && !held(mainHand) && stock(mainHand) > 0 && !out.some(t => t.id === mainHand)) out.push({ id: mainHand, amount: 1 });
        // Each way back into the desert buys a Shantay pass, also after a meal trip that banked the coins.
        if (held(ITEM.coins) < PURSE && stock(ITEM.coins) > 0 && !out.some(t => t.id === ITEM.coins)) out.push({ id: ITEM.coins, amount: Math.min(stock(ITEM.coins), PURSE - held(ITEM.coins)) });
        for (const id of banked(state(), held, stock)) if (!out.some(t => t.id === id)) out.push({ id, amount: 1 });
        const slots = out.reduce((n, t) => n + (RUNES.includes(t.id as never) || t.id === ITEM.coins ? (held(t.id) ? 0 : 1) : t.amount), 0);
        // One slot stays free: the shop, the bar and the obelisks need it.
        let room = Math.min(meals - mealsHeld(), 27 - q.inv().length - slots);
        for (const id of [...q.food].filter(f => !SWEETS.includes(f)).sort((a, b) => stock(b) - stock(a))) {
            const amount = Math.min(Math.max(0, room), stock(id));
            if (amount > 0) { out.push({ id, amount }); room -= amount; }
        }
        await withdrawIdsChecked(p, out);
        bank = Object.fromEntries((q.st()?.bank?.items ?? []).map((r: any) => [r.id, r.count]));
        note('BANK', { label, took: out, missing });
        await closeBankChecked(p);
        q.planLowHp(false);
        const lack = takes.filter(t => t.must && short(t) > 0);
        if (lack.length) await q.fail(`${label} lacks ${lack.map(t => `${itemName(t.ids[0]!) ?? t.ids[0]} x${short(t)}`).join(', ')}`);
    };
    const pray = async (full = false, destination?: { x: number; z: number; level: number }) => {
        const points = q.st()?.prayers?.prayerPoints ?? 0, base = q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1;
        if (points >= (full ? base * 0.95 : Math.min(60, base * 0.8))) return;
        const done = await rechargePrayerNearest(q.s, await getWorld(), { legTimeoutTicks: 150, ...(destination ? { destination } : {}) });
        note('PRAY', { ok: done.ok, before: done.before, after: done.after, ticks: done.ticks });
    };
    // The Trollheim Teleport wants Magic 61, and the cold takes a level in 10 ticks. A level comes back in 100 ticks, with Rapid Restore
    // in 50 (rapidrestore.rs2), so an account that the cold sent home too weak rests before it takes the next kit.
    const weak = (margin = 0) => magicNow() < Math.min(ICE_MAGIC + margin, q.s.sdk.getSkill('Magic')?.baseLevel ?? 1);
    const rapidOn = () => Boolean(q.st()?.prayers?.activePrayers?.[RAPID_RESTORE]);
    const rapid = async (on: boolean) => {
        if (rapidOn() === on || (on && prayerLeft() === 0)) return;
        // A button without the hold turns the prayer guard to manual for the rest of the quest, and no fight has a protection then.
        const hold = q.holdPrayer();
        try { await q.step(`rapid restore ${on ? 'on' : 'off'}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: RAPID_RESTORE, reason: 'SDK' }), () => rapidOn() === on, 3, 3); }
        finally { hold.release(); }
    };
    const regainMagic = async () => {
        if (!weak(4)) return;
        const top = Math.min(ICE_MAGIC + 9, q.s.sdk.getSkill('Magic')?.baseLevel ?? 1), from = magicNow(), prayer = prayerLeft(), t0 = q.T();
        await shut();
        // The runner stops a row that stands for 450 ticks, and eleven levels take longer.
        const rest = declarePlannedWait(q.s, 'magic after the cold', 2_400);
        try {
            for (let sip = RESTORES.find(i => held(i) > 0); sip !== undefined && magicNow() < top; sip = RESTORES.find(i => held(i) > 0)) {
                await q.s.direct({ type: 'useInventoryItem', slot: q.slot(sip)!, optionIndex: 1, reason: 'SDK' });
                await q.waitTicks(3);
            }
            for (let round = 0; magicNow() < top && round < 6; round++) {
                await rapid(true);
                // A long rest fishes and cooks the meals that a lost fight ate. A short one stands still.
                // The cold takes Fishing as it takes Magic, and lobsters want 40.
                for (const t1 = q.T(); magicNow() < 40 && q.T() - t1 < 800;) await q.waitTicks(10);
                if (round > 0 || top - magicNow() > 15) await mealTrip(mealsOwned(q.s) + 14);
                else for (const t1 = q.T(); magicNow() < top && q.T() - t1 < 800;) await q.waitTicks(10);
            }
            await rapid(false);
        } finally { rest('rested'); }
        note('MAGIC', { from, to: magicNow(), ticks: q.T() - t0, prayer: [prayer, prayerLeft()] });
    };
    const spells = (staff: number): Take[] => {
        const need = runesFor(state());
        return [{ ids: [ITEM.deathRune], count: need.death }, { ids: [ITEM.airRune], count: Math.max(need.air, 60) + HOME_AIRS }, { ids: [staff], count: 1, must: true }];
    };
    const chaosFor = () => boltsFor(state(), owned(ITEM.deathRune));
    const bolts = (g: Guardian, spare = 0): Take[] => { const count = chaosFor()[g] + spare; return count ? [{ ids: [FIRE_BOLT.key], count }] : []; };
    /** The blast while the later fights keep their death runes, else the bolt. */
    const thrifty = (g: Guardian, blast: GuardianSpell, bolt: GuardianSpell) => owned(ITEM.deathRune) > deathsKept(state(), g) ? [blast, bolt] : [bolt, blast];
    const desertKit = (): Take[] => [{ ids: [ITEM.coins], count: 700 }, { ids: WATERSKINS, count: 2 }, { ids: [ITEM.shantayPass], count: 1 }];

    // ---- Goods beside the way, for an account whose bank does not hold them.
    const charcoal = async () => {
        const short = () => state().stage <= TREASURE.ingredients && ingredientsLeft(state()).some(n => (n.id === ITEM.charcoal || n.id === ITEM.bones) && !owned(n.id));
        if (!short()) return;
        const t0 = q.T();
        if (!held(JAR)) {
            await go('jar cupboard', JAR_CUPBOARD.stand);
            await q.step('sample jar', async () => {
                await shut();
                const c = q.findLoc((l: any) => l.x === JAR_CUPBOARD.x && l.z === JAR_CUPBOARD.z && /cupboard/i.test(l.name ?? ''));
                if (c) await q.opLoc(c, q.opIndex(c, /search|open/i));
                await q.waitUntil(() => held(JAR) > 0 || q.dialogOpen(), 5);
            }, () => held(JAR) > 0, 2, 8);
        }
        await go('specimen tray', { x: 3353, z: 3385, tol: 2 });
        let searches = 0;
        const junk = [1203, 687, 690, 691, 674, 678];
        for (; short() && searches < 80; searches++) {
            await q.guard('specimen tray');
            await shut();
            for (const id of junk) if (28 - q.inv().length < 2 && held(id)) await q.s.direct({ type: 'dropItem', slot: q.slot(id)!, reason: 'SDK' });
            if (28 - q.inv().length < 2 && held(ITEM.bones) > 1) await q.s.direct({ type: 'dropItem', slot: q.slot(ITEM.bones)!, reason: 'SDK' });
            await q.opLoc(SPECIMEN_TRAY, 2);
            await q.waitTicks(4);
        }
        note('CHARCOAL', { searches, got: held(ITEM.charcoal), ticks: q.T() - t0 });
    };
    const wantsSpice = () => state().blood < BLOOD.dessousDead && !owned(ITEM.spice) && !POT_IDS.some(id => owned(id) > 0 && potStep(i => i === id ? 1 : 0) === 'pour');
    // The two merchants sell what a thief could take: a guard within five tiles attacks at each try, and a fight shuts the stall for ten ticks.
    const buy = async (label: string, spot: Spot, seller: RegExp, id: number, pattern: RegExp) => {
        await go(label, { ...spot, tol: 3 });
        for (let k = 0; k < 4 && !held(id); k++) { await clearAttackers(); await buyFromNpcShop(p, seller, [{ id, pattern, wantTotal: 1 }]); }
        if (!held(id)) await q.fail(shelfStop(q.s.name, id, 1, `${label} sold nothing`));
    };
    const spice = async () => {
        if (!wantsSpice()) return;
        // The purse of a kit pays the passes, and a meal trip banks the rest of the coins.
        if (held(ITEM.coins) < SPICE_COINS) {
            await load('spice coins', [{ ids: [ITEM.coins], count: SPICE_COINS }], 4);
            if (held(ITEM.coins) < SPICE_PRICE) await q.fail(`${held(ITEM.coins)} coins for a spice of ${SPICE_PRICE}`);
        }
        await buy('spice seller', { x: 2658, z: 3299 }, /^spice seller$/i, ITEM.spice, /^spice$/i);
    };
    // The Baker has no cake on two of three live looks (live-shelves.json bakery). The troll child takes a chocolate slice too, and the stall gives a cake
    // to a thief. The Baker sells nothing to him for 1,500 ticks, so the shop comes first.
    const treat = async () => {
        const got = () => SWEETS.some(id => held(id) > 0);
        await go('baker', { x: 2664, z: 3311, tol: 3 });
        for (const [id, pattern] of [[ITEM.cake, /^cake$/i], [CHOCOLATE_SLICE, /^chocolate slice$/i]] as const) {
            if (got()) break;
            await clearAttackers();
            await buyFromNpcShop(p, /^baker$/i, [{ id, pattern, wantTotal: 1 }]);
        }
        if (q.st()?.shop?.isOpen) await q.s.bot.closeShop();
        for (let k = 0; k < 4 && !got(); k++) {
            const r = await stealAtBakerTuck(q.s, { done: got, deadline: q.s.tick() + 200, keep: id => SWEETS.includes(id) });
            note('TREAT', { stolen: r.stolen, why: r.why, ticks: r.ticks });
            await clearAttackers();
        }
        if (!got()) await q.fail(shelfStop(q.s.name, ITEM.cake, 1, 'baker sold nothing'));
    };
    // East Ardougne has four of the small goods. A fire at the market burns out while the account fetches the gas mask that the
    // cupboard of Alrena gives again to who has none (quest_elena cupboard.rs2), and a cake is the treat of the troll child. The ashes lie
    // there from 100 to 199 ticks after the fire, for 100 ticks: the far errand comes first.
    const market = async () => {
        const lacks = () => ({ mask: !state().fareedDead && !MASKS.some(id => owned(id) > 0), sweet: state().ice < ICE.treat && !SWEETS.some(id => owned(id) > 0) });
        let { mask, sweet } = lacks();
        const ash = state().stage <= TREASURE.ingredients && ingredientsLeft(state()).some(n => n.id === ITEM.ashes) && !owned(ITEM.ashes);
        if (!mask && !sweet && !ash) return;
        const t0 = q.T();
        // The steps before the quest leave their coins in the bank, and the cake, the spice and the passes are bought.
        await load('market errand', [...(ash ? [{ ids: [LOGS], count: 1 }, { ids: WOODCUTTING_AXES_DESC, count: 1 }, { ids: [ITEM.tinderbox], count: 1, must: true }] : []), { ids: [ITEM.coins], count: ash ? 1_000 : 100 }], 4);
        // A run without a status file learns what the bank holds only there.
        ({ mask, sweet } = lacks());
        if (!mask && !sweet && !ash) return;
        await go('market of Ardougne', { x: 2662, z: 3305, tol: 2 });
        // No step of the row brings the log.
        if (ash && !held(LOGS)) {
            if (!WOODCUTTING_AXES_DESC.some(id => held(id) || wears(id))) await q.fail('no log and no axe for the ashes');
            await go('trees of Ardougne', MARKET_TREES);
            const got = await chopRiverLog(q.s, { log: LOGS, over: () => false, pick: trees => trees.sort((a, b) => a.distance - b.distance)[0] });
            note('ASH_LOG', { got });
        }
        const fire = ash ? await lightFire(q.s, () => false) : undefined;
        if (ash && !fire) await q.fail('no fire for the ashes');
        if (mask) {
            await go('house of Alrena', { x: 2574, z: 3333, tol: 0 });
            await q.step('gas mask', async () => {
                await shut();
                const c = q.findLoc((l: any) => l.x === MASK_CUPBOARD.x && l.z === MASK_CUPBOARD.z && /cupboard/i.test(l.name ?? ''));
                if (c) await q.opLoc(c, q.opIndex(c, /search|open/i));
                await q.waitUntil(() => held(ITEM.gasMask) > 0 || q.dialogOpen(), 4);
            }, () => held(ITEM.gasMask) > 0, 2, 10);
            await shut();
        }
        if (sweet) await treat();
        await spice();
        if (fire && !await takeAshes(q.s, fire, () => false)) await q.fail('no ashes');
        note('MARKET', { mask, sweet, ash, ticks: q.T() - t0 });
    };
    const bootGoods = (): Take[] => [{ ids: [CLIMBING_BOOTS], count: 1, must: true }, { ids: [IRON_BAR], count: 1, must: true }];
    const iceKit = (): Take[] => [...(owned(ITEM.spikedBoots) ? [{ ids: [ITEM.spikedBoots], count: 1, must: true }] : bootGoods()), { ids: RESTORES, count: 1 },
        ...(state().ice < ICE.treat ? [{ ids: SWEETS, count: 1, must: true }] : []), ...spells(ITEM.staffFire), ...bolts('kamil', FIRE_BOLT_CHAOS + chaosFor().trolls), { ids: PRAYER_DOSES, count: 2 }];
    const shadowKit = (): Take[] => [...spells(ITEM.staffFire), ...bolts('damis'), { ids: PRAYER_DOSES, count: 2 }];
    // Rasool stands in a pocket of the hills with no bank within 150 ticks. The bank of Seers lies beside the Camelot Teleport on the
    // way to him, so he is visited with the kit of the fight that comes after: the ice is a Trollheim Teleport away, Damis a ladder.
    const kitForRasool = async (label: string, takes: Take[], meals: number) => {
        if (q.cheb(2757, 3478) > 120 && q.canCast('magic:camelot_teleport')) await q.teleport('Camelot teleport', 'magic:camelot_teleport', 2757, 3478);
        await load(label, takes, meals, SEERS_BANK);
    };
    const spikes = async () => {
        if (owned(ITEM.spikedBoots)) return;
        await load('boots for Dunstan', bootGoods(), 4);
        const boots = worn().find((i: any) => i.id === CLIMBING_BOOTS);
        if (!held(CLIMBING_BOOTS) && boots) await q.step('boots off', () => q.s.bot.unequipItem(boots as any), () => held(CLIMBING_BOOTS) > 0, 4);
        await go('smithy of Burthorpe', { x: 2921, z: 3570, tol: 0 });
        await q.openDoor('smithy door', SMITHY_DOOR.x, SMITHY_DOOR.z);
        await within('Dunstan', { x: 2921, z: 3573, tol: 1 });
        await talk('Dunstan', /^dunstan$/i, DUNSTAN, [/spikes on my climbing boots/i, /^Yes/i], () => held(ITEM.spikedBoots) > 0);
    };

    // ---- The start: the archaeologist, Terry Balando, the Bandit Camp and Eblis.
    const start = async () => {
        const s = state();
        if (s.stage === TREASURE.notStarted) {
            await market();
            await load('desert start', desertKit(), 4, SHANTAY_BANK);
            // The dagger killed no ice troll in 120 ticks, and nobody measured it on Damis. Before the first talk a stop costs nothing, and the goods steps run again.
            if (!runesLast(state(), owned(ITEM.deathRune), owned(FIRE_BOLT.key))) await q.fail(`the runes do not last: ${owned(ITEM.deathRune)} death, ${owned(FIRE_BOLT.key)} chaos`);
            // The rune store has no blood rune on 9 of 21 live looks (live-shelves.json magicguildshop), and no step buys one inside the quest.
            const lack = ingredientsLeft(state()).filter(n => !BESIDE_THE_WAY.includes(n.id) && owned(n.id) + owned(n.cert) < n.count);
            if (lack.length) await q.fail(`the goods of Eblis lack ${lack.map(n => `${itemName(n.id) ?? n.id} x${n.count - owned(n.id) - owned(n.cert)}`).join(', ')}`);
            return talk('archaeologist', NPC.archaeologist, ARCHAEOLOGIST, [/^Do you have any quests/i, /^Yes, I'll help you/i], () => state().stage >= TREASURE.etchings);
        }
        if (s.stage < TREASURE.translation) {
            await talk('Terry Balando', NPC.terry, TERRY, [/Desert Treasure/i], () => state().stage > s.stage);
            return state().stage >= TREASURE.translation ? charcoal() : undefined;
        }
        if (s.stage < TREASURE.bandits) {
            if (!south()) { await market(); await charcoal(); }
            // The late quests can end without a prayer point, and Fareed comes with no altar on the way to him.
            if (!south()) await pray(false, SHANTAY_BANK);
            if (!south()) await load('desert kit', [...ingredients(true), ...desertKit(), ...smokeKit()], 7, SHANTAY_BANK);
            return talk('archaeologist book', NPC.archaeologist, ARCHAEOLOGIST, [/^Don't read book/i, /^Help him/i], () => state().stage >= TREASURE.bandits);
        }
        if (s.stage === TREASURE.bandits) return talk('bandit beer', NPC.bartender, BARTENDER, [/^Buy a drink/i, /^Buy a beer/i], () => state().stage >= TREASURE.drink);
        if (s.stage === TREASURE.drink) return talk('bandit rumours', NPC.bartender, BARTENDER, [/^I heard about four diamonds/i], () => state().stage >= TREASURE.heard);
        if (s.stage === TREASURE.heard) await goEblis();
        if (s.stage === TREASURE.heard) return talk('Eblis', NPC.eblis, EBLIS, [/four diamonds of Azzanadra/i, /^Yes, I will go get those/i, /^Yes$/i], () => state().stage >= TREASURE.ingredients);
        if (s.stage === TREASURE.ingredients) {
            const left = () => ingredientsLeft(state());
            if (left().some(n => held(n.id) + held(n.cert) < n.count)) await charcoal();
            if (left().some(n => held(n.id) + held(n.cert) < n.count)) await load('ingredients', [...ingredients(true), ...desertKit(), ...smokeKit()], 7, SHANTAY_BANK);
            await goEblis();
            for (const n of left()) {
                await q.step(`give ${itemName(n.id) ?? n.id}`, async () => {
                    await shut();
                    const e = q.npc(NPC.eblis);
                    return e ? q.useOnNpc(held(n.cert) ? n.cert : n.id, e) : q.waitTicks(1);
                }, () => !left().some(l => l.id === n.id), 8, 4);
            }
            return talk('Eblis mirrors', NPC.eblis, EBLIS, [], () => state().stage >= TREASURE.mirrors);
        }
        return talk('Eblis at the mirrors', NPC.eblis, EBLIS_HILL, [], () => state().stage >= TREASURE.hunting);
    };
    const ingredients = (must: boolean): Take[] => ingredientsLeft(state()).map(n => ({ ids: [n.id], count: n.count, note: n.cert === n.id ? undefined : n.cert, must }));

    // ---- The Diamond of Smoke.
    const smokeKit = (): Take[] => state().fareedDead ? [{ ids: MASKS, count: 1, must: true }]
        : [{ ids: MASKS, count: 1, must: true }, { ids: [ITEM.tinderbox], count: 1, must: true }, { ids: PRAYER_POTIONS, count: 1 }, { ids: [ITEM.waterRune], count: 75 }, ...spells(ITEM.staffWater), ...bolts('fareed')];
    const inSmoke = () => z() >= 9344 && z() < 9408 && x() >= 3200 && x() < 3328;
    const smoke = async () => {
        if (!inSmoke()) {
            if (!state().fareedDead && !hasPotion()) await pray(false, SHANTAY_BANK);
            await market();
            await load('smoke kit', [...smokeKit(), ...desertKit()], 7, SHANTAY_BANK);
            await go('smoky well', { x: 3310, z: 2960, tol: 2 });
            await wear(held(ITEM.gasMask) ? ITEM.gasMask : ITEM.faceMask);
            await q.step('climb down the well', async () => { await q.opLoc(WELL, 1); await pages(() => inSmoke(), 12); }, inSmoke, 6, 4);
        }
        await wear(held(ITEM.gasMask) ? ITEM.gasMask : ITEM.faceMask);
        const s = state();
        if (!s.gateOpen && !held(ITEM.fireKey)) {
            for (let round = 0; round < 3 && !held(ITEM.fireKey); round++) {
                if (!state().chestKey) for (const t of TORCHES) {
                    if (state().torches[t.bit]) continue;
                    await within('torch', { ...t.stand, tol: 1 });
                    await q.step(`light torch ${t.bit + 1}`, () => q.useOnLoc(ITEM.tinderbox, t), () => state().torches[t.bit] === true, 8, 4);
                }
                await within('burnt chest', { x: 3248, z: 9365, tol: 1 });
                await q.opLoc(BURNT_CHEST, 1);
                await q.waitUntil(() => held(ITEM.fireKey) > 0 || q.dialogOpen(), 8);
                await shut();
            }
            if (!held(ITEM.fireKey)) await q.fail('no warm key from the burnt chest');
            q.milestone('warm key');
        }
        await drinkPrayer();
        for (let k = 0; k < 3 && !owned(ITEM.smokeDiamond) && !state().placed.smoke; k++) {
            if (!inFareedRoom(x(), z())) {
                await within('fire gate', { x: 3304, z: 9375, tol: 1 });
                await q.wieldCastStaff(WATER_BLAST.runes);
                protect(state().fareedDead ? undefined : PROTECT.melee);
                await q.step('fire gate', () => q.opLoc(FIRE_GATE, 1), () => inFareedRoom(x(), z()), 8, 4);
            }
            if (state().fareedDead) {
                await takeDrop(ITEM.smokeDiamond, { x: 3316, z: 9377 });
            } else await fight({ label: 'Fareed', foe: () => npcs(/^fareed$/i)[0], over: () => held(ITEM.smokeDiamond) > 0, get spells() { return thrifty('fareed', WATER_BLAST, WATER_BOLT); }, guard: () => PROTECT.melee });
        }
        protect(undefined);
        if (!held(ITEM.smokeDiamond)) await q.fail('no Diamond of Smoke');
        q.milestone('smoke diamond');
        if (inFareedRoom(x(), z())) await q.step('fire gate out', async () => { await within('fire gate inside', { x: 3306, z: 9375, tol: 1 }); await q.opLoc(FIRE_GATE, 1); }, () => !inFareedRoom(x(), z()), 8, 4);
        await within('well rope', { x: 3206, z: 9379, tol: 1 });
        await q.step('climb the rope', () => q.opLoc(WELL_ROPE, 1), () => z() < 6400, 10, 4);
    };
    const onGround = (id: number): boolean => (q.st()?.groundItems ?? []).some((g: any) => g.id === id);
    const takeDrop = async (id: number, area: { x: number; z: number }, wait = 25) => {
        const drop = () => (q.st()?.groundItems ?? []).find((g: any) => g.id === id);
        await q.waitUntil(() => !!drop() || held(id) > 0, 4);
        if (!drop() && !held(id)) { await within(`drop ${id}`, { ...area, tol: 1 }); await q.waitUntil(() => !!drop(), wait); }
        if (drop()) await q.step(`take ${id}`, () => { const g = drop(); return g ? q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' }) : q.waitTicks(1); }, () => held(id) > 0, 15, 4);
    };

    // ---- The obelisks.
    const place = async () => {
        const all = Object.entries(OBELISKS) as [Diamond, typeof OBELISKS[Diamond]][];
        const todo = () => all.filter(([d, o]) => !state().placed[d] && owned(o.diamond) > 0);
        // The mummies of the pyramid come next, and Damis takes the last points.
        if (!south() && state().shadow >= SHADOW.complete) await pray(false, SHANTAY_BANK);
        if (todo().some(([, o]) => !held(o.diamond))) await load('diamonds', [...todo().map(([, o]) => ({ ids: [o.diamond], count: 1, must: true })), ...desertKit()], 5, SHANTAY_BANK);
        if (!south()) await go('obelisks', { x: 3232, z: 2911, tol: 3 });
        for (const [d, o] of todo().filter(([, o]) => held(o.diamond) > 0).sort((a, b) => q.cheb(a[1].x, a[1].z) - q.cheb(b[1].x, b[1].z))) {
            await clearAttackers();
            await go(`${d} obelisk`, { x: o.x, z: o.z < 2900 ? o.z - 1 : o.z + 2, tol: 2 });
            await q.step(`place ${d}`, async () => { await shut(); await q.useOnLoc(o.diamond, o); }, () => state().placed[d], 10, 4);
            q.milestone(`placed ${d}`);
        }
        await pages(() => true, 10);
    };

    // ---- The Diamond of Shadow.
    // His first question has a "Yes" of its own, for his shop.
    const rasool = async () => {
        if (state().ice < ICE.parentsFree) await kitForRasool('ice kit', iceKit(), 12);
        await spice();
        if (state().shadow < SHADOW.heard) {
            await go('Rasool', { ...RASOOL, tol: 3 });
            await q.talk('Rasool diamonds', NPC.rasool, [/^Ask about the Diamonds of Azzanadra/i], () => state().shadow >= SHADOW.heard, { x: RASOOL.x, z: RASOOL.z }, 60, true);
            if (q.dialogOpen()) await q.converse([/^Yes$/i], () => state().shadow >= SHADOW.agreed, 80);
        }
        await pages(() => true, 20);
        if (state().shadow < SHADOW.agreed) await talk('Rasool deal', NPC.rasool, RASOOL, [/^Yes$/i], () => state().shadow >= SHADOW.agreed);
    };
    // Three locks in a row at one in two (stat_random 52,128), and each failure breaks a lockpick. The bandits round the
    // chest carry them: 18 of 128 pockets (pickpocket.dbrow pickpocket_desert_bandit).
    let campTrips = 0;
    const chest = async () => {
        if (!south()) await load('camp kit', [{ ids: [ITEM.lockpick], count: CHEST_PICKS }, { ids: ANTIPOISON, count: 1 }, ...diamondTakes(), ...desertKit()], 7, SHANTAY_BANK);
        await go('Laheeb chest', { x: 3169, z: 2968, tol: 1 });
        let tries = 0, pockets = 0;
        for (const t0 = q.T(); !held(ITEM.cross) && q.T() - t0 < CHEST_TICKS;) {
            await q.guard('Laheeb chest');
            // The pockets hurt, and bad luck lasts longer than the food. He walks to the bank and comes back with a new kit.
            if (q.hp() < 60 && !q.inv().some((i: any) => q.food.includes(i.id)) && ++campTrips <= 8) {
                note('CHEST', { tries, pockets, hungry: q.hp() });
                await shut();
                return q.travel('Shantay bank', { ...SHANTAY_BANK, tol: 3 });
            }
            // The pockets fill the pack, and the server puts a cross that has no slot on the ground. The pickup guard of an Iron Man
            // stage refuses that pile. The open chest gives another cross once a slot is free.
            if (q.inv().length >= 28) {
                const spare = CHEST_JUNK.find(id => held(id) > 0) ?? (held(ITEM.lockpick) > 1 ? ITEM.lockpick : q.food.find((id: number) => held(id) > 0));
                if (spare !== undefined) await q.s.direct({ type: 'dropItem', slot: q.slot(spare)!, reason: 'SDK' });
                await q.waitTicks(1);
                continue;
            }
            if (state().crossChestOpen || held(ITEM.lockpick)) {
                const picks = held(ITEM.lockpick);
                await within('Laheeb chest', { x: 3169, z: 2968, tol: 1 });
                tries++;
                if (picks && !state().crossChestOpen) await q.useOnLoc(ITEM.lockpick, LAHEEB_CHEST); else await q.opLoc(LAHEEB_CHEST, 1);
                await q.waitUntil(() => held(ITEM.lockpick) < picks || held(ITEM.cross) > 0, 14);
                const cure = [...ANTIPOISON].reverse().find(id => held(id) > 0);
                if (cure !== undefined && (q.st()?.player as any)?.poisoned) await q.s.direct({ type: 'useInventoryItem', slot: q.slot(cure)!, optionIndex: 1, reason: 'SDK' });
                continue;
            }
            const n = npcs(NPC.bandit).find(b => b.optionsWithIndex?.some((o: any) => /pickpocket/i.test(o.text)) && b.reachable !== false);
            if (!n) { await within('bandits', { x: 3172, z: 2976, tol: 2 }); await q.waitTicks(1); continue; }
            pockets++;
            const seen = q.msgCount(/you (pick the|fail to pick)|stunned/i);
            await q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: q.opIndex(n, /pickpocket/i), reason: 'SDK' });
            await q.waitUntil(() => q.msgCount(/you (pick the|fail to pick)|stunned/i) > seen, 6);
            await q.waitTicks(1);
        }
        note('CHEST', { tries, pockets, cross: held(ITEM.cross) });
        if (!held(ITEM.cross)) await q.fail('no gilded cross');
    };
    const diamondTakes = (): Take[] => (Object.entries(OBELISKS) as [Diamond, typeof OBELISKS[Diamond]][]).filter(([d, o]) => !state().placed[d] && owned(o.diamond) > 0).map(([, o]) => ({ ids: [o.diamond], count: 1 }));
    const ring = async () => {
        if (state().shadow < SHADOW.complete) await kitForRasool('shadow kit', shadowKit(), 10);
        if (state().shadow === SHADOW.agreed) return talk('Rasool cross', NPC.rasool, RASOOL, [], () => state().shadow >= SHADOW.ring && held(ITEM.ring) > 0);
        return talk('Rasool ring', NPC.rasool, RASOOL, [/lost that ring/i], () => held(ITEM.ring) > 0);
    };
    const inShadow = () => z() >= 5056 && z() < 5120 && x() >= 2624 && x() < 2752;
    // Lost fights with Dessous and the cold can take the runes of the last guardian, and no step of the row buys them inside the quest.
    const fillForDamis = async () => {
        const key = `treasure-damis:${q.s.name.toLowerCase()}`;
        const lack = await buyRunesForDamis({
            hp: damisHp(state()), spareAirs: HOME_AIRS,
            have: () => ({ deaths: owned(ITEM.deathRune), chaos: owned(FIRE_BOLT.key), airs: owned(ITEM.airRune) }),
            buy: async order => {
                // The Magic Guild asks for the level of now (magic_guild.rs2).
                if (magicNow() < 66) return {};
                const r = await runGuildRunes(q.s, { alch: false, laws: 0, held: order, keepCoins: PURSE });
                note('RUNES', { bought: r.bought, coins: r.coins, ticks: r.ticks });
                bank = await openBankChecked(p, 'after the runes');
                await closeBankChecked(p);
                return 'missing' in r ? { missing: r.missing } : {};
            },
            wait: deaths => magicNow() < 66 ? null : shelfWaitText(key, { missing: deaths, every: DEATH_REFILL_TICKS }),
        });
        if (lack) await q.fail(lack);
        clearShelfWaits(key);
    };
    const damis = async () => {
        if (!inShadow()) {
            await fillForDamis();
            await load('shadow kit', shadowKit(), 10);
            // The skeletons and hounds of his hall join in, and only Protect from Melee stops them all.
            if (state().shadow < SHADOW.complete) await pray(true);
            await go('shadow ladder', { x: 2546, z: 3420, tol: 1 });
            await wear(ITEM.ring);
            await q.step('shadow ladder', () => q.opLoc(SHADOW_LADDER, 1), inShadow, 8, 5);
        }
        await wear(ITEM.ring);
        await q.wieldCastStaff(FIRE_BLAST.runes);
        const foe = () => npcs(/^damis$/i)[0];
        for (let k = 0; k < 4 && state().shadow < SHADOW.complete; k++) {
            if (!foe()) {
                protect(PROTECT.melee);
                // Out of the zone first, so that the next step calls him.
                if (inDamisZone(x(), z())) await within('hall', { x: 2738, z: 5080, tol: 1 });
                await within('hall edge', { x: 2737, z: 5086, tol: 1 });
                await q.step('call Damis', () => q.s.direct({ type: 'walkTo', x: 2737, z: 5089, running: true, reason: 'SDK' }), () => !!foe(), 6, 4);
            }
            await fight({ label: 'Damis', foe, over: () => state().shadow >= SHADOW.complete, spells: [FIRE_BLAST, FIRE_BOLT], room: DAMIS_HALL, ticks: 700,
                risen: () => state().shadow === SHADOW.changed,
                guard: n => !attackers().some(a => a.distance <= 3) || !n || (q.st()?.prayers?.prayerPoints ?? 0) === 0 ? undefined : PROTECT.melee });
        }
        protect(undefined);
        if (state().shadow < SHADOW.complete) await q.fail('Damis stands');
        await takeDrop(ITEM.shadowDiamond, DAMIS_SPAWN);
        if (!held(ITEM.shadowDiamond)) await q.fail('no Diamond of Shadow');
        q.milestone('shadow diamond');
    };

    // ---- The Diamond of Ice. Beyond the gate the cold takes one from each skill in ten ticks, and all run energy.
    const ice = async () => {
        const s = state();
        if (s.ice >= ICE.parentsFree || s.placed.ice) return talk('troll child diamond', NPC.child, TROLL_CHILD, [], () => held(ITEM.iceDiamond) > 0);
        if (!icy() || leftOnFoot) {
            leftOnFoot = false;
            await spikes();
            await regainMagic();
            await lawsForIce();
            await load('ice kit', iceKit(), 12);
            // The five trolls take a whole bar and Kamil about 60 points: without a potion it is two trips, each with a full bar.
            await pray(!hasPotion());
            // One law rune stays for the way out. With fewer than three the way leads on foot through the arena of the trolls.
            const wayOut = new Map([[ITEM.lawRune, 1]]);
            if (held(ITEM.lawRune) < ICE_LAWS || !q.canCast('magic:trollheim_teleport')) {
                await go('arena of the trolls', TROLL_ARENA_WEST, wayOut);
                await crossTrollArena(q.s, () => q.stats.died);
            }
            await go('troll child', TROLL_CHILD, wayOut);
        }
        if (s.ice < ICE.treat) {
            await q.step('treat for the troll child', () => { const n = q.npc(NPC.child), sweet = SWEETS.find(id => held(id) > 0); return n && sweet !== undefined ? q.useOnNpc(sweet, n) : q.waitTicks(1); }, () => state().ice >= ICE.treat, 10, 4);
            await pages(() => true, 20);
        }
        if (state().ice < ICE.agreed) await talk('troll child deal', NPC.child, TROLL_CHILD, [/^Yes$/i], () => state().ice >= ICE.agreed);
        await wear(ITEM.spikedBoots);
        if (!beyondGate()) {
            await q.step('ice gate', async () => {
                await q.opLoc(ICE_GATE, 1);
                await q.waitUntil(() => q.dialogOpen() || x() >= 2839, 8);
                if (q.dialogOpen()) await pages(() => true, 20);
            }, () => x() >= 2839, 6, 6);
        }
        if (state().trolls < 5) {
            // The cold takes a point of each skill in ten ticks east of x 2839 (chill_zones.dbrow ice_path_zones), so the blasts want
            // Magic 59 at the last troll and at Kamil. It is single combat: the troll that fights the account is the only one it can hit,
            // and else the nearest one, until it falls.
            const t0 = q.T();
            let target = -1, casts = 0;
            const pick = () => {
                const all = npcs(NPC.iceTroll).filter(n => n.hp !== 0 && attackable(n) && n.reachable !== false);
                const n = aim(attackers().find(t => t.index === target) ?? attacker() ?? all.find(t => t.index === target) ?? all[0]);
                target = n?.index ?? -1;
                return n;
            };
            let counted = state().trolls;
            while (state().trolls < 5 && q.T() - t0 < 700) {
                // A troll takes about 65 ticks, so 13 points of the prayer and 7 of the cold. The server keeps the dead ones.
                if (state().trolls !== counted) { counted = state().trolls; if (counted < 5 && !hasPotion() && prayerLeft() < 28) await leaveCold('prayer'); }
                await q.guard('ice trolls');
                await coldBail();
                await drinkPrayer();
                protect(PROTECT.melee);
                const n = pick();
                if (!n) {
                    if (!at(TROLL_FIELD, 1)) await q.s.direct({ type: 'walkTo', x: TROLL_FIELD.x, z: TROLL_FIELD.z, running: true, reason: 'SDK' });
                    await q.waitTicks(2);
                } else if (ready(thrifty('trolls', FIRE_BLAST, FIRE_BOLT))) {
                    if (await cast(n, ready(thrifty('trolls', FIRE_BLAST, FIRE_BOLT))!)) casts++; else await q.waitTicks(1);
                } else {
                    const dead = state().trolls;
                    await fight({ label: 'ice troll', foe: pick, over: () => state().trolls > dead, guard: () => PROTECT.melee, ticks: 120 });
                }
            }
            protect(undefined);
            note('TROLLS', { dead: state().trolls, ticks: q.T() - t0, casts, hp: q.hp(), magic: q.s.sdk.getSkill('Magic')?.level });
            if (state().trolls < 5) await q.fail(`ice trolls ${state().trolls} of 5`);
            q.milestone('ice trolls');
        }
        // The trolls stay dead, so the account comes back with a full bar instead of meeting the wolves and Kamil without points.
        if (!state().kamilDead && !hasPotion() && prayerLeft() < Math.min(60, (q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1) * 0.8)) await leaveCold('prayer');
        // Kamil takes about 20 blasts of Magic 59. Below that only bolts are left, and the cold ended such a fight with him alive.
        if (!state().kamilDead && weak()) await leaveCold('magic');
        protect(PROTECT.melee);
        const cave = () => x() >= 2872 || z() >= 3748 || q.lvl() > 0;
        if (!cave()) {
            await within('ice cave', { x: 2867, z: 3720, tol: 1 });
            await q.step('ice cave', () => q.opLoc(ICE_CAVE, 1), cave, 10, 5);
        }
        const kamil = () => npcs(/^kamil$/i)[0];
        for (let k = 0; k < 4 && !state().kamilDead; k++) {
            if (!kamil()) {
                if (k > 0) await within('west of the call', { x: 2866, z: 3756, tol: 1 });
                // West of x 2888 a valley without a way out lies on the straight line to him, and a walk that a meal stops goes on into it.
                if (x() > 2876) await q.walk('Kamil', [...KAMIL_WAY.filter(p => p.z > z() || (x() < 2889 && z() < 3745)), KAMIL_ZONE]);
                else await within('Kamil', KAMIL_ZONE);
            }
            // Under Protect from Magic he comes beside the player and casts no more (dt_kamil.rs2 kamil_attack); his blows then
            // want Protect from Melee, which leaves one cast in three, of 5.
            await fight({ label: 'Kamil', foe: kamil, over: () => state().kamilDead, get spells() { return thrifty('kamil', FIRE_BLAST, FIRE_BOLT); }, seek: KAMIL_REACH, guard: n => !n ? (attacker() ? PROTECT.melee : undefined) : n.distance > 1 ? PROTECT.magic : PROTECT.melee, ticks: 300 });
        }
        if (!state().kamilDead) await q.fail('Kamil stands');
        await pages(() => true, 15);
        if (q.inv().length < 28 && onGround(ITEM.superRestore)) await takeDrop(ITEM.superRestore, { x: x(), z: z() }, 1);
        q.milestone('kamil');
        protect(attacker() ? PROTECT.melee : undefined);
        for (let k = 0; k < 6 && q.lvl() < 2; k++) {
            if (q.lvl() === 0) {
                await within('ice ledge', { x: 2838, z: 3806, tol: 1 });
                await wear(ITEM.spikedBoots);
                await q.step('up the ledge', () => q.opLoc(LEDGE, 1), () => q.lvl() === 1, 8, 4);
            }
            await q.s.direct({ type: 'walkTo', x: 2855, z: 3809, running: true, reason: 'SDK' });
            for (let still = 0, last = ''; still < 6 && q.lvl() === 1 && !q.near(2855, 3809, 1);) {
                await q.guard('ice path');
                await coldBail();
                await q.waitTicks(1);
                const here = `${x()},${z()}`;
                still = here === last ? still + 1 : 0;
                last = here;
                if (still === 3) await q.s.direct({ type: 'walkTo', x: 2855, z: 3809, running: true, reason: 'SDK' });
            }
            if (q.lvl() === 1 && q.near(2855, 3809, 3)) await q.step('small ice gate', () => q.opLoc(SMALL_GATE, 1), () => q.lvl() === 2, 12, 4);
        }
        if (q.lvl() !== 2) await q.fail(`ice path ends at ${x()},${z()},${q.lvl()}`);
        await within('ice blocks', { x: 2828, z: 3809, tol: 1 });
        // The first option of a frozen troll is Talk-to and the second Smash-ice, and a freed troll has no second one. The block
        // refuses a spell (npc_is_attackable_opt), and a blow with the main hand breaks its 10 hitpoints.
        const smash = (n: any) => n.optionsWithIndex?.find((o: any) => /^smash/i.test(o.text));
        const t1 = q.T();
        await q.wieldWeaponBack();
        for (let blow = -9; state().ice < ICE.parentsFree && q.T() - t1 < 400;) {
            await q.guard('ice blocks');
            await coldBail();
            if (q.dialogOpen()) { await pages(() => true, 15); blow = -9; continue; }
            const n = npcs(NPC.iceBlock).find(smash);
            if (n && !q.engaged(n) && q.T() - blow > 4) { blow = q.T(); await q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: smash(n).opIndex, reason: 'SDK' }); }
            await q.waitTicks(1);
        }
        note('BLOCKS', { ticks: q.T() - t1, dad: state().dadFree, mum: state().mumFree });
        if (state().ice < ICE.parentsFree) await q.fail('the ice blocks hold');
        await q.converse([], () => held(ITEM.iceDiamond) > 0 && !q.dialogOpen(), 120);
        if (!held(ITEM.iceDiamond)) await talk('troll child diamond', NPC.child, TROLL_CHILD, [], () => held(ITEM.iceDiamond) > 0);
        q.milestone('ice diamond');
    };

    // ---- The Diamond of Blood.
    const garlic = async () => {
        if (held(ITEM.garlic) || held(ITEM.garlicPowder)) return;
        await go('garlic cupboard', { ...GARLIC_CUPBOARD, tol: 2 });
        await q.step('garlic', async () => {
            const c = q.findLoc((l: any) => /cupboard/i.test(l.name ?? '') && l.distance <= 5);
            if (c) await q.opLoc(c, q.opIndex(c, /^(open|search)$/i));
            await q.waitUntil(() => held(ITEM.garlic) > 0, 4);
        }, () => held(ITEM.garlic) > 0, 4, 5);
    };
    const onIsland = () => q.lvl() === 0 && z() < 3400 && z() > 3320 && x() < 2880;
    const blood = async () => {
        const s = state();
        if (s.blood >= BLOOD.dessousDead) return talk('Malak pays', NPC.malak, MALAK, [/don't need to know anything/i], () => held(ITEM.bloodDiamond) > 0);
        if (s.blood < BLOOD.agreed) {
            await spice();
            await load('blood kit', [{ ids: [ITEM.silverBar], count: 1, must: true }, { ids: [ITEM.spice], count: 1, must: true }, { ids: [ITEM.garlic, ITEM.garlicPowder], count: 1 }, { ids: [ITEM.pestle], count: 1, must: true }], 4);
            // Kamil leaves no points, and Dessous comes with no altar on the way to him.
            if (!hasPotion()) await pray();
            // The pub starts a scene of its own (dt_blood.rs2 hair_of_the_dog_entered) that ends in the talk with Malak.
            await go('Hair of the Dog', { ...MALAK, tol: 3 });
            if (await q.waitUntil(() => q.dialogOpen(), 6)) await q.converse([/special Diamond/i, /^Yes$/i, /^How can I kill Dessous/i, /don't need to know anything/i], () => state().blood >= BLOOD.agreed && !q.dialogOpen(), 150);
            if (state().blood < BLOOD.agreed) await talk('Malak', NPC.malak, MALAK, [/special Diamond/i, /^Yes$/i], () => state().blood >= BLOOD.agreed, 120);
            return;
        }
        const pot = () => bestPot(held);
        const step = potStep(id => held(id));
        if (step === 'bar') return load('silver bar', [{ ids: [...POT_IDS].reverse(), count: 1 }, { ids: [ITEM.silverBar], count: 1, must: !POT_IDS.some(id => owned(id) > 0) }, { ids: [ITEM.spice], count: 1 }, { ids: [ITEM.pestle], count: 1 }], 4);
        if (step === 'make') {
            if (z() < 6400) {
                await go('Draynor trapdoor', { x: 3084, z: 3273, tol: 1 });
                await q.step('Draynor trapdoor', () => {
                    const l = q.findLoc((l: any) => (l.id === 6434 || l.id === 6435) && l.x === SEWER_TRAP.x && l.z === SEWER_TRAP.z);
                    return l ? q.opLoc(l, 1) : q.waitTicks(1);
                }, () => z() > 6400, 6, 6);
            }
            await within('Ruantun', { ...RUANTUN, tol: 2 });
            return q.step('silver pot', async () => { const n = q.npc(NPC.ruantun); if (n) await q.useOnNpc(ITEM.silverBar, n); await pages(() => pot() !== undefined, 20); }, () => pot() !== undefined, 4, 5);
        }
        if (step === 'bless') {
            // The monks of Entrana take nobody with a weapon or armour, worn or in the pack.
            if (!onIsland()) {
                await garlic();
                bank = await openBankChecked(p, 'Entrana', DRAYNOR_BANK);
                const holy = new Set([...POT_IDS, ITEM.garlic, ITEM.garlicPowder, ITEM.spice, ITEM.pestle, ITEM.coins, ...RUNES, ...q.food]);
                // Room first: a full pack keeps the last piece of armour worn, and the monk refuses it.
                await depositAllExcept(p, holy);
                await unequipAll(p, { keep: new Set([...holy].filter(id => !q.food.includes(id))) });
                await depositAllExcept(p, holy);
                bank = Object.fromEntries((q.st()?.bank?.items ?? []).map((r: any) => [r.id, r.count]));
                await walkFromBank(q.s, () => go('Entrana dock', { x: 3047, z: 3236, tol: 2 }));
                await questSail(q as any)('Entrana monk', /^monk of entrana$/i, [/ready to go/i], { x: 3047, z: 3235 }, { x: 2834, z: 3331 });
            }
            const plain = pot();
            await talk('High Priest', NPC.priest, HIGH_PRIEST, [], () => pot() !== plain);
            return;
        }
        if (step === 'pour') {
            // Everything that the fight needs is in the Canifis bank, on the way to the grave.
            // A second spice comes from Ardougne, and the bank step has no way over the Salve.
            if (!hasPotion()) await pray(false, CANIFIS_BANK);
            if (!isMorytaniaTile({ x: x(), z: z(), level: q.lvl() })) await go('Canifis bank', { ...CANIFIS_BANK, tol: 4 });
            const later = runesFor(state()), casts = blastCasts(200, FIRE_BLAST.maxHit);
            const kit: Take[] = [{ ids: PRAYER_POTIONS, count: 1 }, { ids: [STRENGTH_AMULET], count: 1 }, { ids: [ITEM.staffFire], count: 1 },
                { ids: [ITEM.deathRune], count: later.death + casts }, { ids: [ITEM.airRune], count: later.air + 4 * casts }, { ids: [FIRE_BOLT.key], count: blastCasts(200, FIRE_BOLT.maxHit) }];
            await load('Dessous kit', kit, 16, CANIFIS_BANK);
            // Bolts and sixteen lobsters win only from full hitpoints: each meal in the fight also costs a cast. The bank gives the eaten ones again.
            if (q.hp() < (q.s.sdk.getSkill('Hitpoints')?.baseLevel ?? 10) - 10) {
                await q.feedTo((q.s.sdk.getSkill('Hitpoints')?.baseLevel ?? 10) - 10, 'before Dessous');
                await load('Dessous kit', kit, 16, CANIFIS_BANK, true);
            }
            await wear(STRENGTH_AMULET);
            if (mainHand !== undefined) await wear(mainHand);
            const dessous = () => npcs(/^dessous$/i)[0];
            await go('grave', GRAVE_SIDE);
            protect(PROTECT.melee);
            if (!dessous()) await q.step('pour the pot', () => q.useOnLoc(pot()!, GRAVE), () => !!dessous() || potStep(id => held(id)) !== 'pour', 14, 3);
            await q.waitUntil(() => !!dessous(), 14);
            // Under Protect from Melee he only sends bats: 5 and 5 in ten ticks, so the fight is a race. He has 200 hitpoints and no defence
            // against magic: the runes that the other guardians do not need go first, then the dagger (stab defence 10, slash and crush 150).
            if (magicNow() >= FIRE_BOLT.level) await q.wieldCastStaff(FIRE_BLAST.runes);
            // The bats take 10 hitpoints in ten ticks and never more under the prayer, so the last meal lasts longer here.
            bailHp = 40;
            try { await fight({ label: 'Dessous', foe: dessous, get spells() { return held(ITEM.deathRune) > later.death || !held(FIRE_BOLT.key) ? [FIRE_BLAST, FIRE_BOLT] : [FIRE_BOLT]; }, over: () => state().blood >= BLOOD.dessousDead, guard: () => PROTECT.melee }); } finally { bailHp = 60; }
            protect(undefined);
            if (state().blood < BLOOD.dessousDead) await q.fail('Dessous stands');
            await pages(() => true, 15);
            return;
        }
        if (step === 'blood') {
            const before = pot();
            if (onIsland() && q.canCast('magic:varrock_teleport')) await q.teleport('Varrock teleport', 'magic:varrock_teleport', 3213, 3424);
            return talk('Malak fills the pot', NPC.malak, MALAK, [/don't need to know anything/i], () => pot() !== before);
        }
        if (step === 'garlic' && !held(ITEM.garlicPowder)) {
            await garlic();
            if (!held(ITEM.pestle)) await load('pestle', [{ ids: [ITEM.pestle], count: 1, must: true }], 4);
            await q.step('crush the garlic', () => q.useOnItem(ITEM.pestle, ITEM.garlic), () => held(ITEM.garlicPowder) > 0, 5);
        }
        const add = step === 'garlic' ? ITEM.garlicPowder : ITEM.spice, before = pot();
        // A lost fight with Dessous leaves an empty pot, and its new filling needs a second spice.
        if (add === ITEM.spice && !owned(add)) await spice();
        if (!held(add)) await load('spice', [{ ids: [add], count: 1, must: true }], 4);
        await q.step(`add ${step}`, () => q.useOnItem(add, pot()!), () => pot() !== before, 5);
    };

    // ---- The pyramid. A pit throws the player out unhurt (dt_pyramid_traps.rs2), and the way starts again at the door.
    const pyramid = async () => {
        const inside = () => (z() >= 4900 && z() < 5000 && q.lvl() > 0) || (z() >= 9280 && z() < 9344 && x() >= 3200 && x() < 3264) || (x() >= 3231 && x() <= 3234 && z() >= 2895 && z() <= 2898);
        if (!inside()) {
            if (!south()) { await load('pyramid kit', [...desertKit(), { ids: PRAYER_DOSES, count: 1 }], 10, SHANTAY_BANK); await drinkPrayer(); }
            await go('pyramid', { x: 3233, z: 2901, tol: 1 });
            await q.step('pyramid door', () => q.opLoc(PYRAMID_DOOR, 1), inside, 8, 4);
        }
        const complete = () => state().stage >= TREASURE.complete;
        for (let last = '', still = 0, falls = 0; !complete() && q.T() < 19_000;) {
            await q.guard('pyramid');
            if (q.dialogOpen()) { await q.converse([], () => complete() || !q.dialogOpen(), 60); continue; }
            const here = `${x()},${z()},${q.lvl()}`, moving = here !== last;
            last = here;
            still = moving ? 0 : still + 1;
            if (!inside()) { note('PYRAMID_OUT', { falls: ++falls }); return; }
            const azz = q.npc(NPC.azzanadra);
            protect(attacker() ? PROTECT.melee : undefined);
            await drinkPrayer();
            if (!moving && still % 3 === 1) {
                const ladder = LADDERS.find(l => l.level === q.lvl() && z() >= l.z0 && z() <= l.z1);
                if (ladder) await q.opLoc(ladder, 1);
                else if (azz && z() < 9324 && z() > 9309 && azz.reachable !== false) await q.talkTo(azz);
                else if (((await q.opLoc(HALL_DOOR, 1)) as any)?.data?.routed === false) await q.s.direct({ type: 'walkTo', ...HALL_WAY, running: true, reason: 'SDK' });
            }
            await q.waitTicks(1);
        }
    };

    // The reward sets the Ancient Magicks, which hold no spell of the other scripts, and the altar of the hall gives the normal book back.
    // The way out of a fight leads through the doorway to the mummies, and an attacked account cannot log out. So the script leaves first.
    const leavePyramid = async () => {
        const hall = () => q.lvl() === 0 && x() >= 3226 && x() <= 3241 && z() >= 9309 && z() <= 9324, book = () => word(SPELLBOOK_VARP) & 1;
        if (!hall()) return;
        await shut();
        await q.converse([], () => book() === 1, 12);
        if (book() === 1) await q.step('normal spellbook', async () => { await shut(); await q.opLoc(ZAROS_ALTAR, 1); }, () => book() === 0, 10, 4);
        const home = HOMES.find(([comp]) => q.canCast(comp));
        if (home) await q.teleport('out of the pyramid', home[0], home[1], home[2]);
        if (hall()) {
            await q.step('portal of the hall', () => q.opLoc(HALL_PORTAL, 1), () => !hall(), 10, 4);
            await q.travel('Shantay', { ...SHANTAY_BANK, tol: 4 });
        }
        note('OUT', { book: book(), inside: hall(), hp: q.hp() });
    };
    const LEGS: Readonly<Record<Exclude<Leg, 'done'>, () => Promise<unknown>>> = { start, smoke, rasool, ice, blood, chest, ring, damis, place, pyramid };
    const xp0 = q.xp('Magic');
    // The varps come with the login.
    if (state().stage === 0) await q.waitUntil(() => state().stage > 0, 2);
    note('START', { stage: state().stage, leg: nextLeg(state(), owned), only: only || undefined });
    const print = () => `${word(TREASURE_VARPS.main) & 0x3fffff},${word(TREASURE_VARPS.bits)},${word(TREASURE_VARPS.bits2)},${[...POT_IDS, ITEM.cross, ITEM.ring, ...Object.values(OBELISKS).map(o => o.diamond)].map(held).join('')}`;
    let stuck = 0, colds = 0, leg = nextLeg(state(), owned);
    while (leg !== 'done' && (!only || ONLY_LEGS[only]!.includes(leg))) {
        const t0 = q.T(), before = print();
        try { await LEGS[leg](); } catch (e) { if (!(e instanceof Cold) || ++colds > 5) throw e; }
        note('LEG', { leg, ticks: q.T() - t0, stage: state().stage, ice: state().ice, blood: state().blood, shadow: state().shadow });
        q.milestone(leg);
        stuck = print() === before ? stuck + 1 : 0;
        if (stuck >= (leg === 'pyramid' ? 12 : leg === 'chest' ? 9 : 3)) await q.fail(`leg ${leg} does not move`);
        leg = nextLeg(state(), owned);
    }
    protect(undefined);
    if (state().stage >= TREASURE.complete) await leavePyramid();
    note('END', { stage: state().stage, next: leg, magicXp: q.xp('Magic') - xp0 });
    await q.end(!!only || state().stage >= TREASURE.complete, `Desert Treasure ${state().stage} next=${leg}`);
} finally {
    if (prevQuestId === undefined) delete handoff.QUEST_SCRIPT_ID; else handoff.QUEST_SCRIPT_ID = prevQuestId;
    await q.dispose();
}

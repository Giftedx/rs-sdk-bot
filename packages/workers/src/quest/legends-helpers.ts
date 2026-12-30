// Pure Legends' Quest constants, training-reward picker, Kharazi jungle belt navigation, and solo bank swap planners.
import { MINING_PICKAXES_DESC } from '../gather/tools';
import { shelfClock } from '../../../core/src/shop-memory';
import { mealIds, mealsToTake } from '../../../core/src/meals';
import { KNIFE } from '../gather/knife-reset';
import { fireMeleeWeapon } from './sweep-plan';
import { readShopSeenFor, shelfNow } from '../../../core/src/shop-seen';
import { journalText } from '../../../core/src/quest-journal';
import { fightReserve, findAttackerNpc } from '../../../core/src/prayer-guard';
import { censusTicksPerHerb, CONTESTED_REFUSALS_PER_100, isSiteContested, UNCONTESTED_TICKS_PER_HERB, type ContestSite } from '../bank-artisan/druid-site-contest';
export { LEGENDS_NOT_YOURS_IGNORE_TICKS, LEGENDS_CONTESTED_IGNORE_TICKS, classifyLegendsFightRefusal } from './own-npc';

export const LEGENDS_ITEMS = {
    map: 714,
    comp: 715,
    bull: 716,
    sketch: 720,
    bowl: 721,
    bowlBless: 722,
    bowlPure: 726,
    reed: 727,
    book: 730,
    seeds: 735,
    seedsGerm: 736,
    weedU: 1525,
    weed: 1526,
    ardrigalU: 1527,
    ardrigal: 1528,
    weedSol: 737,
    ardrigalSol: 738,
    bravery: 739,
    hat: 740,
    crystalA: 741,
    crystalB: 742,
    crystalC: 743,
    heart: 744,
    heartGlow: 745,
    dagger: 746,
    daggerDone: 747,
    holyforce: 748,
    totem: 749,
    gift: 750,
    machete: 975,
    axe: 1359,
    scim: 1333,
    shark: 385,
    swordfish: 373,
    lobster: 379,
    papyrus: 970,
    charcoal: 973,
    coins: 995,
    logs: 1511,
    rock: 1480,
    bar: 2357,
    goldOre: 444,
    coal: 453,
    runiteOre: 451,
    runiteBar: 2363,
    hammer: 2347,
    chisel: 1755,
    lockpick: 1523,
    pick: 1275,
    soul: 566,
    mind: 558,
    earth: 557,
    law: 563,
    air: 556,
    water: 555,
    fire: 554,
    nature: 561,
    cosmic: 564,
    vialWater: 227,
    vial: 229,
    rope: 954,
    orb: 567,
    glassPipe: 1785,
    moltenGlass: 1775,
    sodaAsh: 1781,
    seaweed: 401,
    bucketSand: 1783,
    bucket: 1925,
    staffOfAir: 1381,
    staffOfFire: 1387,
    goldsmithGauntlets: 776,
    antiDragonShield: 1540,
} as const;

export const LEGENDS_PRAYER_POTS = [2434, 139, 141, 143] as const;
export type LegendsSummon = 'fire' | 'water' | 'final';
// The three heroes of the final fight took 32 to 45 points with the prayer on at each hit (hosted probe legends-quest,
// 3 seeds). The held prayer of legendsHoldPrayer adds about 25 points (estimate: 130 ticks, 1 point for 5 ticks).
export const LEGENDS_HEROES_PRAYER = 70;

// A dead hero starts the next summon, which delays the player for about 18 ticks. The server drops each prayer button in
// that time, so the prayer has to be on before the hero dies. No summon comes after Nezikchened himself (`last`).
export function legendsHoldPrayer(npc: { healthPercent?: number | null } | undefined, summoning: boolean, last = false): boolean {
    return !npc || summoning || (!last && (npc.healthPercent ?? 100) <= 25);
}

/**
 * nezikchened.rs2: a thrown dagger returns before the attack delay is set, so the demon strikes again on the next tick, on a
 * hit and on a dodge. The flicked protection is off on that tick, so the guard asks this and holds it.
 */
export const legendsDaggerThrown = (st: { tick?: number; gameMessages?: readonly { tick: number; text: string }[] } | null | undefined): boolean =>
    (st?.gameMessages ?? []).some(m => (st?.tick ?? 0) - m.tick <= 1 && /takes out a dark dagger/i.test(m.text));

// The points that the protection took at worst, and those for the way to the next refill (3 hosted seeds). The caves have no
// altar: after the three heroes comes the summon of the water, with a drain of 18, then its fight and a way out past the death
// wings, with no food left. The fight of the water starts with 21 to 28 points and keeps them all for that. The last
// summon drains the points to 0, so the heroes of the final fight keep nothing for later. A fight drinks a dose below 6 points,
// and the doses are for after the drains, so each `after` but the last one is 8 or more.
type LegendsFoe = 'nez' | 'san' | 'irvig' | 'ranalph';
const LEGENDS_BOOST: Record<'first' | 'hero' | 'water' | 'final', Partial<Record<LegendsFoe, readonly [protect: number, after: number]>>> = {
    first: { nez: [9, 8] },
    hero: { san: [7, 67], irvig: [15, 52], ranalph: [9, 43] },
    water: {},
    final: { san: [20, 57], irvig: [29, 28], ranalph: [20, 8], nez: [12, 3] },
};
/** The points that the boost of a Legends fight leaves for the protection. */
export function legendsBoostReserve(fight: string, foe: string | undefined, healthPercent: number | null | undefined): number {
    const table = LEGENDS_BOOST[fight === 'final' ? 'final' : fight === 'nezikchened water' ? 'water' : fight.startsWith('hero') ? 'hero' : 'first'];
    const [protect, after] = table[foe as LegendsFoe] ?? [0, Infinity];
    return fightReserve(protect, after, healthPercent);
}

// PlayerOps.STAT_SUB uses base level for the percentages in ungadulu.rs2 and nezikchened.rs2.
// Echned removes 18 points. The potion effect in consume_effects.dbrow restores 7 + 25% of base.
export function legendsSummonPrayer(fight: LegendsSummon, base: number, points: number, count: (id: number) => number) {
    const drain = fight === 'water' ? 18 : Math.floor(base * (fight === 'fire' ? 90 : 75) / 100);
    const doses = legendsDoses(count);
    const sips = (want: number) => Math.max(0, Math.ceil((want - points) / (7 + Math.floor(base / 4))));
    // The drain of `fire` and `final` takes more points than a dose gives, so the cheapest dose is the one after the
    // drain. Before it, only the three heroes of the final fight need points.
    if (fight !== 'water') {
        const target = fight === 'final' ? Math.min(base, LEGENDS_HEROES_PRAYER) : 0, needed = sips(target);
        if (doses > needed) return { drain, target, doses, needed, covered: true, after: true };
        // The heroes leave fewer points than the final drain takes, from any start: without a dose for after it, Nezikchened
        // fights an account with no prayer. The last dose stays for that.
        if (fight === 'final') return { drain, target, doses, needed: Math.min(needed, Math.max(0, doses - 1)), covered: false, after: doses > 0 };
    }
    // Leave a margin for the summoning dialogue.
    const target = Math.min(base, drain + 4), needed = sips(target);
    return { drain, target, doses, needed, covered: doses >= needed, after: false };
}

// Echned drains 18 Prayer flat (echned_zekin.rs2:69), and Phase C+D (jungle, trials, 3 Ancient Heroes,
// Nezikchened water, trialsBack Death Wings, Yommi totem Jungle Wolves, Shilo Undead Ones) spends ~18-23
// more points in holds/flicks. With 0 potions and 36 points, both MoreHaggis s7 and s8 hit 0 Prayer before
// Shilo Bank (s8 took protectableTaken=5 from Jungle Wolf/Undead One at points=0).
export const LEGENDS_CAVES_MIN_PRAYER = 55;

export function needsLegendsCavesAltarRecharge(
    base: number,
    points: number,
    water: { covered: boolean; doses: number },
): boolean {
    const doseRestore = 7 + Math.floor(base / 4);
    const effectivePoints = points + water.doses * doseRestore;
    return !water.covered || effectivePoints < Math.min(base, LEGENDS_CAVES_MIN_PRAYER);
}
export const LEGENDS_ANTIPOS = [2446, 175, 177, 179, 2448, 181, 183, 185] as const;
/** The meals of a full kit heal this: 10 salmon. */
export const LEGENDS_KIT_HEAL = 90;
/** Hitpoints beyond a full bar that the pack holds at the start of the last fight. */
export const LEGENDS_FINAL_HEAL = 30;
/** Under this part of the Hitpoints, with no meal left, the last fight goes on after a trip. The flee guard ends the run at 0.3. */
export const LEGENDS_LEAVE_PART = 0.45;
export const legendsLeavesFinal = (hp: number, maxHp: number, meals: number, canTeleport: boolean): boolean =>
    canTeleport && meals === 0 && hp > 0 && hp <= maxHp * LEGENDS_LEAVE_PART;

/**
 * The Death wing to kill at the strength gate, or undefined when the gate is free. Each hit of a wing closes the pages of
 * the gate, so the wings that hunt the player (`self`) and those beside it die first. A wing farther off that hunts nobody
 * is left alone: a walk to it costs a fight of about 60 ticks.
 */
export function legendsGateWing<W extends { index: number; z: number; distance: number; targetIndex?: number }>(wings: readonly W[], self: number, current: number): W | undefined {
    const near = wings.filter(w => w.z < 9314 && w.distance <= 5 && (w.targetIndex === self || w.distance <= 2));
    return near.find(w => w.index === current) ?? near[0];
}
export const LEGENDS_SUPER_STRENGTH = [161, 159, 157, 2440];

// The runes the cave wall takes, in its order (quest_legends.rs2 [oplocu,lgancientwalldoor]: soul, mind, earth, then
// 2 laws). Every router walk from the segment A kit to the wall keeps them (quest-lib keepForQuest).
export const LEGENDS_RUNE_WALL: ReadonlyMap<number, number> = new Map([
    [LEGENDS_ITEMS.soul, 1], [LEGENDS_ITEMS.mind, 1], [LEGENDS_ITEMS.earth, 1], [LEGENDS_ITEMS.law, 2],
]);
/** The same runes by item name, for the walks that pass a bank while they lie in it (walk-leg.ts withWalkHold). */
export const LEGENDS_WALL_HOLD = { soulrune: 1, mindrune: 1, earthrune: 1, lawrune: 2 } as const;
/** The soul, mind and earth rune that the wall still needs and the account does not own. */
export const legendsWallRunesShort = (count: (id: number) => number): string[] =>
    ([['Soul', LEGENDS_ITEMS.soul], ['Mind', LEGENDS_ITEMS.mind], ['Earth', LEGENDS_ITEMS.earth]] as const).filter(([, id]) => count(id) === 0).map(([name]) => name);
// Two laws open the wall. The gate, altar visits and final Camelot trip share four more.
export const LEGENDS_LAWS = 6;
// The Ardougne Teleport out of the Yanille dungeon after the lockpick (legends-prep.ts needExitTele).
export const LEGENDS_YANILLE_EXIT_LAWS = 2;
export const YANILLE_MAGIC_GUILD = { x: 2599, z: 3088 } as const;
export const WATCHTOWER_TELEPORT_MIN_DIST = 120;

export function guildLawTarget(leftInBank: number, exitYanille: boolean): number {
    const exit = exitYanille ? LEGENDS_YANILLE_EXIT_LAWS : 0;
    return Math.max(0, LEGENDS_LAWS - leftInBank) + exit;
}

/**
 * Total Law runes to hold leaving the Yanille Magic Guild rune shop. Preserves `guildLawTarget` while allowing
 * optional extra Laws (`extraAltarLaws`, e.g. +3 so both solo altar trips can cast Ardougne Teleport without spending
 * the final Camelot turn-in Law) when the shop is already being visited.
 */
export function legendsMagicGuildLawTarget(
    leftInBank: number,
    exitYanille: boolean,
    extraAltarLaws = 0,
): number {
    const base = guildLawTarget(leftInBank, exitYanille);
    if (extraAltarLaws <= 0) return base;
    const exit = exitYanille ? LEGENDS_YANILLE_EXIT_LAWS : 0;
    return Math.max(base, Math.max(0, (LEGENDS_LAWS + extraAltarLaws) - leftInBank) + exit);
}

/**
 * Whether `prepSoloSegA` should cast Watchtower Teleport (2 Law + 2 Earth, Magic 58, Watch Tower complete) before
 * walking to the Yanille Magic Guild instead of routing overland/spirit-tree from far mainland banks.
 */
export function shouldWatchtowerToYanille(o: {
    pos: { x: number; z: number; level?: number };
    magicLevel: number;
    watchtowerComplete: boolean;
    bankLaws: number;
    bankEarths: number;
}): boolean {
    if (!o.watchtowerComplete || o.magicLevel < 58) return false;
    if (o.bankLaws < 2 || o.bankEarths < 2) return false;
    if ((o.pos.level ?? 0) !== 0) return false;
    return Math.max(Math.abs(o.pos.x - YANILLE_MAGIC_GUILD.x), Math.abs(o.pos.z - YANILLE_MAGIC_GUILD.z)) > WATCHTOWER_TELEPORT_MIN_DIST;
}

export type LegendsAltarTeleport = 'ardougne' | 'camelot' | null;

/**
 * Picks the fastest safe teleport off Karamja for `rechargeAtAltar`. Prefers Ardougne Teleport (East Ardougne Church
 * Altar at 2617,3308 -> Barnaby 2681,3275 = ~108 tiles vs Camelot -> Seers Altar -> Barnaby = ~258 tiles) when Plague
 * City is complete and enough free Laws (preserving 1 Law for segE Camelot turn-in when `reserveSegELaw` is set) and
 * free Waters (above any Charge Water Orb reserve) remain; otherwise falls back cleanly to Camelot Teleport.
 */
export function chooseLegendsAltarTeleport(o: {
    freeLaws: number;
    freeWaters: number;
    freeAirs: number;
    magicLevel: number;
    plagueCityComplete: boolean;
    reserveSegELaw?: boolean;
}): LegendsAltarTeleport {
    const ardyMinLaws = o.reserveSegELaw ? 3 : 2;
    if (o.plagueCityComplete && o.magicLevel >= 51 && o.freeLaws >= ardyMinLaws && o.freeWaters >= 2) {
        return 'ardougne';
    }
    if (o.magicLevel >= 45 && o.freeLaws >= 1 && o.freeAirs >= 5) {
        return 'camelot';
    }
    return null;
}

export interface ObliShiloNeed {
    needPapyrus: number;
    needCharcoal: number;
    needHammer: boolean;
    needChisel: boolean;
    needRope: boolean;
    needVialWater: boolean;
}

export function planObliShiloNeed(owned: Readonly<Record<number, number>>): ObliShiloNeed {
    const miss = missingLegendsSupplies(owned);
    const cnt = (id: number) => owned[id] ?? 0;
    return {
        needPapyrus: miss.needPapyrus,
        needCharcoal: miss.needCharcoal,
        needHammer: miss.needHammer,
        needChisel: miss.needChisel,
        needRope: miss.needRope,
        needVialWater: cnt(LEGENDS_ITEMS.bravery) === 0 && cnt(LEGENDS_ITEMS.vialWater) === 0,
    };
}

export function hasObliShiloNeed(need: ObliShiloNeed): boolean {
    return need.needPapyrus > 0
        || need.needCharcoal > 0
        || need.needHammer
        || need.needChisel
        || need.needRope
        || need.needVialWater;
}

export function obliShiloBuySpecs(
    need: ObliShiloNeed,
    pack: Readonly<Record<number, number>> = {},
): Array<{ id: number; pattern: RegExp; wantTotal: number }> {
    const held = (id: number) => pack[id] ?? 0;
    const specs: Array<{ id: number; pattern: RegExp; wantTotal: number }> = [];
    if (need.needPapyrus > 0 && held(LEGENDS_ITEMS.papyrus) < 5) {
        specs.push({ id: LEGENDS_ITEMS.papyrus, pattern: /^papyrus$/i, wantTotal: Math.min(5, held(LEGENDS_ITEMS.papyrus) + need.needPapyrus) });
    }
    if (need.needCharcoal > 0 && held(LEGENDS_ITEMS.charcoal) < 5) {
        specs.push({ id: LEGENDS_ITEMS.charcoal, pattern: /^charcoal$/i, wantTotal: Math.min(5, held(LEGENDS_ITEMS.charcoal) + need.needCharcoal) });
    }
    if (need.needHammer && held(LEGENDS_ITEMS.hammer) < 1) {
        specs.push({ id: LEGENDS_ITEMS.hammer, pattern: /^hammer$/i, wantTotal: 1 });
    }
    if (need.needChisel && held(LEGENDS_ITEMS.chisel) < 1) {
        specs.push({ id: LEGENDS_ITEMS.chisel, pattern: /^chisel$/i, wantTotal: 1 });
    }
    if (need.needRope && held(LEGENDS_ITEMS.rope) < 1) {
        specs.push({ id: LEGENDS_ITEMS.rope, pattern: /^rope$/i, wantTotal: 1 });
    }
    if (need.needVialWater && held(LEGENDS_ITEMS.vialWater) < 1) {
        specs.push({ id: LEGENDS_ITEMS.vialWater, pattern: /^vial of water$/i, wantTotal: 1 });
    }
    return specs;
}

/**
 * The chaos druid sites of the ranarr farm (legends-prep.ts ensurePrayerPots). Edgeville is not one: its druids stand
 * in the Wilderness, where another player can attack the account.
 */
export type LegendsDruidSite = Extract<ContestSite, 'yanille' | 'taverley' | 'ardougne'>;
export const LEGENDS_DRUID_SITES: readonly LegendsDruidSite[] = ['yanille', 'taverley', 'ardougne'];

/**
 * The sites the account can farm, fastest empty site first (druid-site-contest.ts UNCONTESTED_TICKS_PER_HERB: Yanille
 * 39, Taverley 58, Ardougne 70). The needs are those of the druid worker (herblore-druids.ts chooseDruidSite): the
 * Yanille room door takes Thieving 82, Agility 57 and a lockpick, the Ardougne tower door Thieving 46.
 */
export function legendsDruidSiteOrder(o: { agility: number; thieving: number; lockpick: boolean }): LegendsDruidSite[] {
    const eligible = (site: LegendsDruidSite) =>
        site === 'yanille' ? o.agility >= 57 && o.thieving >= 82 && o.lockpick
            : site === 'ardougne' ? o.thieving >= 46
                : true;
    return LEGENDS_DRUID_SITES.filter(eligible).sort((a, b) => UNCONTESTED_TICKS_PER_HERB[a] - UNCONTESTED_TICKS_PER_HERB[b]);
}

/**
 * Whether a contested druid camp should leave for one of `remaining`. Without a live census (`others === undefined`)
 * it keeps moving down the list; with a census it stays on the current site unless some remaining site is empty or has
 * a strictly lower expected `censusTicksPerHerb`.
 */
export function shouldLeaveContestedDruidSite(
    site: LegendsDruidSite,
    remaining: readonly LegendsDruidSite[],
    others?: Partial<Record<LegendsDruidSite, number>>,
): boolean {
    if (remaining.length === 0) return false;
    if (!others) return true;
    const cur = censusTicksPerHerb(site, others[site]);
    return remaining.some((next) => (others[next] ?? 0) === 0 || censusTicksPerHerb(next, others[next]) < cur);
}

/**
 * Drops sites already proved contested inline (e.g. Yanille after the lockpick pickup) when another eligible site
 * remains, falling back to `order` if every eligible site was in `skip`.
 */
export function orderLegendsDruidSites(
    order: readonly LegendsDruidSite[],
    skip?: ReadonlySet<LegendsDruidSite>,
): LegendsDruidSite[] {
    if (!skip || skip.size === 0) return [...order];
    const filtered = order.filter((s) => !skip.has(s));
    return filtered.length > 0 ? filtered : [...order];
}

/**
 * Surplus teleport runes a druid camp trip can carry without touching `reserveLaws` (the quest's reserved Law runes).
 */
export function campKitTeleportRunes(
    bank0: Readonly<Record<number, number>>,
    reserveLaws = LEGENDS_LAWS,
): Array<{ id: number; amount: number }> {
    const surplusLaws = Math.min(4, Math.max(0, (bank0[LEGENDS_ITEMS.law] ?? 0) - reserveLaws));
    if (surplusLaws <= 0) return [];
    const out: Array<{ id: number; amount: number }> = [{ id: LEGENDS_ITEMS.law, amount: surplusLaws }];
    const waters = Math.min(6, bank0[LEGENDS_ITEMS.water] ?? 0);
    if (waters > 0) out.push({ id: LEGENDS_ITEMS.water, amount: waters });
    const airs = Math.min(12, bank0[LEGENDS_ITEMS.air] ?? 0);
    if (airs > 0) out.push({ id: LEGENDS_ITEMS.air, amount: airs });
    return out;
}

// A chaos druid respawns 50 ticks after its death (all.npc respawnrate=50), so at a site with no other player a druid
// stands up within 50 ticks of the last kill; the 20 more ticks cover the walk to it and the first swings. The live
// watch (scripts/ironman-live-run/live-watch.ts) aborts a run after 120 ticks with no progress in a small box
// (RUBBER_BAND) or 180 (STALL_HIGH_IDLE). Live IronKilt plan-61 stood 850 ticks in the contested Ardougne tower for 13
// kills before RUBBER_BAND and STALL_HIGH_IDLE ended it.
export const CAMP_IDLE_LEAVE_TICKS = 70;
// The refusal sample of a camp: shorter than the druid worker's CONTEST_SAMPLE_SITE_TICKS, because a Legends farm
// wants 1 or 2 ranarrs, not a Herblore level.
export const CAMP_CONTEST_SAMPLE_TICKS = 100;
// The server sends "Someone else is fighting that." only when another player hit the druid in the last 8 ticks
// (skill_combat/scripts/player/player_combat.rs2 player_in_combat_check), so a site with no other player gives 0
// (hosted bench extra:legends-prep-druid-ranarr, 9 Yanille camps). This many refusals before the sample ends means a
// rate of at least twice CONTESTED_REFUSALS_PER_100: live IronKilt plan-61 counted 25 at Yanille and 24 at Taverley in
// 100 site ticks, which reach 8 at about 33.
export const CAMP_CONTEST_FAST_REFUSALS = 2 * CONTESTED_REFUSALS_PER_100;

export type CampLeave = 'idle' | 'contested';

/**
 * Why a camp should end now: 'idle' after CAMP_IDLE_LEAVE_TICKS with no combat XP, no fight and no loot, 'contested' at
 * CAMP_CONTEST_FAST_REFUSALS "Someone else is fighting that." refusals, or when they reach the druid worker's switch
 * rate (isSiteContested) after the sample.
 */
export function campLeaveReason(o: { now: number; siteStartTick: number; lastProgressTick: number; refusals: number }): CampLeave | null {
    if (o.now - o.lastProgressTick >= CAMP_IDLE_LEAVE_TICKS) return 'idle';
    if (o.refusals >= CAMP_CONTEST_FAST_REFUSALS) return 'contested';
    const siteTicks = Math.max(0, o.now - o.siteStartTick);
    const refusalsPer100 = siteTicks > 0 ? (100 * o.refusals) / siteTicks : 0;
    return isSiteContested({ siteTicks, refusalsPer100 }, CAMP_CONTEST_SAMPLE_TICKS) ? 'contested' : null;
}

export const LEGENDS_GEM_PAIRS: ReadonlyArray<readonly [cutId: number, uncutId: number]> = [
    [1611, 1627], // jade
    [1609, 1625], // opal
    [1605, 1621], // emerald
    [1603, 1619], // ruby
    [1601, 1617], // diamond
    [1607, 1623], // sapphire
    [1613, 1629], // topaz
];

export const LEGENDS_CAVE_GEMS: ReadonlyArray<readonly [id: number, x: number, z: number]> = [
    [1611, 2771, 9303],
    [1609, 2764, 9309],
    [1605, 2757, 9297],
    [1603, 2767, 9289],
    [1601, 2774, 9287],
    [1607, 2781, 9291],
    [1613, 2772, 9295],
];

export const LEGENDS_REWARD_PLANNER = ['Prayer', 'Prayer', 'Prayer', 'Herblore'] as const;

/** Realistic planner levels right before stage 49 (`legends-quest`). */
export const LEGENDS_PLANNER_LEVELS: Readonly<Record<string, number>> = {
    Attack: 99,
    Strength: 99,
    Defence: 99,
    Hitpoints: 99,
    Ranged: 99,
    Prayer: 47,
    Magic: 75,
    Cooking: 99,
    Woodcutting: 99,
    Fletching: 99,
    Fishing: 99,
    Firemaking: 99,
    Crafting: 89,
    Smithing: 99,
    Mining: 99,
    Herblore: 83,
    Agility: 99,
    Thieving: 99,
    Runecraft: 99,
};

export interface TrainingPicker {
    refresh(): void;
    remaining(): string[];
    pickPatterns(): RegExp[];
    counts(): Record<string, number>;
    isSatisfied(): boolean;
}

/**
 * Tracks repeated skill reward selections with Radimus (e.g. 3x Prayer + 1x Herblore).
 * Uses XP deltas between checks so selecting the same skill multiple times never drops remaining picks.
 */
export function createTrainingPicker(
    trainList: readonly string[],
    readXp: (skill: string) => number,
): TrainingPicker {
    const wantedOrder: string[] = [];
    const wanted = new Map<string, number>();
    for (const raw of trainList) {
        const skill = raw.trim();
        if (!skill) continue;
        if (!wanted.has(skill)) wantedOrder.push(skill);
        wanted.set(skill, (wanted.get(skill) ?? 0) + 1);
    }
    const got = new Map<string, number>();
    const lastXp = new Map<string, number>();
    for (const skill of wantedOrder) {
        got.set(skill, 0);
        lastXp.set(skill, readXp(skill));
    }

    const refresh = () => {
        for (const skill of wantedOrder) {
            const cur = readXp(skill);
            const prev = lastXp.get(skill) ?? cur;
            if (cur > prev) {
                got.set(skill, (got.get(skill) ?? 0) + 1);
                lastXp.set(skill, cur);
            }
        }
    };

    const remaining = () => {
        refresh();
        return wantedOrder.filter((skill) => (got.get(skill) ?? 0) < (wanted.get(skill) ?? 0));
    };

    const pickPatterns = () => {
        const left = remaining();
        const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return [
            /^Yes, I'll train now\.$/,
            ...left.map((skill) => new RegExp(`^\\* ${escapeRe(skill)} \\*$`)),
            /Go to Skill Menu/,
        ];
    };

    const counts = () => {
        refresh();
        const out: Record<string, number> = {};
        for (const skill of wantedOrder) out[skill] = got.get(skill) ?? 0;
        return out;
    };

    const isSatisfied = () => {
        refresh();
        return wantedOrder.every((skill) => (got.get(skill) ?? 0) >= (wanted.get(skill) ?? 0));
    };

    return { refresh, remaining, pickPatterns, counts, isSatisfied };
}

export const KHARAZI_JUNGLE_IDS = [2887, 2889, 2890, 2892, 2893] as const;
export const KHARAZI_JUNGLE_DEPLETED_IDS = [2888, 2891, 2894] as const;
/**
 * Ticks between two clicks on one Kharazi jungle plant. The server keeps chopping after a click and rolls every 5
 * ticks; a roll that gives "You get some wood" or nothing leaves the plant standing. A click on the tick after a roll
 * sets the next roll 3 ticks later (quest_legends/scripts/jungle_tree.rs2 start_chop_jungle: %action_delay = map_clock
 * + 3 for a bush), so a click every 4 ticks makes the rolls 4 ticks apart. A click on any other tick leaves the roll
 * where it was. Hosted run 50285529406: a plant stood for 6 rolls, 973 to 1005, with the click every 14 ticks.
 */
export const KHARAZI_JUNGLE_RECLICK_TICKS = 4;

/**
 * Ticks between two clicks on a Legends mining-trial boulder (quest_legends.rs2:544-553).
 * From the previous boulder's landing tile (2 tiles away), a crossing takes 2 walk ticks + p_teleport(loc_coord) +
 * p_delay(2) (3 ticks) + p_teleport(dest) + p_delay(2) (3 ticks) = 8 ticks. Re-clicking earlier queues a second OpLoc
 * inside landing-hold that fires after the far-side landing and teleports the player back north ($move = 2).
 */
export const LEGENDS_BOULDER_RECLICK_TICKS = 10;
const KHARAZI_JUNGLE_SET: ReadonlySet<number> = new Set(KHARAZI_JUNGLE_IDS);
const KHARAZI_DEPLETED_SET: ReadonlySet<number> = new Set(KHARAZI_JUNGLE_DEPLETED_IDS);

export interface KharaziBeltLoc {
    id: number;
    x: number;
    z: number;
    reachable?: boolean;
}

export type KharaziBeltStep =
    | { kind: 'done' }
    | { kind: 'align'; x: number; z: number }
    | { kind: 'walk'; x: number; z: number }
    | { kind: 'chop'; loc: KharaziBeltLoc }
    | { kind: 'wait_respawn'; x: number; z: number };

/** Chooses the next action to cross the Kharazi jungle foliage belt without oscillation. */
export function decideKharaziBeltStep(
    locs: ReadonlyArray<KharaziBeltLoc>,
    pos: { x: number; z: number },
    cx: number,
    dir: -1 | 1,
    untilZ: number,
    canWalkTo: (tx: number, tz: number) => boolean,
): KharaziBeltStep {
    if (dir < 0 ? pos.z <= untilZ : pos.z >= untilZ) return { kind: 'done' };
    if (canWalkTo(cx, untilZ)) return { kind: 'walk', x: cx, z: untilZ };
    if (pos.x !== cx && (pos.z >= 2940 || pos.z <= 2936) && canWalkTo(cx, pos.z)) {
        return { kind: 'align', x: cx, z: pos.z };
    }
    const nz = pos.z + dir;
    const direct = locs.find((l) => KHARAZI_JUNGLE_SET.has(l.id) && l.x === pos.x && l.z === nz);
    if (direct) return { kind: 'chop', loc: direct };
    if (locs.some((l) => KHARAZI_DEPLETED_SET.has(l.id) && l.x === pos.x && l.z === nz)) {
        return { kind: 'wait_respawn', x: pos.x, z: nz };
    }
    const alt = locs
        .filter(
            (l) =>
                KHARAZI_JUNGLE_SET.has(l.id) &&
                (l.z - pos.z) * dir > 0 &&
                Math.abs(l.x - pos.x) <= 1 &&
                Math.max(Math.abs(l.x - pos.x), Math.abs(l.z - pos.z)) <= 2,
        )
        .sort(
            (a, b) =>
                Number(b.reachable !== false) - Number(a.reachable !== false) ||
                Math.abs(a.x - pos.x) - Math.abs(b.x - pos.x) ||
                Math.abs(a.z - pos.z) - Math.abs(b.z - pos.z),
        )[0];
    if (alt) return { kind: 'chop', loc: alt };
    if (canWalkTo(pos.x, nz)) return { kind: 'walk', x: pos.x, z: nz };
    return { kind: 'wait_respawn', x: pos.x, z: nz };
}

export interface ItemAmount {
    id: number;
    amount: number;
}

export interface LegendsMissingSupplies {
    coinsShort: number;
    needPapyrus: number;
    needCharcoal: number;
    needRuneAxe: boolean;
    needPickaxe: boolean;
    needLockpick: boolean;
    needHammer: boolean;
    needChisel: boolean;
    needRope: boolean;
    needVialWater: boolean;
    needGoldBars: number;
    needOrb: boolean;
    needSoul: number;
    needMind: number;
    needEarth: number;
    needWater: number;
    needCosmic: number;
    needLaw: number;
    needAir: number;
    missingGems: number[];
    foodCount: number;
}

/** Summarizes Legends' Quest prerequisites missing from an account's combined inventory + bank counts. */
export function missingLegendsSupplies(owned: Readonly<Record<number, number>>): LegendsMissingSupplies {
    const cnt = (id: number) => owned[id] ?? 0;
    const hasBowl = cnt(LEGENDS_ITEMS.bowl) > 0 || cnt(LEGENDS_ITEMS.bowlBless) > 0 || cnt(LEGENDS_ITEMS.bowlPure) > 0;
    const hasWaterOrbDone = cnt(LEGENDS_ITEMS.crystalA) > 0 || cnt(LEGENDS_ITEMS.heart) > 0 || cnt(LEGENDS_ITEMS.heartGlow) > 0 || cnt(LEGENDS_ITEMS.daggerDone) > 0 || cnt(LEGENDS_ITEMS.totem) > 0 || cnt(LEGENDS_ITEMS.gift) > 0;
    const needPickaxe = cnt(LEGENDS_ITEMS.pick) === 0 && ![1265, 1267, 1269, 1271, 1273, 1275].some((id) => cnt(id) > 0);
    const needPapyrus = cnt(LEGENDS_ITEMS.comp) > 0 ? 0 : Math.max(0, 5 - cnt(LEGENDS_ITEMS.papyrus));
    const needCharcoal = cnt(LEGENDS_ITEMS.comp) > 0 ? 0 : Math.max(0, 5 - cnt(LEGENDS_ITEMS.charcoal));
    const needGoldBars = hasBowl ? 0 : Math.max(0, 2 - cnt(LEGENDS_ITEMS.bar));
    const missingGems = LEGENDS_GEM_PAIRS.filter(([cutId]) => cnt(cutId) === 0).map(([cutId]) => cutId);
    const foodCount = mealIds().reduce((sum, id) => sum + cnt(id), 0);
    return {
        coinsShort: Math.max(0, (needPickaxe ? 35_000 : 1_500) - cnt(LEGENDS_ITEMS.coins)),
        needPapyrus,
        needCharcoal,
        needRuneAxe: cnt(LEGENDS_ITEMS.axe) === 0,
        needPickaxe,
        needLockpick: cnt(LEGENDS_ITEMS.lockpick) === 0,
        needHammer: hasBowl ? false : cnt(LEGENDS_ITEMS.hammer) === 0,
        needChisel: missingGems.length > 0 && cnt(LEGENDS_ITEMS.chisel) === 0,
        needRope: cnt(LEGENDS_ITEMS.rope) === 0,
        needVialWater: cnt(LEGENDS_ITEMS.bravery) === 0 && cnt(LEGENDS_ITEMS.vialWater) === 0 && cnt(LEGENDS_ITEMS.vial) === 0,
        needGoldBars,
        needOrb: !hasWaterOrbDone && cnt(LEGENDS_ITEMS.orb) === 0,
        needSoul: Math.max(0, 1 - cnt(LEGENDS_ITEMS.soul)),
        needMind: Math.max(0, 1 - cnt(LEGENDS_ITEMS.mind)),
        needEarth: Math.max(0, 1 - cnt(LEGENDS_ITEMS.earth)),
        // Leave 30 for Charge Water Orb after the Yanille and Lundail teleports
        // (two each) and the five carried on the mapping trip.
        needWater: Math.max(0, 39 - cnt(LEGENDS_ITEMS.water)),
        needCosmic: Math.max(0, 3 - cnt(LEGENDS_ITEMS.cosmic)),
        needLaw: guildLawTarget(cnt(LEGENDS_ITEMS.law), false),
        needAir: Math.max(0, 15 - cnt(LEGENDS_ITEMS.air)),
        missingGems,
        foodCount,
    };
}

function addIfAvail(out: ItemAmount[], counts: Readonly<Record<number, number>>, id: number, want: number) {
    const avail = counts[id] ?? 0;
    if (avail > 0 && want > 0) out.push({ id, amount: Math.min(avail, want) });
}

function addFood(out: ItemAmount[], counts: Readonly<Record<number, number>>, wantCount: number) {
    out.push(...mealsToTake(counts, Infinity, wantCount));
}

function addPrayerPot(out: ItemAmount[], counts: Readonly<Record<number, number>>, wantCount: number) {
    let rem = wantCount;
    for (const pid of LEGENDS_PRAYER_POTS) {
        if (rem <= 0) break;
        const avail = counts[pid] ?? 0;
        if (avail > 0) {
            const take = Math.min(avail, rem);
            out.push({ id: pid, amount: take });
            rem -= take;
        }
    }
}

/** The runes of one element that a charge of an orb takes, next to 3 cosmic runes. */
export const LEGENDS_ORB_RUNES = 30;
/** The spells that open the magic gate of the caves. The kit brings water runes, and the teleports need the air runes. */
const LEGENDS_ORB_SPELLS = [
    { spell: 'magic:water_orb', rune: LEGENDS_ITEMS.water, level: 56 },
    { spell: 'magic:earth_orb', rune: LEGENDS_ITEMS.earth, level: 60 },
    { spell: 'magic:fire_orb', rune: LEGENDS_ITEMS.fire, level: 63 },
    { spell: 'magic:air_orb', rune: LEGENDS_ITEMS.air, level: 66 },
] as const;

/** The first orb spell that the runes and the Magic level pay for. */
export const legendsOrbSpell = (count: (id: number) => number, magicLevel: number) =>
    LEGENDS_ORB_SPELLS.find(s => magicLevel >= s.level && count(s.rune) >= LEGENDS_ORB_RUNES);
/** What the walks to the magic gate keep: the runes of the charge. Empty when the pack cannot pay for one. */
export const legendsOrbKeep = (count: (id: number) => number, magicLevel: number): ReadonlyMap<number, number> => {
    const spell = legendsOrbSpell(count, magicLevel);
    return new Map(spell ? [[spell.rune, LEGENDS_ORB_RUNES]] : []);
};
/** The water runes that the rest of the quest takes after a visit to the Magic Guild: 30 for the gate, 2 for the way out of
 *  the lower caves, and 2 for each of 6 Ardougne teleports. */
const LEGENDS_WATER_AHEAD = LEGENDS_ORB_RUNES + 14;
/** The air runes of the kit of segment C: the Camelot teleport is the way out of the jungle when the water runes are gone. */
const LEGENDS_AIR_AHEAD = 45;
/** The water and air runes that a visit to the guild's shop buys, so that no second trip to a rune shop is needed. */
export const legendsRunesShort = (count: (id: number) => number): { water: number; air: number } => ({
    water: Math.max(0, LEGENDS_WATER_AHEAD - count(LEGENDS_ITEMS.water)),
    air: Math.max(0, LEGENDS_AIR_AHEAD - count(LEGENDS_ITEMS.air)),
});

/** Picks the solo Shilo/pre-quest bank withdrawal loadout for a Legends segment so total slots stay within 28. */
export function shiloSwapLoadout(
    seg: 'A' | 'B' | 'B_BOWL' | 'B_SOLO' | 'B_FIGHT' | 'C' | 'TREE' | 'E',
    bank: Readonly<Record<number, number>>,
    altarTrip = false,
    magicLevel = 56,
): ItemAmount[] {
    const out: ItemAmount[] = [];
    const pickId = MINING_PICKAXES_DESC.find((id) => (bank[id] ?? 0) > 0) ?? LEGENDS_ITEMS.pick;
    if (seg === 'A') {
        // When `altarTrip` is true for seg A (`deferObli`), Obli's Shilo shop supplies are bought on arrival at
        // `MILESTONE shilo` (10 tiles from Obli) instead of making a separate pre-guild Shilo round-trip: carry coin
        // float for fares + Obli (~350 gp actual, 700 gp buffer) and 4 food so all deferred Obli items fit in one open.
        addIfAvail(out, bank, LEGENDS_ITEMS.coins, altarTrip ? 700 : 250);
        addIfAvail(out, bank, LEGENDS_ITEMS.papyrus, 5);
        addIfAvail(out, bank, LEGENDS_ITEMS.charcoal, 5);
        addIfAvail(out, bank, LEGENDS_ITEMS.axe, 1);
        // A started quest owns these two already, and then the guild has nothing more to give (legendsGuildDone).
        addIfAvail(out, bank, LEGENDS_ITEMS.map, 1);
        addIfAvail(out, bank, LEGENDS_ITEMS.comp, 1);
        addIfAvail(out, bank, LEGENDS_ITEMS.gift, 1);
        addIfAvail(out, bank, LEGENDS_ITEMS.bull, 1);
        addIfAvail(out, bank, LEGENDS_ITEMS.machete, 1);
        addIfAvail(out, bank, LEGENDS_ITEMS.law, 5);
        addIfAvail(out, bank, LEGENDS_ITEMS.air, 20);
        addIfAvail(out, bank, LEGENDS_ITEMS.water, 5);
        addFood(out, bank, altarTrip ? 4 : 8);
        return out;
    }
    if (seg === 'B_BOWL') {
        addIfAvail(out, bank, LEGENDS_ITEMS.hammer, 1);
        addIfAvail(out, bank, LEGENDS_ITEMS.bar, 5);
        return out;
    }
    if (seg === 'B' || seg === 'B_SOLO') {
        if (seg === 'B') {
            const bowlId = (bank[LEGENDS_ITEMS.bowlPure] ?? 0) > 0
                ? LEGENDS_ITEMS.bowlPure
                : (bank[LEGENDS_ITEMS.bowlBless] ?? 0) > 0
                    ? LEGENDS_ITEMS.bowlBless
                    : LEGENDS_ITEMS.bowl;
            addIfAvail(out, bank, bowlId, 1);
        } else {
            addIfAvail(out, bank, LEGENDS_ITEMS.hammer, 1);
            addIfAvail(out, bank, LEGENDS_ITEMS.bar, 4);
        }
        addIfAvail(out, bank, LEGENDS_ITEMS.comp, 1);
        addIfAvail(out, bank, LEGENDS_ITEMS.bull, 1);
        addIfAvail(out, bank, LEGENDS_ITEMS.axe, 1);
        addIfAvail(out, bank, LEGENDS_ITEMS.machete, 1);
        addIfAvail(out, bank, LEGENDS_ITEMS.lockpick, 1);
        addIfAvail(out, bank, pickId, 1);
        addIfAvail(out, bank, LEGENDS_ITEMS.orb, 1);
        addIfAvail(out, bank, LEGENDS_ITEMS.soul, 1);
        addIfAvail(out, bank, LEGENDS_ITEMS.mind, 1);
        addIfAvail(out, bank, LEGENDS_ITEMS.earth, 1);
        addIfAvail(out, bank, LEGENDS_ITEMS.law, 10);
        addIfAvail(out, bank, LEGENDS_ITEMS.air, 25);
        addIfAvail(out, bank, LEGENDS_ITEMS.coins, 250);
        for (const [cutId] of LEGENDS_GEM_PAIRS) addIfAvail(out, bank, cutId, 1);
        addPrayerPot(out, bank, seg === 'B_SOLO' ? 1 : 2);
        const used = out.reduce((sum, it) => sum + (it.id === LEGENDS_ITEMS.coins || it.id === LEGENDS_ITEMS.law || it.id === LEGENDS_ITEMS.air ? 1 : it.amount), 0);
        addFood(out, bank, Math.min(6, Math.max(0, 27 - used)));
        return out;
    }
    if (seg === 'C') {
        const bowlId = bestBowl(bank);
        addIfAvail(out, bank, LEGENDS_ITEMS.comp, 1);
        addIfAvail(out, bank, LEGENDS_ITEMS.bull, 1);
        addIfAvail(out, bank, LEGENDS_ITEMS.axe, 1);
        addIfAvail(out, bank, LEGENDS_ITEMS.machete, 1);
        const bowl = bowlId !== undefined;
        out.push(...(bowl ? [{ id: bowlId, amount: 1 }] : bowlGold(bank)));
        addIfAvail(out, bank, LEGENDS_ITEMS.seedsGerm, 3);
        addIfAvail(out, bank, LEGENDS_ITEMS.lockpick, 1);
        addIfAvail(out, bank, pickId, 1);
        addIfAvail(out, bank, LEGENDS_ITEMS.vialWater, 1);
        addIfAvail(out, bank, LEGENDS_ITEMS.rope, 1);
        addIfAvail(out, bank, LEGENDS_ITEMS.orb, 1);
        addIfAvail(out, bank, LEGENDS_ITEMS.water, 40);
        // On a second way in, the first orb has taken the water runes.
        const orbRune = legendsOrbSpell(id => bank[id] ?? 0, magicLevel)?.rune;
        if (orbRune === LEGENDS_ITEMS.earth || orbRune === LEGENDS_ITEMS.fire) addIfAvail(out, bank, orbRune, LEGENDS_ORB_RUNES);
        addIfAvail(out, bank, LEGENDS_ITEMS.cosmic, 6);
        addIfAvail(out, bank, LEGENDS_ITEMS.law, 15);
        addIfAvail(out, bank, LEGENDS_ITEMS.air, LEGENDS_AIR_AHEAD);
        addIfAvail(out, bank, LEGENDS_ITEMS.coins, 250);
        // What the caves gave before a teleport out of them. A hero gives no second crystal while the first one is in the
        // bank (obj_gettotal).
        const pieces = [LEGENDS_ITEMS.crystalA, LEGENDS_ITEMS.crystalB, LEGENDS_ITEMS.crystalC, LEGENDS_ITEMS.heart, LEGENDS_ITEMS.heartGlow,
            LEGENDS_ITEMS.dagger, LEGENDS_ITEMS.daggerDone, LEGENDS_ITEMS.holyforce].filter(id => (bank[id] ?? 0) > 0);
        for (const id of pieces) addIfAvail(out, bank, id, 1);
        // Leave the last potion at Shilo for the final summon.
        if (LEGENDS_PRAYER_POTS.reduce((n, id) => n + (bank[id] ?? 0), 0) > 1) addPrayerPot(out, bank, 1);
        addFood(out, bank, Math.max(1, 8 - pieces.length - (bowl ? 0 : 5)));
        return out;
    }
    // Seg B fight (LEG_B2=1): carry the altar fare only if the bank cannot cover the fire summon.
    if (seg === 'B_FIGHT') {
        addIfAvail(out, bank, LEGENDS_ITEMS.book, 1);
        const bowl = bestBowl(bank);
        out.push(...(bowl ? [{ id: bowl, amount: 1 }] : bowlGold(bank)));
        addIfAvail(out, bank, LEGENDS_ITEMS.comp, 1);
        addIfAvail(out, bank, LEGENDS_ITEMS.bull, 1);
        addIfAvail(out, bank, LEGENDS_ITEMS.machete, 1);
        addIfAvail(out, bank, LEGENDS_ITEMS.axe, 1);
        addPrayerPot(out, bank, 4);
        if (altarTrip) {
            addIfAvail(out, bank, LEGENDS_ITEMS.law, (bank[LEGENDS_ITEMS.water] ?? 0) >= 2 && (bank[LEGENDS_ITEMS.law] ?? 0) >= 3 ? 2 : 1);
            addIfAvail(out, bank, LEGENDS_ITEMS.air, 5);
            if ((bank[LEGENDS_ITEMS.water] ?? 0) >= 2) addIfAvail(out, bank, LEGENDS_ITEMS.water, 2);
            addIfAvail(out, bank, LEGENDS_ITEMS.coins, 250);
        }
        addFood(out, bank, 27 - out.reduce((sum, it) => sum + (it.id === LEGENDS_ITEMS.coins || it.id === LEGENDS_ITEMS.air || it.id === LEGENDS_ITEMS.law || it.id === LEGENDS_ITEMS.water ? 1 : it.amount), 0));
        return out;
    }
    // The Yommi tree after a death (soloSwapTree): the kit of the last fight, with the seeds and the bowl in place of the totem.
    if (seg === 'TREE') {
        const bowl = bestBowl(bank);
        out.push(...(bowl ? [{ id: bowl, amount: 1 }] : bowlGold(bank)));
        addIfAvail(out, bank, LEGENDS_ITEMS.seedsGerm, 3);
        addIfAvail(out, bank, LEGENDS_ITEMS.seeds, 3);
    }
    // Seg E (Final Nezikchened + Camelot turn-in)
    addIfAvail(out, bank, LEGENDS_ITEMS.comp, 1);
    addIfAvail(out, bank, LEGENDS_ITEMS.totem, 1);
    addIfAvail(out, bank, LEGENDS_ITEMS.bull, 1);
    addIfAvail(out, bank, LEGENDS_ITEMS.axe, 1);
    addIfAvail(out, bank, LEGENDS_ITEMS.machete, 1);
    addIfAvail(out, bank, LEGENDS_ITEMS.law, 10);
    addIfAvail(out, bank, LEGENDS_ITEMS.air, 30);
    if (altarTrip && (bank[LEGENDS_ITEMS.water] ?? 0) >= 2) {
        addIfAvail(out, bank, LEGENDS_ITEMS.water, 2);
    }
    addIfAvail(out, bank, LEGENDS_ITEMS.coins, 200);
    addPrayerPot(out, bank, 1);
    // Spend an existing dose on the final summon. Count rune stacks as
    // one slot and leave room for the gift even before eating.
    const boost = LEGENDS_SUPER_STRENGTH.find(id => (bank[id] ?? 0) > 0);
    if (boost) addIfAvail(out, bank, boost, 1);
    // The reed and the totem take the last two slots of the tree's kit.
    if (seg === 'TREE') addFood(out, bank, 25 - out.length - out.reduce((n, it) => n + (LEGENDS_RUNE_STACKS.has(it.id) ? 0 : it.amount - 1), 0));
    else addFood(out, bank, 27 - out.length);
    return out;
}
const LEGENDS_RUNE_STACKS: ReadonlySet<number> = new Set([LEGENDS_ITEMS.law, LEGENDS_ITEMS.air, LEGENDS_ITEMS.water, LEGENDS_ITEMS.coins]);
/** The bowl that needs the least work. A stop between the anvil and the blessing leaves an unblessed one in the bank. */
const bestBowl = (bank: Readonly<Record<number, number>>): number | undefined =>
    [LEGENDS_ITEMS.bowlPure, LEGENDS_ITEMS.bowlBless, LEGENDS_ITEMS.bowl].find(id => (bank[id] ?? 0) > 0);
/** A death can take the bowl: the account makes another one on the way. */
const bowlGold = (bank: Readonly<Record<number, number>>): ItemAmount[] =>
    shiloSwapLoadout('B_BOWL', { ...bank, [LEGENDS_ITEMS.bar]: Math.min(4, bank[LEGENDS_ITEMS.bar] ?? 0) });

export const LEGENDS_BLESS_MAX_PRAYER = 57;

/** The ticks that the quest keeps between its steps. A session counts its ticks from its login, so a relog needs a new clock. */
export const legendsClock = () => ({ lastHit: -100, lastSwing: -100, gujuoAt: -1, ignoredUntil: new Map<number, number>() });

// gujuo_bless_bowl closes the interface for six p_delay(2) calls.
// A fresh ritual can follow a failed roll in the same conversation.
export function watchGujuoMeditation(texts: readonly string[]) {
    let next = texts.length, until = -1;
    return (tick: number) => {
        while (next < texts.length) {
            if (/Gujuo places the bowl on the floor in front of you/i.test(texts[next++]!)) until = tick + 18;
        }
        return tick < until;
    };
}

// What a segment fetches from the bank and cannot do without; a list is a choice. The rune wall and the winch keep what they
// took, so the kits name no placed rune and no rope.
const LEGENDS_KIT_NEEDS: Readonly<Record<'A' | 'B' | 'C', ReadonlyArray<number | readonly number[]>>> = {
    A: [LEGENDS_ITEMS.axe, [LEGENDS_ITEMS.map, LEGENDS_ITEMS.comp]],
    B: [LEGENDS_ITEMS.comp, LEGENDS_ITEMS.machete, LEGENDS_ITEMS.lockpick, MINING_PICKAXES_DESC, LEGENDS_ITEMS.law,
        [LEGENDS_ITEMS.bowl, LEGENDS_ITEMS.bowlBless, LEGENDS_ITEMS.bowlPure, LEGENDS_ITEMS.bar], ...LEGENDS_GEM_PAIRS.map(([cutId]) => cutId)],
    C: [LEGENDS_ITEMS.comp, LEGENDS_ITEMS.machete, LEGENDS_ITEMS.lockpick, MINING_PICKAXES_DESC, [LEGENDS_ITEMS.bowlBless, LEGENDS_ITEMS.bowlPure],
        LEGENDS_ITEMS.seedsGerm, LEGENDS_ITEMS.orb, LEGENDS_ITEMS.water, LEGENDS_ITEMS.cosmic],
};
/** The pack holds the segment's kit: a run that stopped after the bank trip goes on without a second one. */
export const legendsKitHeld = (seg: 'A' | 'B' | 'C', has: (id: number) => boolean): boolean =>
    LEGENDS_KIT_NEEDS[seg].every(need => typeof need === 'number' ? has(need) : need.some(id => has(id)));

/**
 * What a death took of the trials' supplies: the lockpick of the lock gate, the bars of a new golden bowl, the rune axe, the orb
 * of the magic gate and the runes of its charge, and the runes that the rune wall takes in segment B. Null with none of them
 * lost. The Yommi tree asks for the axe and the bowl alone (yommitree_adult takes no lower axe).
 * The kit of segment B has no orb, so a lost orb alone waits for segment C, and so does the charge: the trips of segment B
 * can still spend its water runes.
 * `wallRunes`: the rune wall still needs its runes, so a missing one alone is a loss. Without it the wall can hold them already.
 */
export function legendsTrialGoodsLost(seg: 'B' | 'C' | 'TREE', count: (id: number) => number, magicLevel = 56, wallRunes = false): { lockpick: boolean; bars: number; axe: boolean; orb: boolean; charge: boolean; soul: number; mind: number; earth: number } | null {
    const bowl = [LEGENDS_ITEMS.bowl, LEGENDS_ITEMS.bowlBless, LEGENDS_ITEMS.bowlPure].some(id => count(id) > 0);
    const lost = {
        lockpick: seg !== 'TREE' && count(LEGENDS_ITEMS.lockpick) === 0,
        bars: bowl ? 0 : Math.max(0, 2 - count(LEGENDS_ITEMS.bar)),
        axe: count(LEGENDS_ITEMS.axe) === 0,
        orb: seg !== 'TREE' && count(LEGENDS_ITEMS.orb) === 0,
        charge: seg === 'C' && !legendsOrbSpell(count, magicLevel),
        soul: seg === 'B' && count(LEGENDS_ITEMS.soul) === 0 ? 1 : 0,
        mind: seg === 'B' && count(LEGENDS_ITEMS.mind) === 0 ? 1 : 0,
        earth: seg === 'B' && count(LEGENDS_ITEMS.earth) === 0 ? 1 : 0,
    };
    return (wallRunes && lost.soul + lost.mind + lost.earth > 0) || lost.lockpick || lost.bars > 0 || lost.axe || (seg === 'C' && (lost.orb || lost.charge)) ? lost : null;
}

/** The guild's part of the quest is done: Radimus gave the notes (the finished map replaces them), and the cupboard the machete. */
export function legendsGuildDone(has: (id: number) => boolean): boolean {
    return (has(LEGENDS_ITEMS.map) || has(LEGENDS_ITEMS.comp)) && has(LEGENDS_ITEMS.machete);
}

/** Captain Barnaby's quay in Ardougne. */
export const LEGENDS_BARNABY = { x: 2681, z: 3275 } as const;

/**
 * The guard to ask for the way in: the nearest one that the player can reach. A guard walks through the open gate and can
 * stand inside the fence for minutes, one tile from the player (live: at 2726,3350 for 120 ticks, with the other outside).
 */
export function legendsGuardToAsk<T extends { distance: number; reachable?: boolean }>(guards: readonly T[]): T | undefined {
    return guards.filter(n => n.reachable !== false).sort((a, b) => a.distance - b.distance)[0];
}

// A wandering guard can take the player north of the gate while still outside its eastern wall.
export function legendsGateLanding(x: number, z: number): boolean {
    return (x === 2728 || x === 2729) && z === 3350;
}

// bullroarer.rs2 rolls retaliation separately for every animal within 10 tiles.
// Stay on the open north edge of kharazi_jungle beside the chopped passage.
export function quietBullroarerSpot(animals: readonly { x: number; z: number; tileX?: number; tileZ?: number; hp?: number | null }[]) {
    let best = 2815, least = Infinity;
    for (let x = best; x >= 2810; x--) {
        const risk = animals.filter(n => n.hp !== 0 && Math.max(Math.abs((n.tileX ?? n.x) - x), Math.abs((n.tileZ ?? n.z) - 2935)) <= 10).length;
        if (risk < least) { least = risk; best = x; }
        if (!risk) break;
    }
    return { x: best, z: 2935 };
}

/**
 * The doses that the blessing leaves in the pack: one for after the drain of each of the two summons. A failed blessing takes
 * 5 points and about 23 ticks, and works 1 time in 3 at 45 points (gujuo.rs2 stat_random(prayer, 80, 250)).
 */
export const LEGENDS_BLESS_KEEP_DOSES = 2;
export const legendsDoses = (count: (id: number) => number): number =>
    LEGENDS_PRAYER_POTS.reduce((sum, id, index) => sum + (4 - index) * count(id), 0);

export function shouldBurnLegendsBlessPrayer(points: number): boolean {
    return points > LEGENDS_BLESS_MAX_PRAYER;
}

export const LEGENDS_FIRE_SUMMON_RE = /Your faith will help you little here|sense of hopelessness fills your body/i;
export const LEGENDS_WATER_SUMMON_RE = /Now I am revealed to you|Nezikchened: Perish, Vacu!|rock is motionless and impossible to budge/i;

// The caller supplies only the current fight's NPCs, nearest first. Single combat refuses a
// different instance while the aggressor keeps hitting us (player_combat.rs2 player_in_combat_check).
// Skip dead, unreachable, temporarily refused, and rival-targeted instances so another player's
// Nezikchened or hero cannot hijack the fight (nezikchened.rs2:58-62).
export function legendsFightTarget<T extends { index: number; targetIndex: number; hp?: number | null; reachable?: boolean }>(
    nearby: readonly T[],
    locked: number,
    selfSlot: number | undefined,
    tick: number,
    refusedUntil?: ReadonlyMap<number, number>,
): T | undefined {
    const me = selfSlot !== undefined && Number.isSafeInteger(selfSlot) && selfSlot >= 0 ? 32768 + selfSlot : undefined;
    const eligible = nearby.filter(n => n.hp !== 0 && n.reachable !== false && (refusedUntil?.get(n.index) ?? -Infinity) <= tick);
    const attacker: T | null = findAttackerNpc({ nearbyNpcs: eligible, tick }, me);
    if (attacker) return attacker;
    const free = me === undefined
        ? eligible
        : eligible.filter(n => typeof n.targetIndex !== 'number' || n.targetIndex < 32768 || n.targetIndex === me);
    return free.find(n => n.index === locked) ?? free[0];
}

// One phase of a Legends fight: one NPC instance from its first sighting to its last. The final fight at the evil pole
// (nezikchened.rs2 summon_nezi_part3) spawns Nezikchened, who chants and leaves, then a hero, once per hero alive, and
// Nezikchened last. Ticks are counted from the start of the fight.
// late: the ticks of the phase that the weapon was ready with no swing: the wait from the sighting to the first hit
// over one weapon cycle, plus each gap between two hits over one weapon cycle.
export interface LegendsFightPhase {
    npc: string; index: number; seen: number; firstHit: number | null; gone: number;
    hits: number; dmg: number; late: number;
}
export interface LegendsFightNpc { index: number; id: number; hp: number | null }
export interface LegendsFightHit { tick: number; type: string; damage: number; sourceType: string; targetType: string; targetIndex: number }

// Collects the phases of one fight from the state of each tick: the NPCs of the fight in view and the combat events.
// observe() returns the lines of the phases that ended; end() returns the rest and the summary line.
export function legendsFightLog(label: string, names: Readonly<Record<number, string>>, start: number, weaponTicks: number) {
    const open = new Map<number, LegendsFightPhase & { last: number }>();
    const done: LegendsFightPhase[] = [];
    let lastEvent = -1, noTarget = 0, lastTick = start;
    const line = (p: LegendsFightPhase) => `LEGENDS_FIGHT_PHASE ${JSON.stringify({ fight: label, ...p })}`;
    const close = (p: LegendsFightPhase & { last: number }, at: number): string => {
        if (p.firstHit === null) p.late += Math.max(0, at - p.seen - weaponTicks);
        else p.late += Math.max(0, at - p.last - weaponTicks);
        const { last: _last, ...out } = p;
        out.gone = at;
        done.push(out);
        open.delete(p.index);
        return line(out);
    };
    const observe = (tick: number, npcs: readonly LegendsFightNpc[], events: readonly LegendsFightHit[]): string[] => {
        const t = tick - start, out: string[] = [];
        lastTick = tick;
        const alive = npcs.filter(n => n.hp !== 0);
        if (!alive.length) noTarget++;
        for (const n of alive) {
            if (!open.has(n.index)) open.set(n.index, { npc: names[n.id] ?? String(n.id), index: n.index, seen: t, firstHit: null, gone: t, hits: 0, dmg: 0, late: 0, last: t });
        }
        let newest = lastEvent;
        for (const e of events) {
            if (e.tick <= lastEvent) continue;
            newest = Math.max(newest, e.tick);
            if (e.type !== 'damage_dealt' || e.sourceType !== 'player' || e.targetType !== 'npc') continue;
            const p = open.get(e.targetIndex);
            if (!p) continue;
            const at = e.tick - start;
            if (p.firstHit === null) { p.firstHit = at; p.late += Math.max(0, at - p.seen - weaponTicks); }
            else p.late += Math.max(0, at - p.last - weaponTicks);
            p.last = at; p.hits++; p.dmg += e.damage;
        }
        lastEvent = newest;
        for (const p of [...open.values()]) if (!alive.some(n => n.index === p.index)) out.push(close(p, t));
        return out;
    };
    const end = (): string[] => {
        const t = lastTick - start;
        const out = [...open.values()].map(p => close(p, t));
        const sum = (k: 'hits' | 'dmg' | 'late') => done.reduce((n, p) => n + p[k], 0);
        out.push(`LEGENDS_FIGHT_END ${JSON.stringify({ fight: label, ticks: t, phases: done.length, noTarget, hits: sum('hits'), dmg: sum('dmg'), late: sum('late'), weaponTicks })}`);
        return out;
    };
    // True once a hit of the player landed on the instance: the fight has taken the target.
    const struck = (index: number): boolean => (open.get(index)?.firstHit ?? null) !== null || done.some(p => p.index === index && p.firstHit !== null);
    return { observe, end, struck, phases: () => done as readonly LegendsFightPhase[] };
}

// The Legends trial cave under the Kharazi jungle (enter at the cave rocks 2782,2935, leave at the cave exit 2773,9342).
// Its parts join only through quest locs that the route data has no edge for: the bookcase and crevice, the lock gate,
// 3 boulders, the strength gate, the jagged wall and the rune wall. A run that stopped inside one part cannot walk out
// (live HaggisIron plan-61: "no route" from 2788,9296 to Yanille bank in 231 ms, three times).
export type LegendsCaveStep = 'none' | 'winch' | 'gemWall' | 'jagged' | 'trials' | 'crevice' | 'octagram' | 'exit' | 'unknown';
export const LEGENDS_CAVE_TILES = {
    exit: { x: 2773, z: 9341 },
    runeSide: { x: 2789, z: 9296 },
    strGate: { x: 2809, z: 9313 },
    creviceIn: { x: 2800, z: 9340 },
} as const;
export function inLegendsTrialCave(p: { x: number; z: number; level?: number }): boolean {
    return (p.level ?? 0) === 0 && p.x >= 2740 && p.x <= 2830 && p.z >= 9280 && p.z <= 9350;
}
// The gem room behind the rune wall: the wall's door lands the player at 2774,9301 (quest_legends.rs2 enter_marked_wall).
// Its north end is the magic gate at 2762,9313, and the winch room lies behind the gate.
export const inLegendsGemRoom = (p: { x: number; z: number }) => p.x <= 2775 && p.z <= 9315;
/** Ungadulu's ring of flames (configs/legends_zones.dbrow legends_fire_wall_correct). */
export const inLegendsOctagram = (p: { x: number; z: number }) => (p.x >= 2789 && p.x <= 2796 && p.z >= 9325 && p.z <= 9332)
    || (p.x >= 2788 && p.x <= 2797 && p.z >= 9328 && p.z <= 9329) || (p.x >= 2792 && p.x <= 2793 && p.z >= 9324 && p.z <= 9333);
/** The Kharazi jungle with the rows of its tree belt (z 2937 to 2939). */
export const inLegendsJungle = (p: { x: number; z: number; level?: number }) =>
    (p.level ?? 0) === 0 && p.x >= 2752 && p.x <= 2960 && p.z >= 2880 && p.z < 2940;
/**
 * Whether the account stands between the plants of the belt (columns 2816 to 2822). West of them the ground behind the
 * belt is open and ends at a wall: a talk with Gujuo can end there, at 2813,2937.
 */
export const inKharaziBelt = (p: { x: number; z: number; level?: number }) => inLegendsJungle(p) && p.z > 2936 && p.x >= 2816;
/** The Viyeldi caves under the winch, from the ledge at the rope to the pools south of the barrier. */
export const inLegendsLowerCaves = (p: { x: number; z: number; level?: number }) =>
    (p.level ?? 0) === 0 && p.x >= 2368 && p.x <= 2431 && p.z >= 4672 && p.z <= 4740;
// The next step out of the trial cave, from the part the player stands in. `canWalk` answers whether a tile can be walked
// to from here with no quest loc. The steps are the script's own return path: wall out, jagged back, the trials back
// (strength gate, boulders, lock gate, crevice), then the cave exit.
export function legendsCaveEscapeStep(p: { x: number; z: number; level?: number }, canWalk: (x: number, z: number) => boolean): LegendsCaveStep {
    if (!inLegendsTrialCave(p)) return 'none';
    if (inLegendsGemRoom(p)) return 'gemWall';
    if (inLegendsOctagram(p)) return 'octagram';
    const t = LEGENDS_CAVE_TILES;
    // A path to the player's own tile is empty, and an empty path reads as no path.
    const reach = (to: { x: number; z: number }) => (p.x === to.x && p.z === to.z) || canWalk(to.x, to.z);
    if (reach(t.exit)) return 'exit';
    if (reach(t.runeSide)) return 'jagged';
    if (p.x <= 2770 && p.z >= 9316 && p.z <= 9334) return 'winch';
    // Between the boulders the player stands on no tile that reaches another part.
    if (reach(t.strGate) || (p.x >= 2805 && p.x <= 2813 && p.z >= 9314 && p.z <= 9331)) return 'trials';
    if (reach(t.creviceIn)) return p.z < 9332 ? 'trials' : 'crevice';
    return 'unknown';
}
/**
 * How many trials of the cave lie behind the player on the way in: 0 in the entry room, 1 behind the bookcase, 2 behind
 * the lock gate, 3 behind the strength gate, 4 behind the jagged wall, 5 behind the rune wall, 6 behind the magic gate.
 * A resumed run starts at the next one.
 */
export function legendsCaveDepth(p: { z: number }, step: LegendsCaveStep): number {
    switch (step) {
        case 'crevice': return 1;
        case 'trials': return p.z > 9313 ? 2 : 3;
        case 'jagged': return 4;
        case 'gemWall': return 5;
        case 'winch': return 6;
        default: return 0;
    }
}

// The %legendsquest stage that the journal shows (quests/quest_legends/scripts/legends_journal.rs2). The journal adds a
// line for each step, so the newest line names the stage. A range that shares its lines reads as its lowest stage:
// 35-40 reads 35. The script reads the journal when LEG_FROM is unset (benches extra:legends-journal-resume-b2,
// extra:legends-journal-resume-d2 and extra:legends-journal-resume-e).
const LEGENDS_JOURNAL_STAGES: ReadonlyArray<readonly [number, RegExp]> = [
    [65, /I still have one training session/i],
    [60, /I still have two training session/i],
    [55, /I still have three training session/i],
    [50, /I've handed the totem pole and map over to Radimus/i],
    [45, /Gujuo gave me a fine gilded totem pole|Perhaps Gujuo can call his people together now/i],
    [35, /I fought Nezikchened and finally defeated him|eventually defeated Nezikchened/i],
    [32, /the demon Nezikchened appeared again/i],
    [30, /I've got a Yommi tree totem pole, I need to place this somewhere/i],
    [25, /I can now try to grow a Yommi tree/i],
    [22, /I need to collect some sacred water in order to grow a Yommi tree/i],
    [21, /returned it to the spirit, but it turned into the demon/i],
    [19, /A strange spirit seems to be guarding the sacred water/i],
    [20, /I need to find a way to get some sacred water/i],
    [18, /which gave me access to a strange cave/i],
    [17, /I fixed chunks of crystal into dragon heart shape/i],
    [16, /I'm able to access the Viyeldi Caves/i],
    [15, /sacred water source is in the Viyeldi caves|Viyeldi caves might be the source/i],
    [14, /I need to get some more sacred water in order for the Yommi tree to grow/i],
    [13, /I have some germinated Yommi tree seeds/i],
    [12, /I then slew the demon/i],
    [11, /I need to release Ungadulu so that I can get some Yommi tree seeds/i],
    [10, /I have some sacred water\. Ungadulu mentioned/i],
    [8, /Gujuo said I need a blessed vessel|Gujuo mentioned a blessed vessel/i],
    [7, /is acting weird and talking a lot of nonsense/i],
    [6, /I need to get some Yommi tree seeds from Ungadulu/i],
    [5, /who is being held in some caves in North West Kharazi/i],
    [4, /Perhaps I can make friends with him/i],
    [3, /return I got a bullroarer which may attract a native/i],
    [2, /I have mapped the Kharazi Jungle/i],
    [1, /To get in to the Kharazi Jungle I'll need/i],
    [0, /I can start this quest by speaking to Radimus Erkle/i],
];
export function legendsJournalStage(body: string): number | undefined {
    const text = journalText(body);
    return LEGENDS_JOURNAL_STAGES.find(([, re]) => re.test(text))?.[0];
}

// The segment that plays a journal stage, and the switch of its later start. Every stage has a segment, because a run can
// stop at each of them: segment A asks Radimus for the notes that a later stage has already traded in. The segments of
// quest-legends.ts leave out the steps of the earlier stages themselves.
export type LegendsJournalEntry = { from: 'A' | 'B' | 'C' | 'D' | 'E'; env?: 'LEG_B_BOWL' | 'LEG_B2' | 'LEG_C2' | 'LEG_D2' | 'LEG_D_WATER' };
const LEGENDS_JOURNAL_ENTRIES: ReadonlyArray<readonly [number, LegendsJournalEntry]> = [
    [45, { from: 'E' }], [30, { from: 'D', env: 'LEG_D2' }], [21, { from: 'D', env: 'LEG_D_WATER' }], [20, { from: 'D' }], [14, { from: 'C', env: 'LEG_C2' }],
    [12, { from: 'C' }], [11, { from: 'B', env: 'LEG_B2' }], [10, { from: 'B' }], [8, { from: 'B', env: 'LEG_B_BOWL' }], [5, { from: 'B' }], [0, { from: 'A' }],
];
export const legendsJournalEntry = (stage: number): LegendsJournalEntry => LEGENDS_JOURNAL_ENTRIES.find(([first]) => stage >= first)![1];

/** Viyeldi fell to the dagger (journal of stage 20). He comes to his hat no more, and a second dagger never glows. */
export const legendsViyeldiDead = (body: string): boolean => /I've killed Viyeldi with a dagger/i.test(journalText(body));
/**
 * The next step of stage 20, from what the account holds. `spirit`: the spirit under the boulder gives a dagger to an account
 * without one. `viyeldi`: the dagger goes into Viyeldi. `shaman`: with Viyeldi dead, Ungadulu trades the dark dagger for the
 * Holy Force spell. `boulder`: the glowing dagger or the spell brings the demon out.
 */
export function legendsDaggerStep(viyeldiDead: boolean, has: (id: number) => boolean): 'spirit' | 'viyeldi' | 'shaman' | 'boulder' {
    if (has(LEGENDS_ITEMS.daggerDone) || has(LEGENDS_ITEMS.holyforce)) return 'boulder';
    if (!has(LEGENDS_ITEMS.dagger)) return 'spirit';
    return viyeldiDead ? 'shaman' : 'viyeldi';
}
/** The crystals that the furnace of the caves holds, from the journal of stage 16. The journal has one line for two or more. */
export function legendsFurnaceCrystals(body: string): 0 | 1 | 2 {
    const text = journalText(body);
    return /I've place some crystal chunks/i.test(text) ? 2 : /I've placed a crystal chunk/i.test(text) ? 1 : 0;
}
/** The heroes (0 to 2) that still owe a crystal. A hero gives none while the account holds it or the furnace has it, and the furnace takes them in order. */
export const legendsHeroesToFight = (held: readonly boolean[], inFurnace: number): number[] => held.flatMap((has, k) => has || k < inFurnace ? [] : [k]);

// boulder_legends is a size=2 NPC with blockwalk=all occupying [bx..bx+1, bz..bz+1] (quest_legends.npc:444-455).
// LiteClient local pathfinding ignores NPC collision, so walking directly from (2387,4691) to pushStand (2388,4689)
// steps south into (2387,4690) and stalls on the server. Route around the 2x2 footprint with orthogonal legs.
export function legendsBoulderApproachWaypoints(
    from: { x: number; z: number },
    boulderAt: { x: number; z: number },
): { x: number; z: number }[] {
    const pushStand = { x: boulderAt.x + 2, z: boulderAt.z };
    if (from.x === pushStand.x && from.z === pushStand.z) return [];
    if (from.x >= pushStand.x) return [pushStand];
    const out: { x: number; z: number }[] = [];
    let curZ = from.z;
    if (curZ >= boulderAt.z && curZ <= boulderAt.z + 1) {
        curZ = curZ === boulderAt.z ? boulderAt.z - 1 : boulderAt.z + 2;
        out.push({ x: from.x, z: curZ });
    }
    out.push({ x: pushStand.x, z: curZ });
    if (curZ !== pushStand.z) out.push(pushStand);
    return out;
}

// Legends' Quest rock-ledge cavern pockets (quest_legends.rs2:1634-1740).
// rocky_ledge (2959 at 2377,4717) runs p_delay(1) on (2377,4717) and on fail stumbles to (2377,4718) with p_delay(5)
// before climbing onto (2376,4717). Both transitional tiles belong to 'HANG' (like rocky_ledge1's 2378,4727) so
// traverse() waits until delayed clears on (2376,4717) instead of firing refused MoveClick|delayed packets.
export function legendsRockPocket(px: number, pz: number): string {
    if (px < 2368 || px > 2431 || pz < 4702 || pz > 4740) return 'C';
    if ((px >= 2377 && px <= 2380 && pz >= 4711 && pz <= 4716) || (px >= 2378 && px <= 2380 && pz === 4717)) return 'A';
    if (px === 2377 && (pz === 4717 || pz === 4718)) return 'HANG';
    if (px >= 2375 && px <= 2377 && pz >= 4717 && pz <= 4727) return 'K';
    if ((px === 2378 && pz >= 4728 && pz <= 4730) || (px >= 2379 && px <= 2382 && pz >= 4729 && pz <= 4730)) return 'E';
    if ((px >= 2382 && px <= 2384 && pz === 4728) || (px >= 2384 && px <= 2387 && pz >= 4726 && pz <= 4727)) return 'F';
    if (px >= 2388 && px <= 2391 && pz >= 4725 && pz <= 4730) return 'H';
    if (px >= 2390 && px <= 2391 && pz >= 4719 && pz <= 4723) return 'I';
    if (px === 2378 && pz === 4727) return 'HANG';
    return 'C';
}

// Legends' Quest lock gate (2913 at 2809,9332) and dungeon dialogues pause with if_close + p_delay(2) (3t) before
// opening the follow-up mesbox; hold drive()'s start() re-click for 4 ticks after a dialog closes so OpLoc isn't refused.
export const LEGENDS_DRIVE_POST_DIALOG_TICKS = 4;

// East Ardougne Gem Merchant (ardougnegemstall, shop_sell_multiplier=1500) stocks cut Sapphire (2), Emerald (1), and
// Ruby (1). Buying any cut gem missing both cut and uncut skips the 5/128 Shilo gem-rock Ruby roll (s8 took 2,630t).
export const LEGENDS_ARDY_GEM_SHOP_ITEMS: ReadonlyArray<{
    cutId: number;
    uncutId: number;
    pattern: RegExp;
    cost: number;
}> = [
    { cutId: 1603, uncutId: 1619, pattern: /^ruby$/i, cost: 1500 },
    { cutId: 1605, uncutId: 1621, pattern: /^emerald$/i, cost: 750 },
    { cutId: 1607, uncutId: 1623, pattern: /^sapphire$/i, cost: 375 },
];

export const LEGENDS_ARDY_GEM_COIN_RESERVE = 800;

/**
 * Plans an optional stop at East Ardougne Gem Merchant for cut Ruby/Emerald/Sapphire when neither the cut nor uncut
 * gem is owned in `bank`, the shelf is not marked drained, and coins remain above the reserve (including fare buffer).
 * With coins for a part of them it buys the ruby first: another player at the Shilo rocks left live FastHaggis one gem in
 * 100 ticks, and one gem in 26 is a ruby.
 */
export function legendsArdougneGemShopPlan(
    bank: Readonly<Record<number, number>>,
    isDrained: (cutId: number) => boolean = () => false,
): { specs: Array<{ id: number; pattern: RegExp; wantTotal: number }>; totalCost: number } {
    const specs: Array<{ id: number; pattern: RegExp; wantTotal: number }> = [];
    let totalCost = 0;
    for (const entry of LEGENDS_ARDY_GEM_SHOP_ITEMS) {
        if ((bank[entry.cutId] ?? 0) > 0 || (bank[entry.uncutId] ?? 0) > 0) continue;
        if (isDrained(entry.cutId)) continue;
        if ((bank[LEGENDS_ITEMS.coins] ?? 0) < totalCost + entry.cost + LEGENDS_ARDY_GEM_COIN_RESERVE) continue;
        specs.push({ id: entry.cutId, pattern: entry.pattern, wantTotal: 1 });
        totalCost += entry.cost;
    }
    return { specs, totalCost };
}

/**
 * Returns inventory slots of crushed gems (1633) and unneeded uncut gems to drop during Shilo gem-rock mining,
 * preserving the pickaxe, chisel, knife, one protected reset-log slot, and every still-needed cut/uncut gem.
 */
export function shiloGemExtraDropSlots(
    inv: readonly { id: number; slot: number }[],
    missingCutIds: ReadonlySet<number>,
    pickId: number,
    protectedLogSlot?: number,
): number[] {
    const haveCut = new Set(inv.map((it) => it.id));
    const keptUncut = new Set<number>();
    const drops: number[] = [];
    for (const item of inv) {
        if (item.id === pickId || item.id === LEGENDS_ITEMS.chisel || item.id === KNIFE) continue;
        if (protectedLogSlot !== undefined && item.slot === protectedLogSlot) continue;
        if (item.id === 1633) {
            drops.push(item.slot);
            continue;
        }
        const pair = LEGENDS_GEM_PAIRS.find(([, uncut]) => uncut === item.id);
        if (!pair) continue;
        const [cutId] = pair;
        if (!missingCutIds.has(cutId) || haveCut.has(cutId) || keptUncut.has(item.id)) {
            drops.push(item.slot);
        } else {
            keptUncut.add(item.id);
        }
    }
    return drops;
}

/**
 * Whether `segDFinal` should equip the pack's Rune axe (1359) before the final Legends boss fight.
 * Uses `fireMeleeWeapon` instead of a hardcoded ID list so 4-tick weapons like Adamant sword (1287) are never
 * overwritten by the slower 5-tick Rune axe.
 */
export function shouldEquipLegendsFinalAxe(
    wornWeaponId: number | undefined,
    hasAxe: boolean,
    skillLevel: (skill: string) => number = () => 99,
): boolean {
    if (!hasAxe) return false;
    if (wornWeaponId === undefined) return true;
    if (wornWeaponId === LEGENDS_ITEMS.axe) return false;
    const best = fireMeleeWeapon(
        [
            { id: wornWeaponId, count: 1 },
            { id: LEGENDS_ITEMS.axe, count: 1 },
        ],
        skillLevel,
    );
    return best === LEGENDS_ITEMS.axe;
}

/**
 * Maximum fresh-seed refill trips to Ungadulu (`ungadulu.rs2:284-293`, 3 seeds/trip) when Yommi tree planting
 * (`quest_legends.rs2:1144` `stat_random(herblore, 40, 243)`) withers every seed in a batch. Four refills yield
 * 15 total seeds (~0.002% failure at Herblore 45, ~2.5e-13 at Herblore 87) while keeping recovery strictly bounded.
 */
export const LEGENDS_YOMMI_MAX_REFILLS = 4;

export interface YommiSeedState {
    seedsGerm: number;
    seedsRaw: number;
    hasBowlPure: boolean;
    hasBowlBless: boolean;
    refillsDone: number;
    maxRefills?: number;
}

export type YommiSeedStep =
    | { kind: 'plant' }
    | { kind: 'germinate' }
    | { kind: 'refill_water' }
    | { kind: 'fetch_seeds' }
    | { kind: 'fail'; reason: string };

/**
 * Decides the next Legends' Quest Yommi tree planting/recovery step from inventory counts.
 * Germinating fresh seeds from Ungadulu empties `goldbowlbless_pure` (`quest_legends.rs2:1393-1397`), which is
 * refilled at the surface sacred pool (restored once `%legendsquest >= ^legends_defeated_nezikchened_water`).
 */
export function planYommiSeedStep(state: YommiSeedState): YommiSeedStep {
    const maxRefills = state.maxRefills ?? LEGENDS_YOMMI_MAX_REFILLS;
    if (state.seedsGerm > 0) {
        if (state.hasBowlPure) return { kind: 'plant' };
        if (state.hasBowlBless) return { kind: 'refill_water' };
        return { kind: 'fail', reason: 'missing blessed golden bowl for Yommi tree' };
    }
    if (state.seedsRaw > 0) {
        if (state.hasBowlPure) return { kind: 'germinate' };
        if (state.hasBowlBless) return { kind: 'refill_water' };
        return { kind: 'fail', reason: 'missing blessed golden bowl to germinate Yommi seeds' };
    }
    if (!state.hasBowlPure && !state.hasBowlBless) {
        return { kind: 'fail', reason: 'missing blessed golden bowl for Yommi seed refill' };
    }
    if (state.refillsDone >= maxRefills) {
        return { kind: 'fail', reason: 'every seed withered' };
    }
    return { kind: 'fetch_seeds' };
}

/**
 * Records non-empty dialog pages while resetting `lastText` whenever the dialog closes, so consecutive identical
 * mesboxes (such as repeated Yommi seed withers in `quest_legends.rs2:1146`) are each captured in `texts`.
 */
export function recordLegendsDialogPage(texts: string[], lastText: string, pageText: string): string {
    if (!pageText) return '';
    if (pageText !== lastText) texts.push(pageText);
    return pageText;
}

/**
 * Server truth (`nezikchened.rs2:151-176` `[label,nezi_summon_ancient_hero]`): each summoned ancient hero in the
 * final Legends' Quest fight spawns with `npc_delay(1)` before `npc_setmode(opplayer2)` and its
 * `"Bent to this demon's will..."` line. Any `OpNpc` sent during `npc_delay(1)` is refused by `OpNpcHandler.ts:27-31`.
 */
export const LEGENDS_FINAL_HERO_READY_PATTERNS: Readonly<Record<number, RegExp>> = {
    936: /San Tojalon: Bent to this demon's will/i,
    937: /Irvig Senay: Bent to this demon's will/i,
    938: /Ranalph Devere: Bent to this demon's will/i,
};

export const LEGENDS_FINAL_HERO_DELAY_CAP_TICKS = 2;

export function isLegendsFinalHeroSummonLocked(o: {
    npcId: number;
    hasSummonMark: boolean;
    firstSeenTick: number;
    nowTick: number;
    sawReadyMessage: boolean;
}): boolean {
    if (!o.hasSummonMark) return false;
    if (!(o.npcId in LEGENDS_FINAL_HERO_READY_PATTERNS)) return false;
    if (o.sawReadyMessage) return false;
    return o.nowTick - o.firstSeenTick < LEGENDS_FINAL_HERO_DELAY_CAP_TICKS;
}

/** The coins of a started quest: the float of its first kit (shiloSwapLoadout 'A'), for the ship (30), the cart and Obli's shop. */
export const LEGENDS_STARTED_COINS = 700;

/** The coins that the prep's shops and the quest's fares take, for the supplies that `missingLegendsSupplies` lists. */
export function planLegendsCoinBudget(miss: {
    needSoul: number;
    needLaw: number;
    needWater: number;
    needMind: number;
    needEarth: number;
    needAir: number;
    needCosmic: number;
    needLockpick: boolean;
    needPapyrus: number;
    needCharcoal: number;
    needHammer: boolean;
    needChisel: boolean;
    needRope: boolean;
    needVialWater: boolean;
}): number {
    const guild =
        miss.needSoul * 1500 +
        (miss.needLaw + (miss.needLockpick ? 2 : 0)) * 250 +
        (miss.needWater + (miss.needLockpick ? 2 : 0)) * 20 +
        (miss.needAir + (miss.needLockpick ? 6 : 0)) * 20 +
        miss.needMind * 20 +
        miss.needEarth * 20 +
        (miss.needLockpick ? 40 : 0);
    const cosmic = miss.needCosmic * 120;
    const obli =
        miss.needPapyrus * 30 +
        miss.needCharcoal * 60 +
        (miss.needHammer ? 30 : 0) +
        (miss.needChisel ? 20 : 0) +
        (miss.needRope ? 30 : 0) +
        (miss.needVialWater ? 20 : 0);
    return Math.max(1500, guild + cosmic + obli + 1200);
}

/** The refill of the merchant's ruby: 1 each 60,000 ticks (ardougne_east.inv ardougnegemstall). */
const LEGENDS_RUBY_STOCK = { stock: 1, refillTicks: 60_000 } as const;
/**
 * Whether the Ardougne Gem Merchant holds no ruby, by the newest look of any own account (core/src/shop-seen.ts). False
 * with no look on record. Live HaggisAgain farmed 1,350 coins and walked from Shilo to Ardougne for it, 45 minutes after
 * another own account saw the shelf empty.
 */
export function legendsRubySoldOut(account: string, now = shelfClock(), seen = readShopSeenFor(account, 'Ardougne Gem Stall.')): boolean {
    return shelfNow(seen, LEGENDS_ARDY_GEM_SHOP_ITEMS[0]!.cutId, { ...LEGENDS_RUBY_STOCK, now }) === 0;
}

/**
 * The coins that the legends-quest row needs before it starts. Live FastHaggis started it with 3,238 coins against a budget of
 * 5,570: the prep sold steel goods for 1,559 more and spent all but 19, and Captain Barnaby asks 30.
 * The cave wall takes the Soul rune. A started quest that still owns it has the shops of the prep ahead, so it needs the
 * budget too: with 719 coins the prep of live FastHaggis bought law runes for 717. A run without its ruby also needs the
 * ruby's price, until the Book of Binding shows that the gems are spent. With `rubySoldOut` it mines the ruby at Shilo.
 */
export function legendsRowCoins(owned: Readonly<Record<number, number>>, started: boolean, rubySoldOut = false): number {
    const ruby = LEGENDS_ARDY_GEM_SHOP_ITEMS[0]!;
    const needRuby = !rubySoldOut && !owned[ruby.cutId] && !owned[ruby.uncutId] && !owned[LEGENDS_ITEMS.book];
    if (started && !owned[LEGENDS_ITEMS.soul]) return needRuby ? ruby.cost + LEGENDS_ARDY_GEM_COIN_RESERVE : LEGENDS_STARTED_COINS;
    return planLegendsCoinBudget(missingLegendsSupplies(owned)) + (needRuby ? ruby.cost : 0);
}

/** Coins that the prep keeps out of the Magic Guild shop: the ship to Brimhaven (30) and the cart to Shilo Village. */
export const LEGENDS_FARE_COINS = 250;

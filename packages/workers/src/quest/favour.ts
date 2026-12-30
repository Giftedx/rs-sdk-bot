// One Small Favour (quests/quest_favour at the pinned rs-sdk): what the state of the quest says about the work that is
// left. The server transmits %onesmallfavour (varp 416) and %onesmallfavourmulti (417), so the numbers come from the
// client and a new login resumes from them.

import { usablePickaxe } from '../gather/tools';

export const FAVOUR_VARP = 416;
export const FAVOUR_MULTI_VARP = 417;
export const FAVOUR_COMPLETE = 285;

/** quest_favour.constant, with the short names of the script's handlers. */
export const FAVOUR = {
    notStarted: 0, started: 5, shanks: 10, brian: 15, aggie: 20, johanhus: 25, fred: 45, seth: 50, horvik: 55, apothecary: 60,
    tincture: 62, potSmashed: 63, tassie: 65, hammerspike: 70, sanfew: 75, tea: 80, teaMade: 84, pilot: 86, arhein: 88,
    phantuwti: 90, sculpture: 95, cromperty: 100, tindel: 105, rantz: 110, gnormadium: 115, lights: 120, lightsFixed: 125,
    backRantz: 130, backTindel: 135, backCromperty: 140, scroll: 145, slagilith: 150, slagilithDead: 152, petraFreed: 155,
    backPhantuwti: 160, threatened: 165, seerTools: 170, vane: 175, vaneSearched: 176, vaneLoosened: 177, vaneParts: 180,
    vaneFixed: 185, backArhein: 190, backPilot: 195, backSanfew: 200, backHammerspike: 205, gang: 210, gangBeaten: 225,
    backTassie: 230, backApothecary: 235, backHorvik: 240, horvikCages: 245, backSeth: 250, backJohanhus: 255, backAggie: 260,
    backBrian: 265, backForester: 270, backYanni: 275, complete: FAVOUR_COMPLETE,
} as const;

export const FAVOUR_ITEM = {
    coins: 995, guam: 249, grimyGuam: 199, marentill: 251, grimyMarentill: 201, harralander: 255, grimyHarralander: 205,
    steel: 2353, iron: 2351, bronze: 2349, ironOre: 440, coal: 453, knife: 946, logs: 1511, hammer: 2347, chisel: 1755,
    pot: 1931, clay: 434, bucket: 1925, bucketWater: 1929, softClay: 1761, lidUnfired: 4438, lid: 4440, airtightPot: 4436,
    bowl: 1923, bowlWater: 1921, bowlHot: 4456, cup: 1980, cupTea: 1978, cupHot: 4460, tea: 4419,
    pigeonCage: 425, pigeons: 424, chickenCage: 4443,
    axeBlunt: 4415, axeSharp: 4444, tincture: 4416, salts: 4442, stodgy: 4425, comfy: 4426, ironOxide: 4427, scroll: 4428,
    directionalsBroken: 4429, directionalsFixed: 4430, ornamentBroken: 4431, ornamentFixed: 4432, pillarBroken: 4433, pillarFixed: 4434,
    weatherReport: 4435, mahogany: 4445, lamp: 4447,
} as const;
const I = FAVOUR_ITEM;

export type Counts = (id: number) => number;

/** What Horvik takes for each lost chicken cage (favour_horvik.rs2). */
export const CAGE_COINS = 100;
/** The staffs that stand in for water runes. */
export const WATER_STAFFS: readonly number[] = [1383, 1395, 1403];
/** The Ardougne and Falador Teleports of the quest took 12 to 14 water runes in 36 plays with no staff in the hand. */
const WATER_CASTS = 16;
/**
 * What a bank stop puts into the hand, or undefined for no change. The best melee weapon kills the Big Wolf and the gang of
 * Hammerspike in fewer ticks than a staff of water, so it goes in when `water` runes pay for the casts. With too few, as after a
 * death, the staff goes into an empty hand. A blade, a bow, a pickaxe and any other staff stay.
 */
export function handItem(o: { hand: number | undefined; best: number | undefined; staff: number | undefined; water: number }): number | undefined {
    if (o.hand !== undefined && !WATER_STAFFS.includes(o.hand)) return undefined;
    if (o.water >= WATER_CASTS) return o.best;
    return o.hand === undefined ? o.staff ?? o.best : undefined;
}

/**
 * Whether an attacker on the way needs Protect from Melee: the Big Wolf (level 73, 74 Hitpoints) stands beside the glider on
 * White Wolf Mountain and hits until it is dead, and the kit of the first errands has no meal.
 */
export const coverNeeded = (level: number | undefined, points: number): boolean => (level ?? 0) >= 60 && points > 0;

/** What Phantuwti takes for one, two and three lost parts of the weather vane (favour_vane.rs2). */
export const SPARE_PART_COINS: readonly number[] = [335, 670, 1000];

/** The coins that a bank stop takes: with fewer than 1,500 in the pack, up to 5,000. That pays each price of the quest. */
export const coinTake = (held: number, stock: number): number => held < 1500 ? Math.min(stock, 5000) : 0;

/** The coins kept for the way to a seller. The gate of Al Kharid takes 10 (border_gate). */
export const FARES = 50;

/**
 * Where the coins for a lost item come from: the bank when it is known to hold enough, else the knights of Ardougne. An account
 * that cannot pick a knight tries a bank that it did not open yet. Null when the pack pays the price and the FARES.
 */
export function coinSource(o: { held: number; price: number; bank: number | undefined; knights: boolean }): 'bank' | 'knights' | 'missing' | null {
    const need = o.price + FARES;
    if (o.held >= need) return null;
    if (o.bank !== undefined && o.bank + o.held >= need) return 'bank';
    if (o.knights) return 'knights';
    return o.bank === undefined ? 'bank' : 'missing';
}

const bit = (word: number, n: number): boolean => ((word >>> n) & 1) === 1;

export interface LandingLight { index: number; x: number; z: number; uncut: number; cut: number; searched: boolean }
const LIGHT_GEMS = [[1623, 1607], [1625, 1609], [1629, 1613], [1627, 1611]] as const;
/** The south row stands at LIGHT_SOUTH_Z (maps/m39_46.jm2); favour_lights.rs2 `favour_light` numbers the lights. */
export const LIGHT_NORTH_Z = 2974;
export const LIGHT_SOUTH_Z = 2969;
/** The unfixed landing lights in walking order: up one side of each pair of columns and down the other. */
export function lightsLeft(multi: number): LandingLight[] {
    return [0, 4, 5, 1, 2, 6, 7, 3].filter(i => !bit(multi, i + 1)).map(i => ({
        index: i, x: 2545 + (i % 4) * 3, z: i < 4 ? LIGHT_NORTH_Z : LIGHT_SOUTH_Z,
        uncut: LIGHT_GEMS[i % 4]![0], cut: LIGHT_GEMS[i % 4]![1], searched: bit(multi, i < 4 ? 12 - i : 20 - i),
    }));
}

/** Gnormadium sells one new gem for this sum (favour_gnormadium.rs2 `favour_gnormadium_gem`). */
export const LIGHT_GEM_COINS = 500;
/**
 * The coins that the pack must hold for the new gems, or null when it pays for the next one. He sells a gem only when each
 * light that is left has lost its own, so every light left counts, and one more gem can break under the chisel.
 */
export const lightGemGoal = (multi: number, coins: number): number | null =>
    coins >= LIGHT_GEM_COINS ? null : LIGHT_GEM_COINS * (lightsLeft(multi).length + 1);

export interface VanePart { name: string; broken: number; fixed: number; bar: number }
const VANE_PARTS: readonly (VanePart & { bit: number })[] = [
    { name: 'ornament', broken: I.ornamentBroken, fixed: I.ornamentFixed, bar: I.bronze, bit: 22 },
    { name: 'directionals', broken: I.directionalsBroken, fixed: I.directionalsFixed, bar: I.steel, bit: 21 },
    { name: 'pillar', broken: I.pillarBroken, fixed: I.pillarFixed, bar: I.iron, bit: 20 },
];
/** The parts that are not back on the weather vane. */
export const vanePartsLeft = (multi: number): VanePart[] => VANE_PARTS.filter(p => !bit(multi, p.bit));

export const lampsLeft = (stage: number, multi: number): number => stage < FAVOUR_COMPLETE ? 0 : Math.max(0, 2 - ((multi >>> 29) & 3));

/** The herbs of the tea that the cup still wants. Undefined: no usable cup in the pack. */
export function teaHerbsLeft(cup: number): number[] | undefined {
    const [g, m, h] = [I.guam, I.marentill, I.harralander];
    const left: Record<number, number[]> = {
        [I.cupHot]: [g, g, h, m], 4464: [g, g, m], 4466: [g, h, m], 4468: [g, g, h], 4470: [g, g], 4472: [g, m], 4474: [h, m],
        4476: [g, h], 4478: [g], 4480: [h], 4482: [m],
    };
    return left[cup];
}
export const TEA_CUPS: readonly number[] = [4478, 4480, 4482, 4470, 4472, 4474, 4476, 4464, 4466, 4468, I.cupHot];

/** The items that only the quest gives: a bank stop in the middle of the quest leaves them in the pack. */
export const FAVOUR_QUEST_ITEMS: readonly number[] = [...Object.values(I).filter(id => id >= I.axeBlunt), ...TEA_CUPS];

/** The last stage that uses each item of the quest. Its owner gives no second one while the bank holds the first (obj_gettotal). */
const LAST_USE: readonly (readonly [stage: number, ...ids: number[]])[] = [
    [FAVOUR.brian, I.axeBlunt], [FAVOUR.teaMade, I.tea], [FAVOUR.backTindel, I.stodgy, I.comfy], [FAVOUR.backCromperty, I.ironOxide],
    [FAVOUR.petraFreed, I.scroll],
    [FAVOUR.vaneParts, I.directionalsBroken, I.directionalsFixed, I.ornamentBroken, I.ornamentFixed, I.pillarBroken, I.pillarFixed],
    [FAVOUR.backArhein, I.weatherReport], [FAVOUR.backHorvik, I.tincture, I.lidUnfired, I.lid, I.airtightPot, I.salts],
    [FAVOUR.backSeth, I.chickenCage], [FAVOUR.backForester, I.axeSharp], [FAVOUR.backYanni, I.mahogany], [FAVOUR.complete, I.lamp],
];
/** The items of the quest that the bank holds and that `stage` or a later one uses: a coin farm after a death banks a full pack. */
export const bankedGoods = (stage: number, bank: Counts): { id: number; amount: number }[] =>
    LAST_USE.flatMap(([last, ...ids]) => stage <= last ? ids.map(id => ({ id, amount: bank(id) })).filter(g => g.amount > 0) : []);

export interface KitNeed { key: string; ids: readonly number[]; count: number }
/**
 * The items that the rest of the quest uses and that a bank or a trip outside the quest gives. An `ids` list names forms
 * that each do: the pack or the bank may hold a mix of them.
 */
export function favourKit(stage: number, multi: number, held: Counts): KitNeed[] {
    const needs: KitNeed[] = [];
    const add = (key: string, ids: readonly number[], count: number) => { if (count > 0) needs.push({ key, ids, count }); };
    const left = stage <= FAVOUR.vaneParts ? vanePartsLeft(multi).filter(p => held(p.fixed) === 0) : [];
    const bar = (id: number) => left.some(p => p.bar === id) ? 1 : 0;
    add('steel', [I.steel], (stage < FAVOUR.apothecary ? 3 : 0) + bar(I.steel));
    add('bronze', [I.bronze], bar(I.bronze));
    add('iron', [I.iron], bar(I.iron));
    // A player can brew at each stage from the lesson on (guthix_rest.rs2), so a tea that a death took is made again.
    if (stage <= FAVOUR.teaMade && held(I.tea) === 0) {
        const cup = TEA_CUPS.find(id => held(id) > 0);
        const herbs = cup !== undefined ? teaHerbsLeft(cup)! : [I.guam, I.guam, I.marentill, I.harralander];
        const want = (id: number) => herbs.filter(h => h === id).length;
        add('guam', [I.guam, I.grimyGuam], want(I.guam));
        add('marentill', [I.marentill, I.grimyMarentill], want(I.marentill));
        add('harralander', [I.harralander, I.grimyHarralander], want(I.harralander));
        if (cup === undefined) {
            add('bowl', [I.bowlHot, I.bowlWater, I.bowl], 1);
            add('cup', [I.cup, I.cupTea], 1);
        }
    }
    if (stage < FAVOUR.lightsFixed) add('chisel', [I.chisel], 1);
    if (left.length) add('hammer', [I.hammer], 1);
    if ((stage < FAVOUR.backHorvik || (stage === FAVOUR.backHorvik && held(I.salts) === 0)) && held(I.airtightPot) === 0) add('pot', [I.pot], 1);
    if (stage < FAVOUR.backSeth) add('cages', [I.pigeonCage, I.pigeons], 5);
    // Horvik gives a lost chicken cage again for a pigeon cage and CAGE_COINS.
    if (stage === FAVOUR.backSeth) add('cages', [I.pigeonCage, I.pigeons], 5 - held(I.chickenCage));
    return needs;
}

/**
 * Whether the first supply stop goes to the bank. With `bank` known from an earlier login, a pack that holds all that the
 * bank could give (`takes` is empty) and has room for the rest goes straight on.
 */
export const supplyStopDue = (o: { bankKnown: boolean; takes: number; free: number; wanted: number }): boolean =>
    !o.bankKnown || o.takes > 0 || o.free < o.wanted;

export const kitShort = (need: KitNeed, held: Counts): number => Math.max(0, need.count - need.ids.reduce((n, id) => n + held(id), 0));

/** What to withdraw for `need` with `held` in the pack: whole items of its forms, the first form first. */
export function kitWithdraw(need: KitNeed, held: Counts, bank: Counts): { id: number; amount: number }[] {
    let short = kitShort(need, held);
    const out: { id: number; amount: number }[] = [];
    for (const id of need.ids) {
        const amount = Math.min(short, bank(id));
        if (amount > 0) out.push({ id, amount });
        short -= amount;
    }
    return out;
}

/** The prayer points and the healing that the fight with the Slagilith starts with. Without prayer it took 80 hitpoints in 120 ticks. */
export const FIGHT_POINTS = 50;
export const FIGHT_HEAL = 40;
const SLAGILITH_MAX_HIT = 16;

export interface FightState { points: number; level: number; hp: number; maxHp: number; heal: number }

/** What a fight still needs: an altar, and the healing (`heal` is what the pack holds) with that for the hitpoints under 70%. */
export function fightNeeds(o: FightState): { pray: boolean; heal: number } {
    const want = FIGHT_HEAL + Math.max(0, Math.ceil(o.maxHp * 0.7) - o.hp);
    return { pray: o.points < Math.min(o.level, FIGHT_POINTS), heal: Math.max(0, want - o.heal) };
}

/** The pickaxes to take from the bank. The ore of the steel bars needs one that the Mining level can use. The Slagilith only asks
 *  for one in hand (favour_petra.rs2), so there the Attack level counts. */
export function pickaxeTakes(o: { held: (id: number) => number; stock: (id: number) => number; mine: boolean; fight: boolean; mining: number; attack: number }): number[] {
    const tool = o.mine && usablePickaxe(o.held, { mining: o.mining }) === undefined ? usablePickaxe(o.stock, { mining: o.mining }) : undefined;
    const owned = (id: number) => o.held(id) + Number(id === tool);
    const weapon = o.fight && usablePickaxe(owned, { attack: o.attack }) === undefined ? usablePickaxe(o.stock, { attack: o.attack }) : undefined;
    return [tool, weapon].filter(id => id !== undefined);
}
/** Leaves the fight one hit before quest-lib retreats at a quarter of the hitpoints: with no prayer and no meal it is lost. */
export const fightLost = (o: Pick<FightState, 'points' | 'hp' | 'maxHp' | 'heal'>): boolean =>
    o.points <= 0 && o.heal <= 0 && o.hp <= Math.ceil(o.maxHp * 0.25) + SLAGILITH_MAX_HIT;

/** The meals that give `heal`, the largest first, in at most `free` slots. */
export function mealTakes(heal: number, free: number, foods: readonly { id: number; heal: number }[], bank: Counts): { id: number; amount: number }[] {
    const out: { id: number; amount: number }[] = [];
    for (const food of [...foods].sort((a, b) => b.heal - a.heal)) {
        const amount = Math.min(bank(food.id), free, Math.ceil(heal / food.heal));
        if (amount <= 0) continue;
        out.push({ id: food.id, amount });
        heal -= amount * food.heal;
        free -= amount;
    }
    return out;
}

/** The coins to start with: Yohnus takes 20 for the smithy (yohnus.rs2). The rest pays the fares and a new mattress of Tindel (100) for a lost one. */
export const FAVOUR_COINS = 300;
/** A quest with fewer does not start: the smithy and the ship of 30 to Brimhaven. */
export const FAVOUR_COINS_LEAST = 50;
/** Why a new quest does not start, in the words that the farm repair of a plan row reads (plan-row-live.ts coinRepairStep). */
export const favourUnpaid = (stage: number, coins: number): string | null =>
    stage === 0 && coins < FAVOUR_COINS_LEAST ? `One Small Favour has ${coins} coins: missing 995:${FAVOUR_COINS}` : null;

/** The quests that Yanni Salika asks for (favour_yanni.rs2) and the levels of the journal. */
export const FAVOUR_QUESTS: readonly string[] = ['Rune Mysteries Quest', 'Druidic Ritual', 'Shilo Village'];
export const FAVOUR_LEVELS: Readonly<Record<string, number>> = { Crafting: 25, Herblore: 18, Agility: 36, Smithing: 30 };
/** favour_lamps.rs2: a lamp refuses a skill whose base level is under 30. */
export const LAMP_MIN_LEVEL = 30;
/** The XP of both lamps on a skill at the server rate of 25: 250,000 a lamp (extra:favour-lamps-runecraft). Slayer has rate 10. */
export const LAMPS_XP = 500_000;
/** The Runecraft XP that the lamps still bring: both before the end of the quest, and after it those that are not used. */
export const lampXpToCome = (stage: number, multi: number): number => (stage < FAVOUR_COMPLETE ? 2 : lampsLeft(stage, multi)) * LAMPS_XP / 2;

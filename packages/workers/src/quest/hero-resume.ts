// Heroes' Quest on the Black Arm side, resumed part way (scripts/generated/quest-hero.ts blackarm, scripts/route/hero-prep.ts
// and the heroes-quest row price in scripts/ironman-live-run/plan-row-live.ts). The journal text and the stage values come
// from the server: quests/quest_hero/scripts/hero_journal.rs2 and configs/quest_hero.constant (%heroquest).
import { journalText } from '../../../core/src/quest-journal';
import { spellRunes } from './teleport-runes';

// The partner can wait longer than the default stall limit during the Grip rendezvous.
export function heroQuestCap(raw: string | undefined): number {
    const cap = Number(raw ?? 7000);
    if (!Number.isSafeInteger(cap) || cap <= 0) throw Error('HERO_CAP must be a positive integer');
    return cap;
}

const ITEM = {
    coins: 995, gloves: 1580, feather: 1583, rawEel: 2148, eel: 2149, armband: 1579, candle: 1577, gripKeys: 1588, slime: 1581, oil: 1582,
    oilyRod: 1585, rod: 307, bait: 313, harraUnf: 97, logs: 1511, tinderbox: 590, helm: 1165, body: 1125, legs: 1077,
} as const;

/**
 * The teleports quest-hero.ts blackarm casts from Valaine to the cooked eel, in route order: to Falador with the armour,
 * to Katrine from the Ice Queen, to Seers for Captain Barnaby, to Katrine with the candlesticks, off Entrana, and out of
 * Taverley dungeon. Each saves more ticks than its runes cost in coins at the knight rate: live NotHaggis walked the
 * last three (269 ticks against 35, 321 against 251, 157 against 12).
 */
export const HERO_TELEPORTS = [
    'magic:falador_teleport', 'magic:varrock_teleport', 'magic:camelot_teleport', 'magic:varrock_teleport',
    'magic:falador_teleport', 'magic:falador_teleport',
] as const;

/** The runes of HERO_TELEPORTS by item id (law, air, water, fire). */
export function heroTeleportBill(casts: readonly string[] = HERO_TELEPORTS): Record<number, number> {
    const out: Record<number, number> = {};
    for (const comp of casts) {
        for (const [id, n] of Object.entries(spellRunes(comp) ?? {})) out[Number(id)] = (out[Number(id)] ?? 0) + n;
    }
    return out;
}

/**
 * The air runes to own when the quest leaves Port Sarim: 6 for the Lumbridge and Varrock Teleports of
 * smith-superheat-shop-99 (plan-stages.ts FORGING_TELEPORT_AIRS), 6 for the last two Falador Teleports of the quest and 3
 * spare. The stop is about 15 ticks. Without the runes the quest walks off Entrana (171 ticks against 28) and out of
 * Taverley dungeon (157 against 12), and the Smithing row walks both its legs (312 and 151 against 161 and 26).
 * Bench: extra:hero-row-live-few-airs.
 */
export const HERO_SARIM_AIRS = 15;
/** The coins that Betty must leave: Gerrant's rod and bait and a margin. The ships are behind the run at this place. */
export const HERO_SARIM_KEEP = 105;
/** The air runes to hold after the stop at Betty (Port Sarim, 1,000 airs at 4 coins, four tiles off the way to Gerrant).
 *  0: no stop. The count is taken at Varrock, before the Falador Teleport of this way: with 9 airs the casts of the quest
 *  are paid. A teleport takes a law rune too, and the stop pays only for the runes of a whole teleport. */
export function heroSarimAirs(held: (id: number) => number, freeSlots: number): number {
    const airs = held(556), afford = Math.floor((held(995) - HERO_SARIM_KEEP) / 4);
    if (held(563) < 1 || airs >= 9 || afford < 6 || (airs < 1 && freeSlots < 4)) return 0;
    return Math.min(HERO_SARIM_AIRS, airs + afford);
}

/** The item that makes the unfinished potion during the quest: a vial of water, or an empty vial for the Falador pump. */
export const HERO_VIALS = [227, 229] as const;

/**
 * True when the harralander can wait for the eel trip: no potion and no herb is held, and a vial is. The Chaos druids
 * stand in Taverley dungeon between its ladder and the deep gate, so quest-hero.ts passes them on the way to the lava.
 */
export function heroHerbDeferred(held: (id: number) => number): boolean {
    return ![ITEM.harraUnf, 205, 255, ITEM.oil, ITEM.oilyRod].some(id => held(id) > 0) && HERO_VIALS.some(id => held(id) > 0);
}

/** Minimum coins needed on a deferred-Gerrant kit (rod + 25 bait ~85 gp + 30 gp Barnaby ship + margin). */
export const HERO_DEFER_GERRANT_MIN_COINS = 125;

/** The journal title: "@dre@Heroes' Quest" (hero_journal.rs2 $n). */
export const HERO_JOURNAL_TITLE = /Hero(?:'s|es') Quest/i;

/** %heroquest on the Black Arm side (quest_hero.constant), and 14 for a complete quest. */
export const HERO_BLACKARM = {
    notStarted: 0, started: 1, katrine: 7, hideout: 8, papers: 9, mansion: 10, papersGiven: 11, looted: 12, armband: 13, complete: 14,
} as const;

/**
 * The Black Arm stage of the Heroes' Quest journal, top-down from the highest stage, as the %heroquest value
 * (HERO_BLACKARM). -1: the journal is on the Phoenix side. Undefined: the text is not the Heroes' Quest journal.
 * Two versions of hero_journal.rs2 are known. The version with a line for each item keeps "the Black Arm Gang can help me"
 * until the armband is held, so that line comes last.
 */
export function heroBlackArmStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return HERO_BLACKARM.complete;
    if (/I gave Scarface Pete's candlestick to Katrine|Now that I have all required items/i.test(text)) return HERO_BLACKARM.armband;
    if (/After rewarding the (?:player who assisted me|other player)/i.test(text)) return HERO_BLACKARM.looted;
    if (/now I need Grip'?s key/i.test(text)) return HERO_BLACKARM.papersGiven;
    if (/present myself to Grip, the head guard|find out how to get into the Treasure Room/i.test(text)) return HERO_BLACKARM.mansion;
    if (/disguise myself as Hartigen/i.test(text)) return HERO_BLACKARM.papers;
    if (/speak to other gang members (?:in the hideout|here for help)/i.test(text)) return HERO_BLACKARM.hideout;
    if (/(?:say|use) the password she gave me/i.test(text)) return HERO_BLACKARM.katrine;
    if (/Katrine\s*\(the leader of the Black Arm Gang|the Black Arm Gang can help me/i.test(text)) return HERO_BLACKARM.started;
    if (/I worked with the Phoenix Gang|the Phoenix Gang can help me|I spoke to Straven/i.test(text)) return -1;
    if (/I can start this quest by speaking to Achietties/i.test(text)) return HERO_BLACKARM.notStarted;
    return undefined;
}

/**
 * Inside Scarface Pete's mansion: its north wall is on the north side of row 3199 (maps/m43_49.jm2). The jetty of Brimhaven
 * (2775,3234), where each run arrives, is in the same columns.
 */
export const inHeroMansion = (x: number, z: number): boolean => x >= 2759 && x <= 2781 && z >= 3188 && z <= 3199;

/** The Black Arm parts that are still to do, in the order of quest-hero.ts blackarm. */
export interface HeroBlackArmPlan {
    start: boolean;
    katrine: boolean;
    iceQueen: boolean;
    /** Grubor's password and Trobert's ID papers. */
    hideout: boolean;
    garv: boolean;
    grip: boolean;
    /** The cabinet and the Phoenix partner's casts at Grip, then his keys. */
    gripKill: boolean;
    treasure: boolean;
    armband: boolean;
    gerrant: boolean;
    entrana: boolean;
    eel: boolean;
    finish: boolean;
}

/**
 * The parts left from the journal stage and the items held (pack and worn). Grip's keys end the need for Grip: the
 * treasure door opens with them from %heroquest 11 (brimhaven_scarface_mansion.rs2 pete_treasuredoor), so a run that
 * stopped after the keys goes on without the Phoenix partner and without Grip alive.
 */
export function heroBlackArmPlan(stage: number, held: (id: number) => number): HeroBlackArmPlan {
    const has = (id: number) => held(id) > 0;
    const s = HERO_BLACKARM;
    // The chest gives two candlesticks again when the account owns none (brimhaven_scarface_mansion.rs2 opencandlechest).
    const chest = stage < s.looted || (stage < s.armband && !has(ITEM.candle));
    return {
        start: stage < s.started,
        katrine: stage < s.katrine,
        iceQueen: !has(ITEM.gloves) && !has(ITEM.feather),
        hideout: stage < s.papers,
        garv: stage < s.mansion,
        grip: stage < s.papersGiven,
        gripKill: chest && !has(ITEM.gripKeys),
        treasure: chest,
        // Katrine has a spare armband for a member who lost it (katrine.rs2 determine_katrine_option 6).
        armband: stage < s.armband || !has(ITEM.armband),
        // With the slime or the oil and a rod with bait, nothing at Gerrant is left: eel() makes the oily rod.
        gerrant: !has(ITEM.oilyRod) && !has(ITEM.rawEel) && !has(ITEM.eel)
            && !((has(ITEM.slime) || has(ITEM.oil)) && has(ITEM.rod) && has(ITEM.bait)),
        entrana: !has(ITEM.feather),
        eel: !has(ITEM.eel),
        finish: stage < s.complete,
    };
}

/**
 * The hero-prep kit for the rest of a started Black Arm run: the black armour (or an item from past the mansion: Grip's
 * keys, a candlestick, the armband), and the lava eel or what makes it (the oily rod, or a rod with the harralander
 * potion, the blamish oil or a vial for the potion; fishing bait; a tinderbox and logs for the fire).
 */
export function heroResumeKitHeld(held: (id: number) => number): boolean {
    const has = (id: number) => held(id) > 0;
    const pastMansion = has(ITEM.gripKeys) || has(ITEM.candle) || has(ITEM.armband);
    const armour = pastMansion || (has(ITEM.helm) && has(ITEM.body) && has(ITEM.legs));
    // A cooked or raw lava eel needs no rod, bait, or logs/tinderbox: quest-hero.ts cooks a raw eel on a permanent
    // Falador Range (2988,3365) whenever logs or a fire are unavailable.
    if (has(ITEM.eel) || has(ITEM.rawEel)) return armour;
    const hasHerbOrOil = has(ITEM.harraUnf) || has(ITEM.oil) || heroHerbDeferred(held);
    const deferredGerrant = hasHerbOrOil && held(ITEM.coins) >= HERO_DEFER_GERRANT_MIN_COINS;
    const rod = has(ITEM.oilyRod) || (has(ITEM.rod) && hasHerbOrOil);
    const fish = has(ITEM.rawEel) || (rod && has(ITEM.bait)) || deferredGerrant;
    return armour && fish && has(ITEM.tinderbox) && has(ITEM.logs);
}

/** The armour shops' full-shelf prices (Horvik's body, Valaine's helm and legs at 1.3 times the cost) and the item costs. */
export const HERO_ARMOUR: readonly { id: number; cost: number; price: number }[] = [
    { id: ITEM.body, cost: 3840, price: 3840 },
    { id: ITEM.helm, cost: 1056, price: 1372 },
    { id: ITEM.legs, cost: 1920, price: 2496 },
];
/** Whether the quest still needs the black armour: only Garv asks for it, and his door opens from %heroquest 10. */
export const heroNeedsArmour = (stage: number): boolean => stage < HERO_BLACKARM.mansion;

/** What the quest gave the account so far. A bank visit part way takes these along. */
export const HERO_QUEST_GOODS: readonly { id: number; amount: number }[] = [
    { id: ITEM.gripKeys, amount: 1 }, { id: ITEM.candle, amount: 2 }, { id: ITEM.armband, amount: 1 },
    { id: ITEM.gloves, amount: 1 }, { id: ITEM.feather, amount: 1 }, { id: ITEM.slime, amount: 1 }, { id: ITEM.oil, amount: 1 },
    { id: ITEM.oilyRod, amount: 1 }, { id: ITEM.rawEel, amount: 1 }, { id: ITEM.eel, amount: 1 },
];

/** The coins that stay after the armour: Gerrant's rod (7) and 25 bait (80), Captain Barnaby (30) and a margin. */
export const HERO_POST_ARMOUR_COINS = 135;
/** Aubury's highest rune price: an element at 500 or more under its 2,000 shelf (shop.rs2 calc_shop_value). */
export const HERO_RUNE_PRICE_MAX = 24;
/** hero-prep.ts planHeroArmourCoins sells armour below this budget: the item costs with a margin and a reserve. */
export const HERO_PRICE_MARGIN = 1.12, HERO_COIN_RESERVE = 300;

/**
 * The coins the row spends from what the account owns: the armour not owned, the teleport runes short of
 * heroTeleportBill at Aubury's highest price, then Gerrant and the ships. Live NotHaggis farmed the armour alone: the
 * runes took 22 coins of the platelegs' price, and the walk to Louie Legs in Al Kharid cost about 300 ticks.
 * A `started` quest has no armour in the price: past Garv it needs none, and before him hero-prep.ts names the coins.
 */
export function heroRowCoins(have: (id: number) => number, started = false): number {
    const armour = started ? [] : HERO_ARMOUR.filter(a => have(a.id) < 1);
    const runes = have(563) < 1 ? 0 : [554, 555, 556].reduce((n, id) => n + Math.max(0, (heroTeleportBill()[id] ?? 0) - have(id)), 0);
    const exact = armour.reduce((n, a) => n + a.price, 0) + runes * HERO_RUNE_PRICE_MAX + HERO_POST_ARMOUR_COINS + HERO_RESUME_FARES;
    const budget = Math.ceil(armour.reduce((n, a) => n + a.cost, 0) * HERO_PRICE_MARGIN) + HERO_COIN_RESERVE;
    return Math.max(exact, budget);
}

/** The coins a resumed Black Arm run can still spend: the Brimhaven customs ship and Captain Barnaby, 30 each. */
export const HERO_RESUME_FARES = 60;

/**
 * Remaining coin cost of a resumed Black Arm Heroes' Quest run: 0 once the armband, firebird feather, and raw or
 * cooked lava eel are already held (only cooking + Achietties turn-in remain, with no ships left), else HERO_RESUME_FARES.
 */
export function heroResumeFares(held: (id: number) => number): number {
    const has = (id: number) => held(id) > 0;
    if (has(ITEM.armband) && has(ITEM.feather) && (has(ITEM.rawEel) || has(ITEM.eel))) return 0;
    return HERO_RESUME_FARES;
}

/** One-handed melee weapons to carry into the Ice Queen lair (Attack-level-gated) and bank at Ardougne before Entrana. */
export const HERO_ICE_WEAPONS: readonly [number, number][] = [
    [4587, 60], // Dragon scimitar
    [1333, 40], // Rune scimitar
    [1331, 30], // Adamant scimitar
    [1329, 20], // Mithril scimitar
    [35, 20],   // Excalibur
];

const HERO_ICE_WEAPON_SET = new Set<number>(HERO_ICE_WEAPONS.map(([id]) => id));
const BRONZE_PICKAXE_ID = 1265;

/** Best wieldable melee weapon for the Heroes' Quest Ice Queen fight from the given item count lookup. */
export function heroIceWeaponId(countOf: (id: number) => number, attackLevel = 99): number | undefined {
    return HERO_ICE_WEAPONS.find(([id, req]) => attackLevel >= req && countOf(id) > 0)?.[0];
}

/**
 * Ardougne South Bank deposit plan right after Ice Queen (beside Barnaby's jetty, before Brimhaven & Entrana):
 * banks any held/worn Ice Queen melee weapon (always for Black Arm so it is never lost or banned on Entrana)
 * and the bronze pickaxe when Smithing < 99. Returns undefined when nothing needs banking.
 */
export function heroArdougneDepositPlan(
    blackArm: boolean,
    smithing: number | undefined,
    invIds: readonly number[],
    wornIds: readonly number[] = [],
): { keep: Set<number>; depositIds: number[]; unequipIds: number[] } | undefined {
    if (!blackArm) return undefined;
    const allIds = [...invIds, ...wornIds];
    const unequipIds = [...new Set(wornIds.filter(id => HERO_ICE_WEAPON_SET.has(id)))];
    const depositSet = new Set<number>();
    for (const id of allIds) {
        if (HERO_ICE_WEAPON_SET.has(id)) depositSet.add(id);
    }
    if (smithing !== undefined && smithing < 99 && invIds.includes(BRONZE_PICKAXE_ID)) {
        depositSet.add(BRONZE_PICKAXE_ID);
    }
    if (depositSet.size === 0) return undefined;
    return {
        keep: new Set(allIds.filter(id => !depositSet.has(id))),
        depositIds: [...depositSet],
        unequipIds,
    };
}

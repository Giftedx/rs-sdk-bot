// Heroes' Quest on the Black Arm side, resumed part way (scripts/generated/quest-hero.ts blackarm, scripts/route/hero-prep.ts
// and the heroes-quest row price in scripts/ironman-live-run/plan-row-live.ts). The journal text and the stage values come
// from the server: quests/quest_hero/scripts/hero_journal.rs2 and configs/quest_hero.constant (%heroquest).
import { journalText } from '../../../core/src/quest-journal';

// The partner can wait longer than the default stall limit during the Grip rendezvous.
export function heroQuestCap(raw: string | undefined): number {
    const cap = Number(raw ?? 7000);
    if (!Number.isSafeInteger(cap) || cap <= 0) throw Error('HERO_CAP must be a positive integer');
    return cap;
}

const ITEM = {
    coins: 995, gloves: 1580, feather: 1583, rawEel: 2148, eel: 2149, armband: 1579, candle: 1577, gripKeys: 1588, oil: 1582,
    oilyRod: 1585, rod: 307, bait: 313, harraUnf: 97, logs: 1511, tinderbox: 590, helm: 1165, body: 1125, legs: 1077,
} as const;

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
 */
export function heroBlackArmStage(body: string): number | undefined {
    const text = journalText(body);
    if (/QUEST COMPLETE!/i.test(text)) return HERO_BLACKARM.complete;
    if (/I gave Scarface Pete's candlestick to Katrine/i.test(text)) return HERO_BLACKARM.armband;
    if (/After rewarding the player who assisted me/i.test(text)) return HERO_BLACKARM.looted;
    if (/now I need Grip's key/i.test(text)) return HERO_BLACKARM.papersGiven;
    if (/present myself to Grip, the head guard/i.test(text)) return HERO_BLACKARM.mansion;
    if (/disguise myself as Hartigen/i.test(text)) return HERO_BLACKARM.papers;
    if (/speak to other gang members in the hideout/i.test(text)) return HERO_BLACKARM.hideout;
    if (/say the password she gave me/i.test(text)) return HERO_BLACKARM.katrine;
    if (/Katrine\s*\(the leader of the Black Arm Gang/i.test(text)) return HERO_BLACKARM.started;
    if (/I worked with the Phoenix Gang|I spoke to Straven/i.test(text)) return -1;
    if (/I can start this quest by speaking to Achietties/i.test(text)) return HERO_BLACKARM.notStarted;
    return undefined;
}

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
    return {
        start: stage < s.started,
        katrine: stage < s.katrine,
        iceQueen: !has(ITEM.gloves) && !has(ITEM.feather),
        hideout: stage < s.papers,
        garv: stage < s.mansion,
        grip: stage < s.papersGiven,
        gripKill: stage < s.looted && !has(ITEM.gripKeys),
        treasure: stage < s.looted,
        armband: stage < s.armband,
        gerrant: !has(ITEM.oilyRod) && !has(ITEM.rawEel) && !has(ITEM.eel),
        entrana: !has(ITEM.feather),
        eel: !has(ITEM.eel),
        finish: stage < s.complete,
    };
}

/**
 * The hero-prep kit for the rest of a started Black Arm run: the black armour (or an item from past the mansion: Grip's
 * keys, a candlestick, the armband), and the lava eel or what makes it (the oily rod, or a rod with the harralander
 * potion or the blamish oil; fishing bait; a tinderbox and logs for the fire).
 */
export function heroResumeKitHeld(held: (id: number) => number): boolean {
    const has = (id: number) => held(id) > 0;
    const pastMansion = has(ITEM.gripKeys) || has(ITEM.candle) || has(ITEM.armband);
    const armour = pastMansion || (has(ITEM.helm) && has(ITEM.body) && has(ITEM.legs));
    // A cooked or raw lava eel needs no rod, bait, or logs/tinderbox: quest-hero.ts cooks a raw eel on a permanent
    // Falador Range (2988,3365) whenever logs or a fire are unavailable.
    if (has(ITEM.eel) || has(ITEM.rawEel)) return armour;
    const hasHerbOrOil = has(ITEM.harraUnf) || has(ITEM.oil);
    const deferredGerrant = hasHerbOrOil && held(ITEM.coins) >= HERO_DEFER_GERRANT_MIN_COINS;
    const rod = has(ITEM.oilyRod) || (has(ITEM.rod) && hasHerbOrOil);
    const fish = has(ITEM.rawEel) || (rod && has(ITEM.bait)) || deferredGerrant;
    return armour && fish && has(ITEM.tinderbox) && has(ITEM.logs);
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

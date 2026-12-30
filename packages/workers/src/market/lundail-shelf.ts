import { xpForLevel } from '../../../core/src/xp-curve';
import { shopUnitPrice } from './shop-price';

/** Lundail's shelf (mage_arena.inv magearena_runeshop; lundail npc shop_sell_multiplier 1000, shop_delta 30): the default
 *  count and the item cost of each rune. lundail-laws.test.ts holds it equal to the content. */
export const LUNDAIL_SHELF: Readonly<Record<number, { base: number; cost: number }>> = {
    554: { base: 200, cost: 4 }, 555: { base: 200, cost: 4 }, 556: { base: 200, cost: 4 }, 557: { base: 200, cost: 4 },
    558: { base: 140, cost: 3 }, 559: { base: 140, cost: 3 }, 561: { base: 250, cost: 20 }, 562: { base: 250, cost: 15 },
    563: { base: 250, cost: 40 }, 564: { base: 20, cost: 15 }, 560: { base: 250, cost: 30 },
};
export const LUNDAIL_SELL = 1000, LUNDAIL_DELTA = 30;

/** The coins `units` runes cost from a full Lundail shelf, bought one at a time. Lundail sells no units past the shelf count. */
export function lundailShelfCost(id: number, units: number): number {
    const line = LUNDAIL_SHELF[id];
    if (!line) return 0;
    let coins = 0;
    for (let k = 0; k < Math.min(units, line.base); k++) coins += shopUnitPrice(line.cost, LUNDAIL_SELL, LUNDAIL_DELTA, line.base - k, line.base);
    return coins;
}

export const NATURE_RUNE = 561, LAW_RUNE = 563;

// The sweeps that take these laws from the bank (plan-stages.ts CREST_BIOHAZARD_LAWS). Their other Lundail runes come on
// the same visit: live IronKilt bought 10 laws beside 250 death runes, then waited offline at Aubury, Betty and the Magic
// Guild (each 0 death runes) for the 24 of Family Crest.
export const LUNDAIL_FOR_PRESETS = ['quest_crest', 'quest_biohazard'] as const;

/** The Lundail runes other than laws in the presets' inventories, summed by id. lundail-laws.ts buys laws by count. */
export function lundailPresetRunes(
    presets: Readonly<Record<string, { inventory: readonly { id: number; count: number }[] }>>,
    keys: readonly string[] = LUNDAIL_FOR_PRESETS,
): Map<number, number> {
    const need = new Map<number, number>();
    for (const k of keys) {
        for (const i of presets[k]?.inventory ?? []) if (i.id !== LAW_RUNE && LUNDAIL_SHELF[i.id]) need.set(i.id, (need.get(i.id) ?? 0) + i.count);
    }
    return need;
}
// High Alchemy XP a cast (magic_spells.dbrow magic_spell_high_alch experience 650 x 25).
export const HIGH_ALCH_XP = 1625;

/**
 * The least Superheat top-up that pays for its Lundail trip. A bar Superheated in place of a furnace smelt saves about
 * 17.3 ticks (795 XP a bar: 26.9 ticks at the furnace's 29.5 XP a tick, 9.6 at Superheat's 82.4, stage audit run
 * 50026817027). The trip takes 196 to 241 ticks (#2521), and the coins about 5 farm ticks a rune.
 */
export const LUNDAIL_TOPUP_MIN = 20;

/**
 * Magic XP that a quest of the strict plan still pays after the alch row, by its journal name: quest_horror.rs2:491,
 * quest_itwatchtower.rs2:533 and quest_hetty.rs2:11 at the server's 25x. Live DeadHaggis cast to Magic 91 on 244 natures
 * and ended with 1,496,045 Magic XP, about 498,000 over level 99.
 */
export const QUEST_MAGIC_XP: Readonly<Record<string, number>> = { 'Horror from the Deep': 116_550, 'Watch Tower': 382_500, "Witch's Potion": 8_125 };

/** Magic XP still to come from quests. `done` tells whether the quest of a journal name is complete, and a quest of `late` comes too late to count. */
export function pendingQuestMagicXp(done: (quest: string) => boolean, late: ReadonlySet<string> = new Set()): number {
    return Object.entries(QUEST_MAGIC_XP).reduce((sum, [name, xp]) => sum + (done(name) || late.has(name) ? 0 : xp), 0);
}

/** LATE_QUESTS: the journal names of the quests that the plan plays after the rows which need the XP. */
export const parseLateQuests = (v: string | undefined): ReadonlySet<string> => new Set((v ?? '').split(',').map(name => name.trim()).filter(Boolean));

/** Keep a body slot free of the budget. Only the spare platebodies can pay for casts at the Guild. */
export function alchBowReserve(alch: { magicXp: number; plates: number; done: (quest: string) => boolean; late?: ReadonlySet<string> }): number {
    const casts = lundailAlchCasts(alch.magicXp + pendingQuestMagicXp(alch.done, alch.late), 99);
    return Math.max(0, casts - Math.max(0, alch.plates - 1));
}

/** The High Alchemy casts from `magicXp` to `toLevel`, at most the natures one Lundail shelf holds. */
export function lundailAlchCasts(magicXp: number, toLevel: number): number {
    return Math.min(LUNDAIL_SHELF[NATURE_RUNE]!.base, Math.max(0, Math.ceil((xpForLevel(toLevel) - magicXp) / HIGH_ALCH_XP)));
}

/** The casts of the trip that wait for the walks of a later row (regicide-prep.ts WALK_ALCH), at most `want`. None when a
 *  full shelf brings Magic to `toLevel`: that board would then wait too. */
export function lundailWalkCasts(magicXp: number, toLevel: number, want: number): number {
    const base = LUNDAIL_SHELF[NATURE_RUNE]!.base;
    return xpForLevel(toLevel) - magicXp > base * HIGH_ALCH_XP ? Math.min(base, want) : 0;
}

/** The casts to make now of the `natures` held: all but `keep`, and of those what the purchases (`need` coins) still lack. */
export function selfFundCasts(o: { natures: number; keep: number; coins: number; need: number; alchGp: number }): number {
    if (o.natures > o.keep) return o.natures - o.keep;
    return Math.min(o.natures, Math.max(0, Math.ceil((o.need - o.coins) / o.alchGp)));
}

/** Banked alchables cast inside the Mage Arena cellar (Gundai bank + Lundail) to self-fund a Lundail trip, highest HA value first. */
export const SELF_FUND_ALCH_ITEMS = [
    { id: 1115, note: 1116, name: 'iron_platebody', alchGp: 336 },
    { id: 847, note: 848, name: 'willow_longbow', alchGp: 192 },
] as const;
export const SELF_FUND_FIRE_STAVES = [1387, 1393, 1401] as const;
export const SELF_FUND_SEED_NATURES = 20;
export const SELF_FUND_SEED_BUFFER_GP = 100;
export const SELF_FUND_MIN_NATURES = 20;

/** Exact coin cost of buying `count` Nature runes from Lundail after `startBought` units have already been taken from a full shelf. */
export function lundailNatureCostRange(startBought: number, count: number): number {
    const line = LUNDAIL_SHELF[NATURE_RUNE]!;
    const from = Math.max(0, Math.floor(startBought));
    const end = Math.min(line.base, from + Math.max(0, Math.floor(count)));
    let coins = 0;
    for (let k = from; k < end; k++) coins += shopUnitPrice(line.cost, LUNDAIL_SELL, LUNDAIL_DELTA, line.base - k, line.base);
    return coins;
}

/** Maximum Nature runes affordable with `coins` at live `shelfStock` (`1..250`), capped at `remaining`. */
export function lundailMaxAffordableNatures(coins: number, shelfStock: number, remaining: number): number {
    const line = LUNDAIL_SHELF[NATURE_RUNE]!;
    const stock = Math.min(line.base, Math.max(0, Math.floor(shelfStock)));
    const cap = Math.min(stock, Math.max(0, Math.floor(remaining)));
    let spent = 0;
    let bought = 0;
    while (bought < cap) {
        const price = shopUnitPrice(line.cost, LUNDAIL_SELL, LUNDAIL_DELTA, stock - bought, line.base);
        if (spent + price > coins) break;
        spent += price;
        bought++;
    }
    return bought;
}

const COINS = 995;

export interface LundailSelfFundPlan {
    eligible: boolean;
    seedCoins: number;
    /** The natures to buy. */
    naturesNeeded: number;
    /** The natures in the pack of a trip that stopped: it casts them before its next buy. */
    naturesHeld: number;
    alchPlan: Array<{ id: number; name: string; count: number }>;
    rounds: number;
    endCoins: number;
}

/**
 * Plans an in-cellar Mage Arena self-funded High Alchemy loop (withdraw Fire staff + noted alchables from Gundai,
 * buy Nature runes from Lundail in greedy rounds funded by High Alch proceeds, buy remaining laws/preset runes, and
 * deposit everything at Gundai before exiting the Wilderness). Returns `eligible: false` whenever prerequisites or
 * alch proceeds cannot cover the full nature + other-rune buy cleanly, falling back to upfront coin farming.
 *
 * Notes of the alchables in `bank` (all that the account owns) are the pack of a trip that stopped. It goes on with the
 * coins and natures it holds: right after a buy it has almost no coins, and its casts pay for the next one.
 */
export function lundailSelfFundPlan(o: {
    magicXp: number;
    toLevel: number;
    bank: Readonly<Record<number, number>>;
    otherRunesCost: number;
    fireStaffOwned?: boolean;
}): LundailSelfFundPlan {
    const casts = lundailAlchCasts(o.magicXp, o.toLevel);
    const natures = o.bank[NATURE_RUNE] ?? 0, owned = o.bank[COINS] ?? 0;
    const naturesNeeded = Math.max(0, casts - natures);
    const seed = lundailNatureCostRange(0, Math.min(SELF_FUND_SEED_NATURES, naturesNeeded)) + SELF_FUND_SEED_BUFFER_GP;
    const onTrip = SELF_FUND_ALCH_ITEMS.some((it) => (o.bank[it.note] ?? 0) > 0) && (natures > 0 || owned >= seed);
    const naturesHeld = onTrip ? Math.min(casts, natures) : 0;
    const none = { eligible: false, seedCoins: 0, naturesNeeded, naturesHeld, alchPlan: [], rounds: 0, endCoins: 0 };
    const hasStaff = o.fireStaffOwned ?? SELF_FUND_FIRE_STAVES.some((id) => (o.bank[id] ?? 0) > 0);
    if (o.magicXp < xpForLevel(55) || !hasStaff || (!onTrip && naturesNeeded < SELF_FUND_MIN_NATURES)) return none;
    const base = LUNDAIL_SHELF[NATURE_RUNE]!.base;
    let coins = onTrip ? owned : seed;
    let shelfStock = base;
    let remNatures = naturesNeeded;
    let rounds = 0;
    const avail = SELF_FUND_ALCH_ITEMS.map((it) => ({ ...it, left: (o.bank[it.id] ?? 0) + (o.bank[it.note] ?? 0), used: 0 }));
    const cast = (toCast: number): boolean => {
        for (const a of avail) {
            const n = Math.min(toCast, a.left);
            a.left -= n;
            a.used += n;
            coins += n * a.alchGp;
            toCast -= n;
        }
        return toCast === 0;
    };
    let allCast = cast(naturesHeld);
    while (allCast && remNatures > 0 && rounds < 16) {
        const chunk = lundailMaxAffordableNatures(coins, shelfStock, remNatures);
        if (chunk < 1) break;
        coins -= lundailNatureCostRange(base - shelfStock, chunk);
        shelfStock -= chunk;
        remNatures -= chunk;
        allCast = cast(chunk);
        rounds++;
    }
    if (!allCast || remNatures > 0 || coins < o.otherRunesCost) return none;
    return {
        eligible: true,
        seedCoins: onTrip ? Math.min(owned, seed) : seed,
        naturesNeeded,
        naturesHeld,
        alchPlan: avail.filter((a) => a.used > 0).map((a) => ({ id: a.id, name: a.name, count: a.used })),
        rounds,
        endCoins: coins - o.otherRunesCost,
    };
}

// Lundail's runes other than the law (mage_arena.inv magearena_runeshop), by name on the shop. This file holds them, not
// quest/lundail-runes.ts: that one imports the Legends' Quest code, which the market release must not carry.
export const LUNDAIL_RUNES: Readonly<Record<number, RegExp>> = {
    554: /^fire rune$/i, 555: /^water rune$/i, 556: /^air rune$/i, 557: /^earth rune$/i, 558: /^mind rune$/i,
    559: /^body rune$/i, 561: /^nature rune$/i, 562: /^chaos rune$/i, 564: /^cosmic rune$/i, 560: /^death rune$/i,
};
/** RUNES_HELD=<id>:<count>,...: the bank count of each Lundail rune that a later row's teleports need. With it the
 *  trip buys these runes (and NATURES_TO_LEVEL natures) and not the preset runes. */
export function parseRunesHeld(v: string | undefined, alsoSold: readonly number[] = []): Record<number, number> {
    const out: Record<number, number> = {};
    for (const part of (v ?? '').split(',').filter(Boolean)) {
        const [id, count] = part.split(':').map(Number);
        if (!Number.isSafeInteger(id) || (!LUNDAIL_RUNES[id!] && !alsoSold.includes(id!)) || !Number.isSafeInteger(count) || count! < 1) {
            throw Error(`RUNES_HELD=${v}: expected <Lundail rune id>:<count>,...`);
        }
        out[id!] = count!;
    }
    return out;
}

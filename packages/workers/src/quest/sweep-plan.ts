// Pure planning helpers, tables, item catalogs, routing geometry, and bank/shop/skill-training calculators for quest sweep.
import { PASS_ORBS } from './upass-bow';
import type { PackKeepItem } from '../../../core/src/bank-fast';
import { isMeal, mealIds } from '../../../core/src/meals';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { combatLevel, deadly, deadlyTo, loadHunters } from '../../../core/src/danger';
import { ARROWS, BOWS, BUCKET, BURN_SOURCES, COMBINE_SOURCES, IDENTIFY_SOURCES, LOC_SOURCES, MILK, NPC_SOURCES, PICK_SOURCES, TINDERBOX, USE_SOURCES, gatherPlan, killTourOrder, rangedKit, tourCost, type Gather } from '../../../core/src/gather';
import { selectGiantArrows, selectGiantBow } from '../../../core/src/ranged-tiers';
import { sellersByDistance, shopSellers } from '../../../core/src/shop-index';
import { shelfClock } from '../../../core/src/shop-memory';
import { readShopSeenFor, recentStockChance, SHOP_SEEN_MIN_OPENS, SHOP_SEEN_WINDOW_MS, shopReach, shopVisitCost } from '../../../core/src/shop-seen';
import { offlineWaitMs } from '../../../core/src/wait-offline';
import { crossesSea, landmass, locsByDistance, onKaramja, SEA, spawnsByDistance } from '../../../core/src/spawn-index';
import { foodTotalHeal, questFoodDefinitions } from '../../../core/src/sustain';
import { loadTravel, travelAllowed, type Travel } from '../../../core/src/travel';
import { knownBankRecords, knownBankRecordsFor } from '../../../core/src/trip';
import { rsPathLength, type Account, type Leg, type PathLength, type Tile, type Transport, type World } from '../../../core/src/world';
import type { Gear } from '../../../knowledge/src/gear';
import { canWear, loadGear } from '../../../knowledge/src/gear-query';
import { XP_RATE } from '../../../knowledge/src/method-model';
import { loadItems } from '../../../knowledge/src/runtime-catalog';
import { fireMelee, fireRunesFor, withoutFireRunes } from './fire-spells';
import { presetConfig } from './presets';
import { REPO_ROOT, type Pt, type SaveConfig } from './types';
import { BARCRAWL_CARD, BARCRAWL_FULL_COST, SCORPION_CASTS, barcrawlCost, castRunes, type BarcrawlBar } from './barcrawl';
import { spellLevel } from './teleport-runes';
import { antipoisonRequired } from './scorpion-poison';
import { AHOY_FINDS } from './ahoy';
import { MDAUGHTER_FINDS } from './mdaughter';
import { conductorRunes } from './fenk';
import { morttonDoses, morttonDosesNeeded } from './resume';
import { TROLL_MELEE_WEAPONS, trollMeleeWeaponId } from './troll-rocks';

export { BUCKET, gatherPlan, LOC_SOURCES, MILK, SEA, type Gather, type Pt };

export type Item = { id: number; count: number };
export type Walked = { ok: boolean; reason?: string; detail?: string; ticks?: number };

/** The potato, the cabbage and the doogle leaves: no ogre asks for them (passing-stops.ts CHOMPY_SEASONINGS). */
export const CHOMPY_NEVER_ASKED: readonly number[] = [1942, 1965, 1573];

export const BANKS: Array<Tile & { site?: string }> = knownBankRecords();

export const countItems = (rows: readonly Item[], id: number) => {
    let n = 0;
    for (let i = 0; i < rows.length; i++) {
        const r = rows[i]!;
        if (r.id === id) n += r.count;
    }
    return n;
};

export function presetFor(quest: string): SaveConfig & { position: Tile } {
    const p = presetConfig('quest_' + quest);
    if (!p?.position) throw Error(`quest sweep: no preset quest_${quest} with a start tile`);
    const inventory = quest === 'hazeelcult' ? [{ id: 385, count: 4 }] : quest === 'hunt' ? (p.inventory ?? []).filter((i) => i.id !== 1963) : p.inventory;
    return {
        ...p,
        position: { x: p.position.x, z: p.position.z, level: p.position.level ?? 0 },
        ...(inventory ? { inventory } : {}),
        // Juliet starts the quest and gives the message (juliet.rs2), so the way from the bank ends at her door, not at Romeo.
        ...(quest === 'rj' ? { position: { x: 3161, z: 3441, level: 0 } } : {}),
        ...(quest === 'totem' ? { coins: 90, inventory: [...(p.inventory ?? []), { id: 1891, count: 8 }, { id: 1893, count: 1 }, { id: 1895, count: 2 }] } : {}),
        // The Waterfall script spends no coins (scripts/generated/waterfall.ts WATERFALL_PRE_RAFT_REQS: a rope and six
        // air, earth and water runes), and a strict account has 85 coins at this step of the 21-board order. One rope:
        // the rock and the tree keep it (quest_waterfall.rs2:214-259 has no inv_del), and Ned sells each for 15 coins.
        ...(quest === 'waterfall'
            ? { coins: 0, inventory: (inventory ?? []).filter((i, n, all) => i.id !== 954 || all.findIndex((j) => j.id === 954) === n) }
            : {}),
        // Fight Arena spends coins only on the Khali brew, 5 coins (khazard_barman.rs2:31-36); the preset's 20 left a
        // strict account with 10 coins sent to a coin spawn (hosted run 47478349800).
        ...(quest === 'arena' ? { coins: 5 } : {}),
        // Joe drinks one beer before asking for the other two (joe_guard.rs2). Allow two
        // interrupted conversations without leaving Draynor for another supply trip.
        ...(quest === 'prince' ? { inventory: [...(inventory ?? []), { id: 1917, count: 1 }, { id: 1917, count: 1 }] } : {}),
        // Shades of Mort'ton buys ~8 temple sets (~200 gp each) and olive oil (~20 gp); the preset's 30,000 coins
        // exhausts a strict account's bank before adding shop buy coins for vials/tinderbox.
        ...(quest === 'mortton' ? { coins: 4000 } : {}),
        ...(quest === 'chompybird'
            ? { inventory: [...(p.inventory ?? []).filter((i) => !CHOMPY_NEVER_ASKED.includes(i.id)).map((i) => (i.id === 314 ? { id: 314, count: 68 } : i)), { id: 1351, count: 1 }] }
            : {}),
        // Death Plateau accepts both homemade (2064, unsold) and premade Blurberry Special (2028, Blurberry Bar).
        ...(quest === 'death'
            ? { inventory: (p.inventory ?? []).map((i) => (i.id === 2064 ? { ...i, id: 2028 } : i)) }
            : {}),
        // Druidic Ritual has no fight beyond waking two level-19 suits of armour at the prison door (zero hits taken across
        // practice seeds); four meals match Witch's House next door so knights-sword's PACK_KEEP skips Falador West Bank.
        ...(quest === 'druid'
            ? { inventory: [...(inventory ?? []).filter((i) => i.id !== 379), ...Array.from({ length: 4 }, () => ({ id: 379, count: 1 }))] }
            : {}),
    };
}

import {
    COINS, FOOD, isEdible, needs, OPTIONAL, QUEST_ITEMS_AMONG_FOOD, QUEST_OPTIONAL, QUEST_REQUIRED, reservedEdible,
} from './sweep-needs';
export {
    COINS, FOOD, isEdible, needs, OPTIONAL, QUEST_ITEMS_AMONG_FOOD, QUEST_OPTIONAL, QUEST_REQUIRED, reservedEdible,
};

const SCORPION_BARCRAWL = new Map([
    [COINS, BARCRAWL_FULL_COST],
    [563, 3],
    [556, 11],
    [555, 1],
    [554, 1],
]);

// The Barcrawl's coins and teleport runes. `signed`: the bars that the card in the pack names as signed
// (barcrawl.ts readBarcrawlCard); the coins are then the drinks and ships of the bars left (barcrawlCost).
export function scorpionBarcrawlNeeds(
    base: ReadonlyMap<number, number>,
    barcrawlState: number | undefined,
    signed?: ReadonlySet<BarcrawlBar>,
): Map<number, number> {
    const staged = new Map(base);
    if (barcrawlState === 2) return staged;
    for (const [id, n] of SCORPION_BARCRAWL) {
        const count = id === COINS && signed ? barcrawlCost(signed) : n;
        if (count > 0) staged.set(id, (staged.get(id) ?? 0) + count);
    }
    return staged;
}

/**
 * The Varrock Teleports of The Grand Tree (bench: extra:ironman-tree-mm-old against extra:ironman-tree-mm-full). They
 * come before a later row's rune hold (WALK_RESERVE_COUNTS), as the casts of Monkey Madness do (mm-helpers.ts
 * MM_VARROCK_CASTS): 5 laws save more ticks here than 5 Telekinetic Grabs. Every walk still keeps the hold
 * (bench: extra:ironman-tree-mm-held against extra:ironman-tree-mm-held-walk).
 */
export const GRAND_TREE_CASTS = 2;

/**
 * Quests that cast one teleport more than once, with the casts that save ticks: Gertrude's Cat to the boys and back,
 * Romeo & Juliet out of Juliet's room twice and from the church, Fishing Contest to the wood and to the dwarf. The script
 * keeps the set of its last cast (quest-lib keepForQuest), so a pack with one set casts on the longest leg.
 * Practice, with 30 laws and with one: extra:sweep-rj-laws-30, extra:sweep-rj-laws-1, extra:sweep-fluffs-laws-30,
 * extra:sweep-fluffs-laws-1, extra:sweep-fishingcompo-laws-30, extra:sweep-fishingcompo-laws-1.
 */
export const REPEAT_CASTS: Readonly<Record<string, { comp: string; casts: number }>> = {
    fluffs: { comp: 'magic:varrock_teleport', casts: 2 },
    rj: { comp: 'magic:varrock_teleport', casts: 3 },
    fishingcompo: { comp: 'magic:camelot_teleport', casts: 2 },
};

/**
 * Stages optional teleport runes for quests that already teleport when runes are held (Scorpion Catcher post-barcrawl
 * Falador/Camelot legs, Gertrude's Cat, Pirate's Treasure, Murder Mystery, Black Knights' Fortress, Fremennik Trials
 * Lalli -> Poison Salesman Camelot leg), bounded by
 * spendable Law runes (563) and available coins so zero-Law or low-coin runs never stall. A staged rune that the preset
 * also carries in `food` moves out of it, so the two withdrawals do not stack past the spendable laws.
 */
export function stageQuestTeleRunes(
    quest: string,
    magicLevel: number,
    spendableLaws: number,
    coinsOwned: number,
    base: Map<number, number>,
    food?: Map<number, number>,
    stock?: { pack: readonly Item[]; bank: readonly Item[]; reserve: ReadonlyMap<number, number>; gliders?: boolean; melee?: boolean },
): void {
    const repeat = REPEAT_CASTS[quest];
    // The coins pay for missing runes in a shop. Fenkenstrain, the Grand Tree, Holy Grail and the repeat casts take owned runes only.
    const ownedOnly = quest === 'fenk' || quest === 'grandtree' || quest === 'grail' || !!repeat;
    if ((quest !== 'grandtree' && spendableLaws <= 0) || (!ownedOnly && coinsOwned < 500)) return;
    const add = (entries: readonly [number, number][]) => {
        for (const [id, n] of entries) {
            base.set(id, (base.get(id) ?? 0) + n);
            const preset = food?.get(id) ?? 0;
            if (preset > n) food!.set(id, preset - n);
            else if (preset > 0) food!.delete(id);
        }
    };
    const haveLaws = base.get(563) ?? 0;
    const extraLaws = Math.max(0, spendableLaws - haveLaws);

    if (repeat) {
        // Owned runes only, so no shop trip is made for a cast: with none, the preset's one optional set stays in `food`.
        const owned = (id: number) => countItems(stock?.pack ?? [], id) + countItems(stock?.bank ?? [], id) - (base.get(id) ?? 0) - (stock?.reserve.get(id) ?? 0);
        const set = [...castRunes([repeat.comp])];
        const casts = magicLevel < (spellLevel(repeat.comp) ?? 99) ? 0
            : Math.min(repeat.casts, extraLaws, ...set.map(([id, n]) => Math.floor(owned(id) / n)));
        if (casts > 0) add(set.map(([id, n]): [number, number] => [id, n * casts]));
        return;
    }

    if (quest === 'grail') {
        // Lumbridge Teleport lands nearer to the gate of Draynor Manor than Falador Teleport. It takes one owned earth rune.
        if (magicLevel >= (spellLevel('magic:lumbridge_teleport') ?? 99) && countItems(stock?.pack ?? [], 557) + countItems(stock?.bank ?? [], 557) > 0) add([[557, 1]]);
        return;
    }

    if (quest === 'fenk') {
        if (!stock || !base.has(2355)) return;
        const { pack, bank, reserve } = stock;
        const required = new Map(base);
        for (const [id, n] of food ?? []) required.set(id, (required.get(id) ?? 0) + n);
        const available = (id: number) => {
            const owned = countItems(pack, id) + countItems(bank, id) - (reserve.get(id) ?? 0);
            return (id === 563 ? Math.min(owned, spendableLaws) : owned) - (required.get(id) ?? 0);
        };
        const runes = conductorRunes(magicLevel, available, cost => {
            const full = new Map(required);
            for (const [id, n] of cost) full.set(id, (full.get(id) ?? 0) + n);
            const gaps = [...full].map(([id, n]) => ({ id, count: n - countItems(pack, id) })).filter(i => i.count > 0);
            return pack.length + slotsFor(gaps, pack) + QUEST_PICKUP_SLOTS <= 28;
        });
        add([...runes]);
        return;
    }

    if (quest === 'scorpion') {
        // The tour (barcrawl.ts SCORPION_TOUR) replaces the plain order's runes while no bar is signed yet. The laws come
        // from the account. The Magic Guild store sells the elemental runes beside the portal to Thormac's tower.
        const tour = castRunes(SCORPION_CASTS.tour);
        const owned = (id: number) => countItems(stock?.pack ?? [], id) + countItems(stock?.bank ?? [], id) - (stock?.reserve.get(id) ?? 0);
        if (stock?.gliders && haveLaws > 0 && countItems(stock.pack, BARCRAWL_CARD) + countItems(stock.bank, BARCRAWL_CARD) === 0
            && magicLevel >= 45 && spendableLaws >= tour.get(563)!
            && [...tour].every(([id, n]) => id === 563 || owned(id) >= n || magicLevel >= MAGIC_GUILD.magic)) {
            add([...tour].map(([id, n]): [number, number] => [id, Math.max(0, n - (base.get(id) ?? 0))]));
            return;
        }
        if (magicLevel >= 45 && extraLaws >= 3) add([[563, 3], [556, 11], [555, 2]]);
        else if (magicLevel >= 37 && extraLaws >= 2) add([[563, 2], [556, 6], [555, 2]]);
        else if (magicLevel >= 37 && extraLaws >= 1) add([[563, 1], [556, 3], [555, 1]]);
        return;
    }
    if (quest === 'grandtree') {
        // The preset's 250 air are for Fire Bolt. In melee the two returns below own the only
        // air reserve. Let the trip planner price a third cast from the bank to the spirit tree.
        if (stock?.melee) food?.delete(556);
        // Varrock Teleport from Hazelmere and from the shipyard (quest-grandtree.ts). A cast that lacks an owned rune is
        // not staged: the walk is the fallback, never a shop trip. `stock.reserve` holds the chain's exit laws only.
        const owned = (id: number) => countItems(stock?.pack ?? [], id) + countItems(stock?.bank ?? [], id) - (base.get(id) ?? 0) - (stock?.reserve.get(id) ?? 0);
        const casts = magicLevel < 25 ? 0 : Math.min(GRAND_TREE_CASTS, owned(563), owned(554), Math.floor(owned(556) / 3));
        if (casts > 0) add([[563, casts], [556, casts * 3], [554, casts]]);
        return;
    }
    if (quest === 'hunt') {
        if (magicLevel >= 37 && extraLaws >= 2) add([[563, 2], [556, 6], [554, 1], [555, 1]]);
        else if (magicLevel >= 25 && extraLaws >= 1) add([[563, 1], [556, 3], [554, 1]]);
    } else if (quest === 'murder' && magicLevel >= 45 && extraLaws >= 1) {
        add([[563, 1], [556, 5]]);
    } else if (quest === 'blackknight' && magicLevel >= 37 && extraLaws >= 1) {
        const casts = Math.min(2, extraLaws);
        add([[563, casts], [556, casts * 3], [555, casts]]);
    } else if (quest === 'viking' && magicLevel >= 45 && extraLaws >= 1) {
        add([[563, 1], [556, 5]]);
    }
}

export function scorpionEntryRefusal(journal: string, clientVarp: unknown): string | null {
    if (journal === 'complete' || clientVarp === 6) return 'invalid entry: Scorpion Catcher is complete';
    if (journal === 'unknown') return 'invalid entry: Scorpion Catcher journal state unavailable';
    return null;
}

export const WORN_KIT: Record<string, readonly { id: number; required: boolean }[]> = {
    ball: [
        { id: 1059, required: true },
        { id: 1331, required: false },
    ],
    tree: [{ id: 1387, required: true }],
    grandtree: [{ id: 1387, required: true }],
    ikov: [{ id: 861, required: true }],
    druidspirit: [{ id: 552, required: true }],
    fenk: [{ id: 552, required: true }],
    ahoy: [{ id: 552, required: false }],
    desertrescue: [
        { id: 1833, required: true },
        { id: 1835, required: true },
        { id: 1837, required: true },
        { id: 1333, required: false },
    ],
    troll: [{ id: 3105, required: true }],
    trolllove: [{ id: 3105, required: true }],
    eadgar: [{ id: 3105, required: true }],
    hauntedmine: [{ id: 1387, required: true }],
    arena: [{ id: 1387, required: false }],
    chompybird: [{ id: 2866, required: false }],
    misc: [{ id: 3899, required: true }],
};

export type WornKit = readonly { id: number; required: boolean }[];

// The worn kit of a quest. A fire quest fought in melee (fireMelee) wears the account's best melee weapon in place of the
// staff of fire; with no melee weapon owned it wears nothing more.
// The best melee weapon that the account owns (pack, bank, worn) and can wield, for a melee fire quest: the most
// (strength bonus + 64) x (best melee attack bonus + 64) per attack tick (the max hit and the hit chance grow with
// each, knowledge/gear.json). Undefined when it owns none.
let gearById: Map<number, Gear> | undefined;
const MELEE_SKIP = /bow|dart|knife|javelin|thrown|\b(?:staff|battlestaff|flowers)\b/i;
// oneHanded skips a weapon that also takes the shield slot; slash keeps only a weapon that slashes a web (Gear.slashes).
export function fireMeleeWeapon(
    owned: readonly Item[],
    level: (skill: string) => number,
    opts: { oneHanded?: boolean; slash?: boolean } = {},
): number | undefined {
    gearById ??= new Map(loadGear().map((g) => [g.id, g]));
    const levels = { attack: level('Attack'), strength: level('Strength'), defence: level('Defence'), ranged: level('Ranged'), magic: level('Magic'), slayer: level('Slayer') };
    let best: { id: number; score: number } | undefined;
    for (const { id, count } of owned) {
        const g = gearById.get(id);
        if (!g || count <= 0 || g.slot !== 'righthand' || g.staffOnly || MELEE_SKIP.test(g.name) || g.bonuses.rangeAttack > 0) continue;
        if (opts.oneHanded && g.covers.includes('lefthand')) continue;
        if (opts.slash && !g.slashes) continue;
        if (!canWear(g, levels, null)) continue;
        const attack = Math.max(g.bonuses.stabAttack, g.bonuses.slashAttack, g.bonuses.crushAttack);
        const score = ((g.bonuses.strength + 64) * (attack + 64)) / (g.attackRate ?? 4);
        if (!best || score > best.score) best = { id, score };
    }
    return best?.id;
}

// The magic shortbow with iron arrows for the seven kills of Underground Pass (quest-upass.ts fights with the bow when the
// pack holds a stack of iron arrows), when it does more damage in a tick than the best owned melee weapon. Its bridge shot
// takes the same bow, so the shop shortbow stays out. Seven hosted rows used 116 to 137 arrows with the bridge shot (PASS_USED). The
// quest keeps the bow while the pack holds 10 arrows (quest-upass.ts RANGED_ARROWS): that reserve also covers Regicide, 5 at the most.
const PASS_BOW = 861, PASS_ARROW = 884, PASS_SHOTS = 220, PASS_USED = 140, PASS_RESERVE = 10;
// The demons (upass.npc): Defence 77, no bonus against melee or arrows.
const passDamage = (level: number, attack: number, strength: number, rate: number): number => {
    const eff = level + 8, roll = eff * (attack + 64), def = (77 + 9) * 64;
    const hit = roll > def ? 1 - (def + 2) / (2 * (roll + 1)) : roll / (2 * (def + 1));
    return (hit * Math.floor(0.5 + (eff * (strength + 64)) / 640)) / 2 / rate;
};
export function withPassBow(base: ReadonlyMap<number, number>, owned: readonly Item[], level: (skill: string) => number): Map<number, number> {
    const out = new Map(base);
    if (level('Ranged') < 50 || countItems(owned, PASS_BOW) === 0 || countItems(owned, PASS_ARROW) < PASS_USED + PASS_RESERVE) return out;
    gearById ??= new Map(loadGear().map((g) => [g.id, g]));
    const bow = gearById.get(PASS_BOW), arrow = gearById.get(PASS_ARROW);
    if (!bow || !arrow) return out;
    const id = fireMeleeWeapon(owned, level), g = id === undefined ? undefined : gearById.get(id);
    const melee = g ? passDamage(Math.min(level('Attack'), level('Strength')), Math.max(g.bonuses.stabAttack, g.bonuses.slashAttack, g.bonuses.crushAttack), g.bonuses.strength, g.attackRate ?? 4) : 0;
    // Rapid shoots one tick sooner than the rate of the bow.
    if (passDamage(level('Ranged'), bow.bonuses.rangeAttack, arrow.bonuses.rangeStrength, (bow.attackRate ?? 4) - 1) <= melee) return out;
    out.delete(841);
    out.set(PASS_BOW, 1);
    out.set(PASS_ARROW, Math.min(PASS_SHOTS, countItems(owned, PASS_ARROW)));
    return out;
}

/** Whether the item is a weapon that slashes a web (Gear.slashes, from param slashattack_anim; slash_checker.rs2). */
export function slashesWeb(id: number): boolean {
    gearById ??= new Map(loadGear().map((g) => [g.id, g]));
    return gearById.get(id)?.slashes === true;
}

// The melee kills of a gather plan (how 'kill', no kit) wield the best melee weapon that the account owns
// (fireMeleeWeapon). Bare hands at Strength 99 took about 3.5 hits for each Goblin Village goblin (route chain
// 50221659778 seed 7: 53 fights in 724 ticks, nothing worn). Sets `weapon` on each melee kill and returns the weapon
// to take from the bank. Returns undefined when the plan has no melee kill, the account owns no melee weapon, or it
// wears the best one.
export function armMeleeKills(gathers: Gather[], owned: readonly Item[], worn: readonly Item[], level: (skill: string) => number): number | undefined {
    const melee = gathers.filter((g) => g.how === 'kill' && g.kit === undefined);
    if (!melee.length) return undefined;
    const weapon = fireMeleeWeapon([...owned, ...worn], level);
    if (weapon === undefined || countItems(worn, weapon) > 0) return undefined;
    for (const g of melee) g.weapon = weapon;
    return weapon;
}

/** Leaves the weapon of armMeleeKills in the bank when the account wears a melee weapon already: a kit with no slot to spare needs
 *  the slot more. Drops it from `gathers` and `withdraw`, and returns true when it did. */
export function leaveKillWeapon(gathers: Gather[], withdraw: Item[], weapon: number, worn: readonly Item[], level: (skill: string) => number): boolean {
    const at = withdraw.findIndex((w) => w.id === weapon && w.count === 1);
    if (at < 0 || fireMeleeWeapon(worn, level) === undefined) return false;
    withdraw.splice(at, 1);
    for (const g of gathers) if (g.weapon === weapon) delete g.weapon;
    return true;
}

/**
 * The worn items that a bare quest (BARE) takes off after its gathers: the melee weapon that a kill gather wielded
 * (armMeleeKills), unless the quest kit wears it. The Tourist Trap camp guards jail a player who holds a weapon in the
 * right hand (quest_desertrescue.rs2 mercenary_search_equip): a weapon in the pack is safe.
 */
export function bareAfterGathers(quest: string, killWeapon: number | undefined, worn: readonly Item[], kit: readonly { id: number }[]): number[] {
    if (!BARE.has(quest) || killWeapon === undefined) return [];
    if (kit.some((k) => k.id === killWeapon) || countItems(worn, killWeapon) === 0) return [];
    return [killWeapon];
}

export const IKOV_BOWS = [861, 859, 857, 855] as const;
const IKOV_BOW_LEVEL: Record<number, number> = { 861: 50, 859: 50, 857: 40, 855: 40 };
export function ikovBowFor(owned: readonly Item[], ranged: number): number | undefined {
    return IKOV_BOWS.find((id) => ranged >= (IKOV_BOW_LEVEL[id] ?? 40) && countItems(owned, id) > 0);
}
export function withOwnedIkovBow(base: ReadonlyMap<number, number>, owned: readonly Item[], ranged: number): Map<number, number> {
    const out = new Map(base);
    if (!out.has(861) || countItems(owned, 861) > 0) return out;
    const bow = ikovBowFor(owned, ranged);
    if (bow === undefined) return out;
    out.delete(861);
    out.set(bow, 1);
    return out;
}

/** Non-bronze spears accepted by Tamayu after karambwan poisoning (tbwt_tamayu.rs2:110-126, spears.obj:95-295). */
export const TBWT_SPEARS = [1239, 1241, 1243, 1245, 1247] as const;

export function tbwtOwnedSpear(owned: readonly Item[]): number | undefined {
    return TBWT_SPEARS.find((id) => countItems(owned, id) > 0);
}

/**
 * Promote any owned non-bronze spear in pack/bank into Tai Bwo Wannai Trio's required `base` map so `plan`
 * withdraws it, `depositPlan` keeps it, and `quest-tbwt.ts` skips the hobgoblin spear trip. Idempotent across
 * `bankPass` retries (if a stale bank view drops out, re-evaluates from the live pack+bank without stranding a
 * missing spear in `base`).
 */
export function withOwnedTbwtSpear(
    base: ReadonlyMap<number, number>,
    food: ReadonlyMap<number, number>,
    pack: readonly Item[],
    bank: readonly Item[],
): { base: Map<number, number>; food: Map<number, number> } {
    const outBase = new Map(base);
    const outFood = new Map(food);
    const needsSpear = outFood.has(1239) || TBWT_SPEARS.some((id) => outBase.has(id));
    if (!needsSpear) return { base: outBase, food: outFood };
    for (const id of TBWT_SPEARS) outBase.delete(id);
    const owned = tbwtOwnedSpear([...pack, ...bank]);
    if (owned !== undefined) {
        outFood.delete(1239);
        outBase.set(owned, 1);
    } else {
        outFood.set(1239, 1);
    }
    return { base: outBase, food: outFood };
}

const STAFF_OF_FIRE = 1387;
const TBWT_BOW_LEVEL = 40;
const TBWT_ARROWS = 15;

/**
 * What the one monkey (6 Hitpoints) and the jogre bones of Tai Bwo Wannai Trio take from an account that fights the jogres
 * and the hobgoblins in melee. The monkey dodges each melee hit but no arrow (quest_tbwt/scripts/monkey.rs2), so the owned
 * bow kills it. Without a bow, 12 casts of Fire Strike do. The staff of fire gives each fire rune, and the tinderbox burns
 * the bones when no nature rune is owned. No shop of Karamja sells a rune: a rune that the account lacks there ends the
 * sweep with "no seller within 800 tiles". `stock` is the pack and the bank. extra:tbwt-few-runes-mixed has more
 * steel than iron arrows with a plain shortbow. extra:tbwt-few-runes-bow and extra:tbwt-few-runes-strikes cover
 * a single arrow type and a pack without a bow.
 */
export function withTbwtMonkeyKit(base: ReadonlyMap<number, number>, stock: readonly Item[], worn: readonly Item[], ranged: number): Map<number, number> {
    const out = new Map(base);
    const owned = [...stock, ...worn];
    const take = (id: number, count: number) => {
        const n = Math.min(count - countItems(worn, id), countItems(stock, id));
        if (n > 0) out.set(id, n);
    };
    for (const id of [554, 556, 558, 561, STAFF_OF_FIRE, ...BOWS, ...ARROWS]) out.delete(id);
    take(561, 1);
    take(STAFF_OF_FIRE, 1);
    const kit = ranged >= TBWT_BOW_LEVEL ? rangedKit(owned, ranged) : null;
    if (kit) {
        take(kit.bow, 1);
        take(kit.arrows, TBWT_ARROWS);
    } else {
        out.set(558, 12);
        out.set(556, 24);
    }
    const fire = countItems(owned, STAFF_OF_FIRE) > 0 ? 0 : (kit ? 0 : 36) + (out.has(561) ? 4 : 0);
    if (fire) out.set(554, fire);
    return out;
}

export const ikovWornKit = (owned: readonly Item[], ranged: number): WornKit =>
    [{ id: ikovBowFor(owned, ranged) ?? 861, required: true }];

// Quests with a melee fight that wield the account's best one-handed weapon (fireMeleeWeapon). In Dragon Slayer the
// anti-dragon shield takes the other hand. Witch's House and The Tourist Trap wield it in place of the one scimitar that
// their WORN_KIT names.
// In The Fremennik Trials the weapon is for the Draugen (armedStage).
export const ARMED_QUESTS: ReadonlySet<string> = new Set(['dragon', 'ball', 'desertrescue', 'viking']);
/** False for a resumed stage after the fight: Thorvald's ladder refuses a weapon, and Peer has banked it. */
export const armedStage = (quest: string, stage = 0): boolean => ARMED_QUESTS.has(quest) && (quest !== 'viking' || stage <= 4);

export function questWornKit(quest: string, melee: boolean, weapon?: number): WornKit {
    if (ARMED_QUESTS.has(quest)) return [...(WORN_KIT[quest] ?? []).filter((i) => i.required), ...(weapon ? [{ id: weapon, required: true }] : [])];
    if (!melee || !FIRE_QUESTS.has(quest)) return WORN_KIT[quest] ?? [];
    return weapon ? [{ id: weapon, required: true }] : [];
}

// Quests with a melee fight that start with the tool or the staff of an earlier quest in the hand. Priest in Peril is not
// here: its essence leaves no slot for a weapon in the pack.
export const TOOL_HANDED_QUESTS: ReadonlySet<string> = new Set([
    'chompybird', 'druidspirit', 'fenk', 'hazeelcult', 'mortton', 'routequest', 'vampire',
]);
/** The best weapon in place of that tool. The worn items of the other slots stay in the kit. */
export function toolHandedKit(quest: string, weapon?: number): WornKit {
    gearById ??= new Map(loadGear().map((g) => [g.id, g]));
    const kit = (WORN_KIT[quest] ?? []).filter((i) => i.required || gearById!.get(i.id)?.slot !== 'righthand');
    return [...kit, ...(weapon ? [{ id: weapon, required: true }] : [])];
}

export const PRINCE_SAFE_ATTACK_LEVEL = 60;
export const PRINCE_HIGH_ATTACK_BEERS = 3;

export function wornKitPlan(
    quest: string,
    base: ReadOnlyMap<number, number>,
    pack: readonly Item[],
    bank: readonly Item[],
    equipment: readonly Item[],
    kit: WornKit = WORN_KIT[quest] ?? [],
    attackLevel = 99,
) {
    const wear = kit.filter(
        (i) => i.required || countItems(bank, i.id) > 0 || countItems(pack, i.id) > 0 || countItems(equipment, i.id) > 0,
    );
    if ((quest === 'troll' || quest === 'trolllove') && !wear.some((i) => TROLL_MELEE_WEAPONS.some(([id]) => id === i.id))) {
        const ownedWep = trollMeleeWeaponId((id) => countItems(bank, id) + countItems(pack, id) + countItems(equipment, id), attackLevel);
        if (ownedWep !== undefined) wear.push({ id: ownedWep, required: false });
    }
    const need = new Map(base);
    // Regicide crosses the bridge twice. Use any finished supplies before taking
    // the raw items that Koftik's cloth converts on the way through the pass.
    if (quest === 'regicide' && need.has(884)) {
        const raw = need.get(884)!;
        const ready = Math.min(raw, countItems(pack, 2532) + countItems(bank, 2532));
        if (ready > 0) {
            need.set(2532, ready);
            if (ready === raw) need.delete(884);
            else need.set(884, raw - ready);
        }
    }
    // Barbarian Village Longhall holds 3 Beer (1917) ground spawns; asking for 5 guarantees a
    // `spawn depleted` offline relog + 2nd bank/walk trip. At Attack >= 60, Jail Guards (cb 21)
    // cannot interrupt Joe's 3-beer handoff (quest-prince.ts clearGuards/shutJail & cb > 42).
    if (quest === 'prince' && attackLevel >= PRINCE_SAFE_ATTACK_LEVEL && (need.get(1917) ?? 0) > PRINCE_HIGH_ATTACK_BEERS) {
        need.set(1917, PRINCE_HIGH_ATTACK_BEERS);
    }
    for (const i of wear) if (!countItems(equipment, i.id)) need.set(i.id, Math.max(1, need.get(i.id) ?? 0));
    return { need, wear };
}

// The worn stacks (the ammo slot) that the quest needs in the pack beyond what the pack holds: the sweep takes them off
// at the bank before its plan, so the plan buys or withdraws no second stack. Quest scripts count arrows in the pack
// (quest-upass.ts fightArrows, the cloth on an iron arrow), so worn arrows do not count as held until they come off.
// A gift in GIFT_ITEMS comes off too: the bow that shot the monkey of Tai Bwo Wannai Trio is the bow for Astrid.
const GIFT_ITEMS: Readonly<Record<string, readonly number[]>> = { misc: [841] };
export function wornStacksToPack(need: ReadonlyMap<number, number>, pack: readonly Item[], equipment: readonly Item[], quest = ''): number[] {
    const out: number[] = [];
    for (const [id, n] of need) if ((STACKS.has(id) || GIFT_ITEMS[quest]?.includes(id)) && countItems(pack, id) < n && countItems(equipment, id) > 0) out.push(id);
    return out;
}

// Takes the worn stacks off. Unequipping needs no bank: an open bank closes first and opens again after, and a pass
// planned from the bank view (no bank in reach) opens none.
export async function takeOffWornStacks(
    ids: readonly number[],
    io: { bankOpen: () => boolean; closeBank: () => Promise<void>; unequip: (id: number) => Promise<void>; openBank: () => Promise<boolean> },
): Promise<string | null> {
    if (!ids.length) return null;
    const wasOpen = io.bankOpen();
    if (wasOpen) await io.closeBank();
    for (const id of ids) await io.unequip(id);
    if (wasOpen && !(await io.openBank())) return 'bank did not reopen after the worn stacks came off';
    return null;
}
type ReadOnlyMap<K, V> = ReadonlyMap<K, V>;

export function plan(need: ReadonlyMap<number, number>, pack: readonly Item[], bank: readonly Item[]) {
    const withdraw: Item[] = [];
    const missing: Item[] = [];
    for (const [id, n] of need) {
        const lack = n - countItems(pack, id);
        if (lack <= 0) continue;
        const take = Math.min(lack, countItems(bank, id));
        if (take > 0) withdraw.push({ id, count: take });
        if (take < lack) missing.push({ id, count: lack - take });
    }
    return { withdraw, missing };
}

// A kill gather can equip a weapon the script needs worn. Credit only that exact kit item.
export function missingAfterGather(need: ReadonlyMap<number, number>, pack: readonly Item[], worn: readonly Item[], kit: WornKit, killWeapon?: number, earlyWeapon?: number, wornEarly: readonly number[] = []) {
    // A bank pass with no free slot wears a weapon of the kit at once (sweep.ts earlyWeapon), so it is not in the pack.
    // So is a kit item put on before the bulk gathers (`wornEarly`).
    const equipped = worn.filter(i => (i.id === killWeapon || i.id === earlyWeapon || wornEarly.includes(i.id)) && kit.some(k => k.id === i.id));
    return plan(need, [...pack, ...equipped], []).missing;
}

export function mealPlan(
    food: ReadonlyMap<number, number>,
    pack: readonly Item[],
    bank: readonly Item[],
    questWithdraw: readonly Item[] = [],
    need: ReadonlyMap<number, number> = new Map(),
): Item[] {
    const want = new Map<number, number>();
    const stock: Item[] = [];
    for (const [id, n] of food) {
        want.set(id, n + (need.get(id) ?? 0));
        stock.push({ id, count: Math.max(0, countItems(bank, id) - countItems(questWithdraw, id)) });
    }
    const exact = plan(want, questWithdraw.length ? [...pack, ...questWithdraw] : pack, stock);
    const withdraw = [...exact.withdraw];
    let left = 0;
    for (let i = 0; i < exact.missing.length; i++) {
        const m = exact.missing[i]!;
        if (isMeal(m.id)) left += m.count;
    }
    for (const id of mealIds()) {
        if (!food.has(id)) {
            const spare = countItems(pack, id) - (need.get(id) ?? 0);
            if (spare > 0) left -= spare;
        }
    }
    for (const id of mealIds()) {
        if (left <= 0) break;
        if (food.has(id)) continue;
        const take = Math.min(left, countItems(bank, id) - countItems(questWithdraw, id));
        if (take > 0) {
            withdraw.push({ id, count: take });
            left -= take;
        }
    }
    return withdraw;
}

// Quests with no fight and no damage on the quest path. The preset's meals are optional, so a short meal count alone
// does not send the sweep to a bank (the walks have their own harm check, walk/goto.ts routeHarm, which stages food for
// a dangerous route). Each script has no attack or kill call and no QUEST_FIGHT_DAMAGE row:
// - sheep: the shears, the pen and Fred.
// - doric: Doric's house north of Falador, the ore hand-in.
// - imp: Wizard Mizgog in the Wizards' Tower, the bead hand-in (strict-imp-beads.ts kills the imps before the sweep).
// - rj: Romeo, Juliet, Father Lawrence and the Apothecary in Varrock.
// - elena: Plague City, East and West Ardougne, the sewer under Edmond's house and Elena's cell (Edmond and Elena are
//   the only NPCs below ground, knowledge/npcs.json).
// Quests with a script fight, a hit or a hostile area stay out: drunkmonk (thieves, hobgoblins and ogres hunt in the
// thieves' den, danger loadHunters), arrav (the weaponsmaster kill), priest (the skeleton
// at the coffin), squire (the Asgarnian Ice Dungeon), druid (the suits of armour at the prison door), mortton (the
// shades), itgronigen (the goblin keep under the observatory), barcrawl (drinks that hit, damage_self in the bartender
// scripts). cog, fluffs, gobdip, junglepotion, seaslug and elemental are not checked against a live log, so they stay
// out too.
export const NO_FIGHT_QUESTS: ReadonlySet<string> = new Set(['sheep', 'doric', 'imp', 'rj', 'elena']);

/** Quests that an account with 99 hitpoints ends with 81 or more and no meal eaten (6 practice runs each: hosted runs
 *  51787805757, 51788225798 and 51788850901). Demon Slayer stays out: Delrith left 63. */
const LIGHT_DAMAGE_QUESTS: ReadonlySet<string> = new Set(['cog', 'prince', 'totem', 'hazeelcult', 'drunkmonk', 'sheepherder', 'fluffs', 'hunt', 'vampire']);

/** Whether missing meals alone send the sweep to no bank: the bank trip for two salmon before Monk's Friend took 90 ticks.
 *  A start more than 120 tiles away keeps the trip, because the bank pass plans the teleport there. */
export function mealsOptional(quest: string, maxHp: number, hp: number, tilesToStart: number): boolean {
    return NO_FIGHT_QUESTS.has(quest) || (LIGHT_DAMAGE_QUESTS.has(quest) && maxHp >= 90 && hp >= 80 && tilesToStart <= 120);
}

/** Whether the pack holds too little of the food plan. With `noMeals` only the non-meal rows (potions) count. */
export function foodShort(
    food: ReadonlyMap<number, number>,
    pack: readonly Item[],
    need: ReadonlyMap<number, number> = new Map(),
    noMeals = false,
): boolean {
    let meals = 0;
    let nonMeals: Map<number, number> | undefined;
    for (const [id, c] of food) {
        if (isMeal(id)) {
            meals += c;
        } else {
            nonMeals ??= new Map();
            nonMeals.set(id, c);
        }
    }
    let held = 0;
    for (const id of mealIds()) {
        const s = countItems(pack, id) - (need.get(id) ?? 0);
        if (s > 0) held += s;
    }
    return (!noMeals && held < meals) || (!!nonMeals && plan(nonMeals, pack, []).missing.length > 0);
}

// A tool that a gather uses and keeps (including the melee weapon selected for a kill) and that the quest
// also needs is one item for both: the plan wants the larger count. A consumed tool (runes, arrows, the bucket that milk
// fills) adds to the quest's need.
const REUSED_TOOL_IDS: ReadonlySet<number> = new Set([946, 2347, 1755, 590]);
export const reusedTool = (id: number) => PICKAXE_LEVEL[id] !== undefined || AXE_LEVEL[id] !== undefined || REUSED_TOOL_IDS.has(id);
export function toolPlan(
    tools: readonly Item[],
    need: ReadonlyMap<number, number>,
    pack: readonly Item[],
    worn: readonly Item[],
    bank: readonly Item[],
    questWithdraw: readonly Item[],
    killWeapon?: number,
) {
    const want = new Map(tools.map((t) => [t.id, t.id === killWeapon || reusedTool(t.id) ? Math.max(t.count, need.get(t.id) ?? 0) : t.count + (need.get(t.id) ?? 0)]));
    const taken = (id: number) => countItems(questWithdraw, id);
    return plan(
        want,
        [...pack, ...questWithdraw, ...worn],
        bank.map((i) => ({ id: i.id, count: i.count - taken(i.id) })).filter((i) => i.count > 0),
    );
}

// A lit light source and the unlit one that a tinderbox lights: the light_source_unlit objs and their `product` param
// (quest_arthur.obj unlit_candle, unlit_black_candle; firemaking.obj torch_unlit; the oil lamp, the candle lanterns, the oil lantern and the bullseye lantern). The tinderbox's opheldu with one
// swaps it for its product (skill_firemaking/scripts/firemaking.rs2:26, light_source.rs2 ignite_light_source), and the
// tinderbox stays. No shop sells a lit one; candle shops sell the unlit candle.
export const LIGHT_SOURCES: Readonly<Record<number, number>> = {
    33: 36, 32: 38, 594: 596, 4524: 4522, 4531: 4529, 4534: 4532, 4539: 4537, 4550: 4548,
};
export const ZOMBIEQUEEN_LIGHTS: readonly number[] = [33, 32, 594];

/**
 * Shilo Village's fissure accepts lit_candle (33), lit_black_candle (32) or torch_lit (594)
 * (quest_zombiequeen.rs2:474). Reuse an owned lit source or an owned unlit torch/black candle
 * (with a tinderbox and no unlit candle) instead of detouring for a Varrock lit candle spawn.
 */
export function zombiequeenLightNeeds(need: ReadonlyMap<number, number>, pack: readonly Item[], bank: readonly Item[]): Map<number, number> {
    const out = new Map(need);
    const want = out.get(33);
    if (!want) return out;
    const owned = (id: number) => countItems(pack, id) + countItems(bank, id);
    if (owned(33) > 0) return out;
    const alt = owned(32) > 0 ? 32
        : owned(594) > 0 ? 594
        : owned(TINDERBOX) > 0 && owned(36) === 0
            ? (owned(596) > 0 ? 594 : owned(38) > 0 ? 32 : undefined)
            : undefined;
    if (alt === undefined) return out;
    out.delete(33);
    out.set(alt, (out.get(alt) ?? 0) + want);
    return out;
}
export type LightStep = { lit: number; unlit: number; count: number };

// The lit light sources that the sweep lights at the bank: the count of each that the quest pack needs beyond the
// pack and the bank, up to the unlit ones that the pack and the bank hold beyond the pack's own need. It needs a
// tinderbox in the pack or the bank. A short light source with no unlit one goes to the gather plan (a lit candle
// lies in the Ardougne monastery, maps/m40_50.jm2, nearer the Ardougne banks than any candle shop).
export function lightPlan(need: ReadonlyMap<number, number>, pack: readonly Item[], bank: readonly Item[]): LightStep[] {
    const owned = (id: number) => countItems(pack, id) + countItems(bank, id);
    if (owned(TINDERBOX) === 0) return [];
    const out: LightStep[] = [];
    for (const [key, unlit] of Object.entries(LIGHT_SOURCES)) {
        const lit = Number(key);
        const short = (need.get(lit) ?? 0) - owned(lit);
        const count = Math.min(short, owned(unlit) - (need.get(unlit) ?? 0));
        if (count > 0) out.push({ lit, unlit, count });
    }
    return out;
}

// An empty container and the filled one whose Empty click (opheld4, skill_herblore/scripts/emptying/empty_vial.rs2) leaves it
// in the same slot.
export const EMPTIED_SOURCES: Readonly<Record<number, number>> = { 229: 227 };
export const EMPTY_OPTION = 4;
export type EmptyStep = { id: number; from: number; count: number };
/**
 * The empty vials that a quest pack takes out of owned vials of water, and the pack with those vials of water in their
 * place. It takes only the vials of water that the pack does not need itself. Jatix's vial shelf in Taverley reads 0 or 1
 * on most live opens, and one click makes the vial with no shop (bench case extra:dig-sweep-vial-emptied).
 */
export function emptySteps(need: ReadonlyMap<number, number>, pack: readonly Item[], bank: readonly Item[]): { steps: EmptyStep[]; need: Map<number, number> } {
    const owned = (id: number) => countItems(pack, id) + countItems(bank, id);
    const steps: EmptyStep[] = [], out = new Map(need);
    for (const [key, from] of Object.entries(EMPTIED_SOURCES)) {
        const id = Number(key), want = need.get(id) ?? 0, own = need.get(from) ?? 0;
        const count = Math.min(want - owned(id), owned(from) - own);
        if (count <= 0) continue;
        steps.push({ id, from, count });
        if (want > count) out.set(id, want - count); else out.delete(id);
        out.set(from, own + count);
    }
    return { steps, need: out };
}

/**
 * The gather plan after a gather failed: an item that `why` names as a floor item with none taken goes to the shops when a
 * seller stocks it. Live HaggisNew plan-26-dig-site: three empty looks at Jatix priced his shelf at Infinity, both vial
 * spawns had no route, and the second plan named the same spawns.
 */
export function shopFailedSpawns<P extends { gathers: Gather[]; still: Item[] }>(plan: P, why: string, sold: (id: number) => boolean): P {
    const failed = Number(/gathered 0 of \d+ item (\d+) \(spawn\)/.exec(why)?.[1] ?? NaN);
    const moved = plan.gathers.filter((g) => g.id === failed && g.how === 'spawn' && sold(g.id));
    if (!moved.length) return plan;
    return { ...plan, gathers: plan.gathers.filter((g) => !moved.includes(g)), still: [...plan.still, ...moved.map((g) => ({ id: g.id, count: g.count }))] };
}

export const QUEST_KEEP: Record<string, number[]> = {
    runemysteries: [1438, 290, 291],
    totem: [1858, 1857],
    murder: [
        1796, 1797, 1798, 1799, 1800, 1801, 1802, 1803, 1804, 1805, 1806, 1807, 1808, 1809, 1810, 1811, 1812, 1813, 1814,
        1815, 1816, 1817, 1818, 1819, 1820, 1821, 1822,
    ],
    sheepherder: [278, 279, 284, 285, 280, 281, 282, 283],
    hunt: [431, 432, 433],
    druidspirit: [2952],
    fenk: [4183, 4184, 4185, 4186, 4187, 4188, 4189, 4190, 4191, 4192, 4193, 4194, 4195, 4196, 4197, 4198, 4199, 4200, 4201],
    ahoy: [...AHOY_FINDS],
    mdaughter: [...MDAUGHTER_FINDS],
    routequest: [2957, 2958],
    hauntedmine: [2958], // A filled druid pouch protects the staged food on the swamp crossing.
    zanaris: [771, 772],
    tbwt: [3125, 3127],
};

export const STURDY = 90;
export const STURDY_MEALS = 10;
export const STURDY_OPTIONAL: Record<string, number[]> = { zanaris: [2434] };
export const PRAYER_USED: Record<string, number> = { tree: 64, grandtree: 47, arena: 7 };
export const PRAYER_MARGIN = 15;
export const PRAYER_POTIONS = [2434, 139, 141, 143];
export const ANTIPOISONS = [2448, 181, 183, 185, 175, 177, 179];
export const CREST_ANTIPOISONS = [2446, 175, 177, 179] as const;

// Scorpion Catcher's antipoison. quest-scorpion.ts requires a dose below Hitpoints 90 (antipoisonRequired): the sweep then
// takes an owned dose or buys Antipoison(3) at Jiminua (432 coins and a Karamja round trip). At Hitpoints 90 or more the
// dose is optional: an owned dose goes in the pack and none is bought (live HaggisIron, Hitpoints 99, paid 432 coins
// and both Karamja fares for a dose and then ran out of coins at the Dragon Inn).
export function scorpionAntipoisonNeeds(
    base: ReadonlyMap<number, number>,
    pack: readonly Item[],
    bank: readonly Item[],
    hitpoints = 1,
): Map<number, number> {
    const need = new Map(base);
    const doses = [...ANTIPOISONS, 2446];
    for (const id of doses) need.delete(id);
    const owned = (rows: readonly Item[]) => doses.find((id) => countItems(rows, id) > 0);
    const dose = owned(pack) ?? owned(bank);
    if (dose !== undefined) need.set(dose, 1);
    else if (antipoisonRequired(hitpoints)) need.set(175, 1);
    return need;
}

// The Dig Site's level-1 dig kit: leather gloves and leather boots, worn, let the trowel dig level-1 soil, which gives a
// cut opal 1 dig in 12 (area_digsite.rs2 dig_level_1_site, level_1_dig_loot_table). quest-dig.ts then pans only for rock
// sample 2. Without the kit it pans for the opal too: 3 in 40 a pan gives an uncut opal and a cut at Crafting 1 crushes
// half (live HaggisIron panned 114 times, 1,066 ticks, 3 opals crushed). An owned pair goes in the pack; none is bought.
export const DIG_OPAL_KIT = [1059, 1061] as const;
export function digOpalKitNeeds(
    base: ReadonlyMap<number, number>,
    pack: readonly Item[],
    bank: readonly Item[],
    worn: readonly Item[] = [],
): Map<number, number> {
    const need = new Map(base);
    const owned = (id: number) => countItems(pack, id) + countItems(bank, id) + countItems(worn, id) > 0;
    if (DIG_OPAL_KIT.every(owned)) {
        for (const id of DIG_OPAL_KIT) if (countItems(worn, id) === 0) need.set(id, 1);
    }
    return need;
}

// The Knight's Sword gives Thurgo a redberry pie (2325). quest-squire.ts makes and cooks it on its walk to Thurgo
// (bakePie): Wydin, the only redberry seller (port_sarim.inv, 1 in stock, 1 more each 100 ticks), stands beside the Port
// Sarim range, so a burn there (21% at Cooking 30, cooking_generic_redberry_pie) costs a short walk to his shop. The
// sweep stages only what the walk to Reldo passes: a bucket of water and the pie dish of the Varrock palace, and coins
// for Wydin. A sweep that also stages the redberries walks Falador -> Port Sarim -> Varrock -> Port Sarim. An owned
// cooked or uncooked pie stays the need. Without a bank view (null) the pie stays the need until the bank is read.
export const SQUIRE_PIE = 2325, SQUIRE_RAW_PIE = 2321;
const SQUIRE_WATER = 1929, SQUIRE_DISH = 2313, SQUIRE_WYDIN_ITEMS = [1951, 1933];
// Redberries 3 and flour 10, for the first pie and three remakes.
const SQUIRE_WYDIN_COINS = 52;
export function squirePieNeeds(base: ReadonlyMap<number, number>, pack: readonly Item[], bank: readonly Item[] | null): Map<number, number> {
    const need = new Map(base);
    const owned = (id: number) => countItems(pack, id) + countItems(bank ?? [], id);
    const pies = need.get(SQUIRE_PIE) ?? 0;
    if (pies === 0 || owned(SQUIRE_PIE) >= pies) return need;
    const raw = owned(SQUIRE_RAW_PIE) >= pies;
    if (!raw && !bank) return need;
    need.delete(SQUIRE_PIE);
    if (raw) {
        need.set(SQUIRE_RAW_PIE, pies);
        return need;
    }
    for (const id of [SQUIRE_WATER, SQUIRE_DISH, ...SQUIRE_WYDIN_ITEMS.filter((i) => owned(i) > 0)]) need.set(id, Math.max(need.get(id) ?? 0, 1));
    need.set(COINS, (need.get(COINS) ?? 0) + SQUIRE_WYDIN_COINS);
    return need;
}

/** In Search of the Myreque with a silver sickle in place of a lost blessed one: the quest blesses it in the grotto. */
export function myrequeSickleNeeds(base: ReadonlyMap<number, number>, pack: readonly Item[], bank: readonly Item[]): Map<number, number> {
    const need = new Map(base), owned = (id: number) => countItems(pack, id) + countItems(bank, id) > 0;
    if (need.has(2963) && !owned(2963) && owned(2961)) {
        need.delete(2963);
        need.set(2961, 1);
    }
    return need;
}

// Family Crest needs 2 regular antipoisons (one given to Johnathon, one drunk at Chronozon); superantipoison is refused.
// Johnathon has his from journal stage 10.
export function crestAntipoisonNeeds(
    base: ReadonlyMap<number, number>,
    pack: readonly Item[],
    bank: readonly Item[],
    stage = 0,
): Map<number, number> {
    const need = new Map(base);
    for (const id of CREST_ANTIPOISONS) need.delete(id);
    let left = stage >= 10 ? 1 : 2;
    for (const id of CREST_ANTIPOISONS) {
        if (left <= 0) break;
        const owned = countItems(pack, id) + countItems(bank, id);
        const take = Math.min(left, owned);
        if (take > 0) {
            need.set(id, (need.get(id) ?? 0) + take);
            left -= take;
        }
    }
    if (left > 0) need.set(175, (need.get(175) ?? 0) + left);
    return need;
}

// Shades of Mort'ton's vials of water (227) are a find too: live vial shelves read 0 on most visits, and quest-mortton.ts
// fills empty vials from the spawns in Herbi Flax's house at the Mort'ton sink. A banked vial is still withdrawn.
export const QUEST_FINDS: Record<string, readonly number[]> = { dig: [1609, 973], mm: [3183], druidspirit: [2952], mortton: [3410, 227, 253], routequest: [2958], seaslug: [596], elemental: [1733, 1741], chompybird: [2862, 2859, 2866], tbwt: [3142, 3125, 3162, 3159, 1712, 561, 1239] };
/** The finds go from the needs to the optional items. One that a resumed stage asks for (`asked`, QuestResume.extra) is gone from its place: it stays a need of that count. */
export function optionalFinds(base: Map<number, number>, food: Map<number, number>, finds: readonly number[], asked: readonly { readonly id: number; readonly count: number }[]): void {
    for (const id of finds) {
        const gone = asked.find((i) => i.id === id);
        if (gone) base.set(id, gone.count);
        else if (base.has(id)) {
            food.set(id, (food.get(id) ?? 0) + base.get(id)!);
            base.delete(id);
        }
    }
}
// The prayer points that the fire quests' fights use in melee (fireMelee) under Protect from Melee, the most of seeds
// 7, 8, 9 at Prayer 47 (hosted runs 47445321395 and 47445870270, extra:ironman-*-melee): Tree Gnome Village 47 to 42,
// Fight Arena 47 to 35, The Grand Tree 47 to 42. No run drank a prayer potion.
// Monkey Madness: the most used between the gorilla statue stops (start to the second jail, quest-mm.ts prayAtStatue),
// with the atoll's protect prayers flicked: 47 to 21 (practice seed 7).
export const PRAYER_USED_MELEE: Record<string, number> = { tree: 5, grandtree: 5, arena: 12, mm: 26 };
export const prayerCovers = (quest: string, prayer: number, melee = false, guard = false) => {
    if (guard && (quest === 'zanaris' || quest === 'tbwt')) return prayer >= 43;
    const used = (melee ? PRAYER_USED_MELEE[quest] : undefined) ?? PRAYER_USED[quest];
    return used !== undefined && prayer >= used + PRAYER_MARGIN;
};
// The prayer potions a quest's sweep stages for an account at this base Prayer level: the preset's count, or 0 when the
// level covers the fights (prayerCovers). No shop sells them, so a planner gives the quest to an account that holds
// this many in its bank, or supplies them first; the sweep otherwise fails at the bank with "missing 2434:<n>".
export const prayerPotionDemand = (quest: string, prayer: number): number => {
    if (PRAYER_USED[quest] === undefined || prayerCovers(quest, prayer)) return 0;
    const need = needs(presetFor(quest));
    return PRAYER_POTIONS.reduce((n, id) => n + (need.get(id) ?? 0), 0);
};
// The hitpoints that a quest script's own fight costs a live account (the presets are all 99 in rune armour and carry
// 0 to 2 meals): Biohazard's sick mourner took 54 from a 31-hitpoint account in melee, the Paterdomus Temple guardian
// killed an 18-hitpoint account. The sweep stages the meals that cover the cost beyond half the base hitpoints, and
// fails at the bank when the bank and the pack hold fewer. Dragon Slayer: Elvarg's breath gets past the anti-dragon shield
// (10 at most, elvarg.rs2 elvarg_max_hit) and the maze's Melzar casts; a strict Hitpoints-99 account with no food took
// 55 at seed 9 and died at seeds 7 and 8 after 101 (hosted run 47518800157). Shilo Village (zombiequeen) has no fight
// that costs much, but its agility falls do: route chain 50291468678 seed 7 fell 6 times (69 Hitpoints) and stopped at 30
// of 99 with no food. Its entry is the worst run plus 20.
export const QUEST_FIGHT_DAMAGE: Record<string, number> = { biohazard: 80, priestperil: 60, dragon: 130, hauntedmine: 155, zombiequeen: 89 };
export const MEAL_HEAL = 12;
// The Hitpoints level from which a quest's pack brings no meal. Nature Spirit and In Search of the Myreque cross Mort
// Myre Swamp, where ghasts rot carried meals or take 1 to 3 Hitpoints from an account with none (ghast.rs2).
export const MEAL_FREE_HITPOINTS: Readonly<Record<string, number>> = { druidspirit: 90, routequest: 90 };
function mealHealTotal(items: readonly Item[], need: ReadonlyMap<number, number> = new Map()): number {
    let total = 0;
    for (const id of mealIds()) {
        const usable = Math.max(0, countItems(items, id) - (need.get(id) ?? 0));
        if (usable > 0) total += usable * Math.max(1, foodTotalHeal(id) ?? 4);
    }
    return total;
}

/** The meals beside the heal of the plan, when the account owns them. A fall from the ledge took 32 Hitpoints after 86 of the
 *  undead, and the account left at 25 with no meal (hosted run 52670562783 seed 8). */
const SHILO_SPARE_MEALS = 2;
/** Two more below this Hitpoints level: a bridge fall costs 30% of the level, and accounts of level 49 to 53 lost the quest with
 *  10 meals on seeds 7 and 9 to 12 of hosted runs 52922215460 and 52922223240. */
const SHILO_LOW_HITPOINTS = 70;
export function zombiequeenMealCap(
    hitpoints: number,
    pack: readonly Item[] = [],
    bank: readonly Item[] = [],
    food: ReadonlyMap<number, number> = new Map([[385, 14]]),
    need: ReadonlyMap<number, number> = new Map(),
    questWithdraw: readonly Item[] = [],
): number {
    const heal = Math.max(0, (QUEST_FIGHT_DAMAGE.zombiequeen ?? 0) - Math.floor(hitpoints / 2));
    const minMeals = fightMeals('zombiequeen', hitpoints);
    const breadCap = Math.max(minMeals, Math.ceil(heal / Math.max(1, foodTotalHeal(BREAD) ?? 4)));
    const mealEntries = [...food].filter(([id]) => isMeal(id));
    if (!mealEntries.length) return breadCap;
    const owned = (cap: number) => Math.min(cap, mealIds().reduce((n, id) => n + Math.max(0, countItems(pack, id) + countItems(bank, id) - countItems(questWithdraw, id) - (need.get(id) ?? 0)), 0));
    for (let cap = minMeals; cap <= breadCap; cap++) {
        const probe = new Map<number, number>(mealEntries.map(([id, count]) => [id, Math.min(count, cap)]));
        const withdrawn = mealPlan(probe, pack, bank, questWithdraw, need);
        const carried = fullFightWithdrawal(minMeals, probe, withdrawn, need) ? withdrawn : [...pack, ...withdrawn];
        if (mealHealTotal(carried, need) >= heal) return Math.max(cap, Math.min(breadCap, owned(cap + SHILO_SPARE_MEALS + (hitpoints < SHILO_LOW_HITPOINTS ? 2 : 0))));
    }
    return breadCap;
}
export function dropSpareMeals(
    food: Map<number, number>,
    quest: string,
    hitpoints: number,
    pack: readonly Item[] = [],
    bank: readonly Item[] = [],
    need: ReadonlyMap<number, number> = new Map(),
    questWithdraw: readonly Item[] = [],
): void {
    if (hitpoints >= (MEAL_FREE_HITPOINTS[quest] ?? Infinity)) for (const id of mealIds()) food.delete(id);
    // Shilo needs three empty slots at the dolmen for the pommel, crystal and notes.
    // The first search spends the free paper even when the notes do not fit
    // (quest_zombiequeen.rs2, oploc2 zqdolmen). Reserve enough meals even for bread.
    if (quest === 'zombiequeen') {
        const cap = zombiequeenMealCap(hitpoints, pack, bank, food, need, questWithdraw);
        for (const id of mealIds()) if ((food.get(id) ?? 0) > cap) food.set(id, cap);
    }
}

// Leave room for Oziach's key and the maze drops. Collect the rest beside Ned
// after spending the door, ship and map inputs.
export const DRAGON_CAKES = 15;
export const DRAGON_CAKE_RESERVE = DRAGON_CAKES - 9;
// Premade Gianne meals use consume_effect_stat with no action delay. Each cake bite
// adds three ticks to action_delay (consume.rs2). The quest eater scans in slot order.
export const DRAGON_GNOME_MEALS = [2229, 2231, 2233, 2235, 2219, 2221, 2223, 2225, 2227];

/**
 * Dragon Slayer from Melzar's maze on: true when Wormbrain and the ship come before the Duke. Port Sarim is a short walk
 * from the maze, and the Lumbridge Teleport to the Duke then lies on the way to Ned in Draynor. The Duke first walks
 * Lumbridge to Port Sarim and back to Draynor. A bot far from the maze (its map piece came from an earlier run), or still
 * in the maze cellar, casts to the Duke first. With no teleport the ship is first from everywhere.
 */
export function dragonShipFirst(at: { x: number; z: number } | null, sails: boolean, lumbridgeTeleport: boolean): boolean {
    if (!sails) return false;
    if (!lumbridgeTeleport) return true;
    return !!at && Math.abs(at.x - 2935) <= 40 && Math.abs(at.z - 3250) <= 40;
}

/**
 * A surface tile of Crandor: x 2814 to 2864, z 3232 to 3310 (a flood fill of the map files from the crash tile). Karamja ends at z 3206.
 * The way from the crash to the hole goes round the north, 68 tiles from the crash.
 */
export const onCrandor = (at: { x: number; z: number }): boolean => at.x >= 2814 && at.x <= 2864 && at.z >= 3225 && at.z <= 3310;

/**
 * Elvarg's fight starts with 210 effective Hitpoints and some prayer. A character that a lost connection left in the lair
 * needs 120 and no prayer: with the shield she hits at most 10, one attack in 4 ticks, and the way back costs a new ship.
 */
export const elvargEntryShort = (o: { inLair: boolean; effective: number; prayer: number }): boolean =>
    o.inLair ? o.effective < 120 : o.effective < 210 || o.prayer <= 0;

// Elvarg's AP -> OP roll requires lineofwalk(npc_coord, coord) from the SW corner.
// The skull at 2848,9634 blocks that ray to 2849,9634 despite valid melee contact.
export function elvargApproach(
    npc: { x?: number; z?: number; tileX?: number; tileZ?: number } | undefined,
    player: { worldX: number; worldZ: number } | undefined,
) {
    if (!npc || !player || (npc.tileX ?? npc.x) !== 2847 || (npc.tileZ ?? npc.z) !== 9635) return null;
    if (player.worldX === 2847 && player.worldZ === 9634) return null;
    return { x: 2847, z: 9634 };
}

/**
 * The step away from the skull when the fight put the player behind it. An attack click on a moving Elvarg can end there,
 * and she then breathes fire at each attack: 222 ticks and 14 meals with no kill (hosted run 52316475864 seed 10). The
 * skull blocks her walk line to 2849,9634 from 2847,9635 and from 2848,9635 (52320392300 seed 203), and the next tile
 * east is a clear contact for both.
 */
export function elvargBlocked(npc: Parameters<typeof elvargApproach>[0], player: Parameters<typeof elvargApproach>[1]) {
    const x = npc?.tileX ?? npc?.x, z = npc?.tileZ ?? npc?.z;
    return player?.worldX === 2849 && player.worldZ === 9634 && z === 9635 && (x === 2847 || x === 2848) ? { x: 2850, z: 9634 } : null;
}

// Cooked fish, best heal first (shark 20 .. salmon 9, trout 7). In the Ironman `next` order Dragon Slayer comes after
// fish-3t-shilo and cook-catherby, which bank about 510 cooked trout and salmon from the Catherby range, or about 265 from
// the river fires (extra:fish-cook-shilo-fire); two of five are salmon.
// The Draynor repack fills the slots that no gnome meal or cake takes with them.
export const DRAGON_FISH = [385, 373, 379, 365, 361, 329, 333];
// The fish that make the baker's stall cakes unnecessary: 22 fish that heal 9 or more fill the 22 slots the Draynor
// repack has (live DRAGON_SAIL: 22 meals) to 99 + 198 = 297 effective Hitpoints, above the 260 sailing floor of
// quest-dragon.ts. Live Elvarg and Melzar took 66 and 71 (PRAYER_GUARD taken, IronKilt and HaggisIron).
export const DRAGON_STALL_SKIP_FISH = DRAGON_FISH.filter(id => id !== 333);
export const DRAGON_STALL_SKIP_MIN = 22;

/** The two pack slots that the Crandor planks take (passing-stops.ts crandorPlankStop). */
const CRANDOR_SLOTS = 2;
/** The meals that the player eats on the walk to the ship: they fill the two slots of the Crandor planks until then, and a meal costs no tick of a walk. */
export const dragonWalkMeals = (missingHp: number, heal: number): number => heal > 0 ? Math.min(CRANDOR_SLOTS, Math.floor(Math.max(0, missingHp) / heal)) : 0;
/** What the Draynor bank takes to free slots for meals: the runes of the other teleports when the pack holds a Camelot Teleport, and the coins that no dye stop spends. */
export const dragonSpareItems = (o: { magic: number; pack: readonly Item[]; dyes: boolean }): number[] => [
    ...(o.magic >= 45 && countItems(o.pack, 563) >= 1 && countItems(o.pack, 556) >= 5 ? [554, 555, 557] : []),
    ...(o.dyes ? [] : [995]),
];
export function dragonSailingMeals(bank: readonly Item[], occupied: number, walkMeals = 0) {
    const requests: { id: number; amount: number }[] = [];
    let free = 28 - CRANDOR_SLOTS + walkMeals - occupied;
    for (const id of [...DRAGON_GNOME_MEALS, 1891, ...DRAGON_FISH]) {
        const amount = Math.min(free, countItems(bank, id), id === 1891 ? DRAGON_CAKES : Infinity);
        if (amount > 0) {
            requests.push({ id, amount });
            free -= amount;
        }
    }
    return requests;
}
/**
 * The Camelot Teleport runes that the Draynor bank gives Dragon Slayer before it sails: the quest ends in Elvarg's lair,
 * where the way out on foot is the volcano rope, the Karamja boat and a walk to Falador (hosted run 51602406761: 44 ticks
 * out of the lair and 127 to 176 to the bank; bench cases extra:sweep-dragon-dyes-plain and extra:sweep-dragon-dyes-foot). They take the slots of up to two meals. None at a Magic level below 45,
 * with a short bank, or when the other meals leave less than `floor` effective Hitpoints.
 */
export function dragonExitRunes(o: { magic: number; bank: readonly Item[]; pack: readonly Item[]; hp: number; floor: number; healOf: (items: readonly Item[]) => number }): { id: number; amount: number }[] {
    if (o.magic < 45) return [];
    const runes = [{ id: 563, amount: 1 }, { id: 556, amount: 5 }].map(r => ({ ...r, amount: r.amount - countItems(o.pack, r.id) })).filter(r => r.amount > 0);
    if (runes.some(r => countItems(o.bank, r.id) < r.amount)) return [];
    const slots = runes.filter(r => countItems(o.pack, r.id) === 0).length;
    const meals = dragonSailingMeals(o.bank, o.pack.length + slots).map(m => ({ id: m.id, count: m.amount }));
    return o.hp + o.healOf([...o.pack, ...meals]) < o.floor ? [] : runes;
}
/** What a withdrawal of `want` still owes: the pack holds less than `before` plus the request, and the bank has more. */
export const sailingShort = (want: readonly { id: number; amount: number }[], before: readonly Item[], pack: readonly Item[], bank: readonly Item[]): { id: number; amount: number }[] =>
    want.map(r => ({ id: r.id, amount: Math.min(r.amount - (countItems(pack, r.id) - countItems(before, r.id)), countItems(bank, r.id)) })).filter(r => r.amount > 0);
export function dragonCakeDeposit(quest: string, pack: readonly Item[]): number {
    return quest === 'dragon' ? Math.max(0, countItems(pack, 1891) - (DRAGON_CAKES - DRAGON_CAKE_RESERVE)) : 0;
}
const TOADS_LEGS = 2152;
/** The pack that the Agility potion step takes around Karamja: coins, law runes, the small net and the toad's legs. */
export const LAKE_KIT: ReadonlySet<number> = new Set([COINS, 563, 303, TOADS_LEGS]);
/**
 * True when Tribal Totem comes before Tai Bwo Wannai Trio, whose Agility potion is still to be made. That step stays on
 * Karamja only with 22 free slots (tbwt-agility-potion.ts LAKE_FREE_SLOTS). The leftovers of the quests before the totem
 * held up to ten slots, so the step went to the Ardougne bank and back.
 */
export const karamjaVisit = (quest: string, upcoming: readonly string[], owned: readonly Item[], env: Readonly<Record<string, string | undefined>> = process.env): boolean =>
    quest === 'totem' && upcoming[0] === 'tbwt' && env.QUEST_KARAMJA_VISIT === '1' && countItems(owned, 3032) < 1;
/** What the bank stop of Tribal Totem deposits for that step. Food stays: the totem can eat it, and the step drops the rest. */
export const lakeDeposits = (pack: readonly Item[], keep: (id: number) => boolean): Item[] =>
    [...new Set(pack.map(i => i.id))].filter(id => !LAKE_KIT.has(id) && !isEdible(id) && !keep(id)).map(id => ({ id, count: -1 }));
// A meal in the pack stays there for a quest with a fight: mealPlan counts pack meals before it withdraws more, so a
// deposit after the plan left Elvarg's fight with no food (hosted run 47520888549, seed 7: 7 cakes and 5 bread deposited,
// none withdrawn, "WARN retreat: hp 22 of 99, no food").
export const keepsFightMeal = (fight: number, id: number): boolean => fight > 0 && isMeal(id);
/** The meals above those of the next quest's fight, for a quest that has no fight of its own: the smallest first. A knight farm
 *  ends with 21 meals, and Jungle Potion needs the slots for its herbs and for the goods of Shilo Village. */
export function chainMealSurplus(pack: readonly Item[], need: ReadonlyMap<number, number>, fight: number, chainFight: number): Item[] {
    if (fight > 0 || chainFight <= 0) return [];
    const rows = mealIds().map((id) => ({ id, heal: questFoodDefinitions().get(id)?.heal ?? 0, spare: countItems(pack, id) - (need.get(id) ?? 0) })).filter((r) => r.spare > 0);
    let over = rows.reduce((n, r) => n + r.spare, 0) - chainFight;
    const out: Item[] = [];
    for (const r of rows.sort((a, b) => a.heal - b.heal)) {
        const count = Math.min(over, r.spare);
        if (count <= 0) break;
        out.push({ id: r.id, count });
        over -= count;
    }
    return out;
}

// A full withdrawal replaces the pack's meals only if it supplies every requested type as well as the fight minimum.
// Exclude edible quest inputs. A substituted or partial kit may depend on the food already in the pack.
export function fullFightWithdrawal(fight: number, food: ReadonlyMap<number, number>, withdraw: readonly Item[], need: ReadonlyMap<number, number>): boolean {
    if (fight <= 0) return false;
    let requested = 0;
    for (const [id, count] of food) {
        if (!isMeal(id)) continue;
        if (countItems(withdraw, id) < count + (need.get(id) ?? 0)) return false;
        requested += count;
    }
    return requested >= fight;
}

// The withdraw rows a sturdy account (STURDY Hitpoints and Defence) leaves in the bank when the quest inputs do not fit:
// every meal that is not a quest item. The meal plan can choose any meal the bank holds, not only the preset's
// food. A quest with a scripted fight (fightMeals) keeps its meals.
export function sturdyFoodTrim(
    withdraw: readonly Item[],
    need: ReadonlyMap<number, number>,
    fight: number,
    hitpoints: number,
    defence: number,
): Item[] {
    if (fight > 0 || hitpoints < STURDY || defence < STURDY) return [];
    return withdraw.filter((w) => isMeal(w.id) && !need.has(w.id));
}
/** The meals that a fight kit leaves in the bank when nothing else can make room: one for each missing slot, at most two, and only
 *  while ten meals for each of them stay. A fight with one meal less beats a run that stops at the bank. */
export function fightMealTrim(withdraw: readonly Item[], need: ReadonlyMap<number, number>, fight: number, capacity: string): Item[] | undefined {
    const [, free, required] = /free (\d+), required (\d+)/.exec(capacity) ?? [];
    let missing = Number(required) - Number(free);
    const spare = (w: Item) => (isMeal(w.id) && !need.has(w.id) ? w.count : 0);
    if (fight <= 0 || !(missing > 0 && missing <= 2) || withdraw.reduce((n, w) => n + spare(w), 0) < 11 * missing) return undefined;
    return withdraw.flatMap((w) => {
        const left = Math.min(missing, spare(w));
        missing -= left;
        return w.count > left ? [{ ...w, count: w.count - left }] : [];
    });
}
/** The meals of the pack that go to the bank when nothing else makes room for a fight quest: one for each missing slot, the
 *  smallest first, and only what the pack and the withdrawal hold above the meals of the fight. Empty when they do not suffice. */
export function fightMealSurplus(pack: readonly Item[], withdraw: readonly Item[], need: ReadonlyMap<number, number>, fight: number, capacity: string): Item[] {
    const [, free, required] = /free (\d+), required (\d+)/.exec(capacity) ?? [];
    let missing = Number(required) - Number(free);
    const rows = mealIds().map((id) => ({ id, heal: questFoodDefinitions().get(id)?.heal ?? 0, packed: countItems(pack, id), spare: countItems(pack, id) + countItems(withdraw, id) - (need.get(id) ?? 0) }))
        .filter((r) => r.spare > 0);
    if (fight <= 0 || !(missing > 0) || rows.reduce((n, r) => n + r.spare, 0) - fight < missing) return [];
    const out: Item[] = [];
    for (const r of rows.sort((a, b) => a.heal - b.heal)) {
        const count = Math.min(missing, r.packed, r.spare);
        if (count > 0) out.push({ id: r.id, count });
        missing -= Math.max(0, count);
    }
    return missing > 0 ? [] : out;
}
export const LOBSTER = 379;
export const fightMeals = (quest: string, maxHp: number): number => {
    const damage = QUEST_FIGHT_DAMAGE[quest];
    return damage === undefined ? 0 : Math.max(0, Math.ceil((damage - Math.floor(maxHp / 2)) / MEAL_HEAL));
};
// The runes of a quest's teleport exit from a walled area, required from the bank (the FOOD set otherwise makes runes
// optional) for an account that can cast the spell. Biohazard: the Mourner HQ is in West Ardougne, whose city doors
// stay shut until the quest is complete, so without an Ardougne Teleport (Magic 51, 2 law, 2 water) the only exit is
// Kilron's ladder on foot; a failed walk there left accounts at 2546,3325 with no route out.
export const QUEST_EXIT_RUNES: Record<string, { magic: number; items: readonly Item[]; optional?: boolean }> = {
    biohazard: { magic: 51, items: [{ id: 563, count: 2 }, { id: 555, count: 2 }] },
    // From the place where Iban's death throws the account out to King Lathas: about 150 ticks on foot.
    upass: { magic: 51, items: [{ id: 563, count: 2 }, { id: 555, count: 2 }], optional: true },
    zanaris: { magic: 31, items: [{ id: 563, count: 1 }, { id: 556, count: 3 }, { id: 557, count: 1 }] },
    regicide: { magic: 51, items: [{ id: 563, count: 5 }, { id: 556, count: 3 }, { id: 555, count: 5 }] },
    // Falador Teleport from the Observatory, whose hill has no way down but the dungeon: two live runs walked 177 ticks to
    // the Castle Wars bank. Goblin Diplomacy, the next quest of its row, starts north of Falador. The fire rune pays for
    // Varrock Teleport on an account with no water rune: a live run held the laws and airs and walked.
    itgronigen: { magic: 37, items: [{ id: 563, count: 1 }, { id: 556, count: 3 }, { id: 555, count: 1 }, { id: 554, count: 1 }], optional: true },
    // Falador Teleport from Burthorpe to the bank of the Troll Stronghold kit.
    death: { magic: 37, items: [{ id: 563, count: 1 }, { id: 556, count: 3 }, { id: 555, count: 1 }], optional: true },
    // Camelot Teleport, or Ardougne Teleport (2 law, 2 water) to the zoo when the bank holds the Grand Tree part of the
    // Eadgar's Ruse kit (troll-rocks.ts exitsToArdougne).
    troll: { magic: 45, items: [{ id: 563, count: 2 }, { id: 556, count: 5 }, { id: 555, count: 2 }], optional: true },
    eadgar: { magic: 45, items: [{ id: 563, count: 1 }, { id: 556, count: 5 }], optional: true },
    // Ardougne Teleport from Tai Bwo Wannai to the bank of Hazeel Cult, the next quest of the route: 123 ticks on foot.
    tbwt: { magic: 51, items: [{ id: 563, count: 2 }, { id: 555, count: 2 }], optional: true },
    trolllove: { magic: 45, items: [{ id: 563, count: 1 }, { id: 556, count: 5 }] },
};
// Troll Romance starts inside the Troll Stronghold. Eadgar's Ruse, which it requires, teaches Trollheim Teleport (Magic 61,
// 2 law, 2 fire), and that lands beside the top door of the stronghold (sweep-travel.ts reachStart). The quest script
// casts it three times more (quest-trolllove.ts), so these runes come on top of the preset's 6 and 6. Without them the
// staging kept every rune for the quest and walked from Catherby (plan-55 `QUEST_SWEEP_SPELL ... "cost":456`).
export const TROLLHEIM_APPROACH = { quest: 'trolllove', magic: 61, items: [{ id: 563, count: 2 }, { id: 554, count: 2 }] as readonly Item[] };
export const approachRunes = (quest: string, magic: number): readonly Item[] =>
    quest === TROLLHEIM_APPROACH.quest && magic >= TROLLHEIM_APPROACH.magic ? TROLLHEIM_APPROACH.items : [];
// Moves the exit runes from the optional food plan to the required base plan when the Magic level casts the exit. A rune
// in neither plan (a resume past the exit spent it) stays out. Entries marked `optional` add their exit runes only to
// `food` so low-Law runs never fail or shop while high-Law runs teleport straight to the next hub.
export function withExitRunes(base: ReadonlyMap<number, number>, food: ReadonlyMap<number, number>, quest: string, magic: number): { base: Map<number, number>; food: Map<number, number> } {
    const b = new Map(base);
    const f = new Map(food);
    const exit = QUEST_EXIT_RUNES[quest];
    if (!exit || magic < exit.magic) return { base: b, food: f };
    if (exit.optional) {
        for (const i of exit.items) f.set(i.id, (f.get(i.id) ?? 0) + i.count);
        return { base: b, food: f };
    }
    for (const i of exit.items) {
        const have = b.get(i.id) ?? 0;
        if (have >= i.count || (!b.has(i.id) && !f.has(i.id))) continue;
        const add = i.count - have;
        b.set(i.id, i.count);
        const left = (f.get(i.id) ?? 0) - add;
        if (left > 0) f.set(i.id, left);
        else f.delete(i.id);
    }
    if (quest === 'regicide' && magic >= 50) {
        if ((f.get(385) ?? 0) > 8) f.set(385, 8);
        for (const [id, count] of [[1409, 1], [560, 15], [554, 75]] as const) {
            if (!b.has(id) && !f.has(id)) f.set(id, count);
        }
    }
    if (quest === 'trolllove' && magic >= 45) {
        // Troll Romance finishes inside Troll Stronghold Cave (2827,10065,1): stage optional Camelot Teleport exit runes
        // (+1 Law on top of the 6 Trollheim Laws, +5 Air) in `food` so the bot teleports out beside Catherby Bank
        // instead of walking ~410t out of Trollheim into family-crest, without failing or shopping on low-Law runs.
        f.set(563, (f.get(563) ?? 0) + 1);
        f.set(556, Math.max(f.get(556) ?? 0, 5));
        for (const i of approachRunes(quest, magic)) f.set(i.id, (f.get(i.id) ?? 0) + i.count);
    }
    return { base: b, food: f };
}
/** The food plan with more of the preset's meal, for a run whose bank holds more than the preset asks (QUEST_SPARE_MEALS). */
export function withSpareMeals(food: ReadonlyMap<number, number>, spare = Number(process.env.QUEST_SPARE_MEALS ?? 0)): Map<number, number> {
    const out = new Map(food), meal = [...out.keys()].find((id) => isMeal(id));
    if (meal !== undefined && spare > 0) out.set(meal, out.get(meal)! + spare);
    return out;
}
// The food plan with the fight's meals: the preset's meal raised to fightMeals, or lobsters for a preset with none
// (mealPlan withdraws other meals for a short one).
export function withFightMeals(food: ReadonlyMap<number, number>, quest: string, maxHp: number): Map<number, number> {
    const out = new Map(food);
    const meals = fightMeals(quest, maxHp);
    if (!meals) return out;
    const meal = [...out.keys()].find((id) => isMeal(id)) ?? LOBSTER;
    out.set(meal, Math.max(out.get(meal) ?? 0, meals));
    return out;
}
// The meals that the pack and the planned withdrawals hold beyond the quest items, short of the fight's meals.
export function fightMealsShort(meals: number, pack: readonly Item[], withdraw: readonly Item[], need: ReadonlyMap<number, number> = new Map()): number {
    let held = 0;
    for (const id of mealIds()) {
        const s = countItems(pack, id) + countItems(withdraw, id) - (need.get(id) ?? 0);
        if (s > 0) held += s;
    }
    return Math.max(0, meals - held);
}
export const FIRE_QUESTS = new Set(['tree', 'grandtree', 'arena', 'mm']);
// The Strength at which a fire quest's fight is melee whatever the Magic level: Monkey Madness's jungle demon in melee
// at Attack 99, Strength 83 took 263-555 ticks (quest-mm.ts kiteDemon, practice seeds 7 and 8), Fire Wave at Magic 99
// 264-514 (research/quest-plan.md section 1h).
export const FIRE_MELEE_STRENGTH: Readonly<Record<string, number>> = { mm: 83 };
// A fire quest's fights in melee at these base levels (fireMelee, FIRE_MELEE_STRENGTH).
export const fireQuestMelee = (quest: string, level: (skill: string) => number): boolean =>
    FIRE_QUESTS.has(quest) && (fireMelee(level('Strength'), level('Magic')) || level('Strength') >= (FIRE_MELEE_STRENGTH[quest] ?? Infinity));
// The coins a melee fire quest's pack adds: Monkey Madness buys the Gnome Waiter's battas and crunchies for the atoll
// when the pack holds fewer than 20 meals (quest-mm.ts buyMeals; the free slots took 16 for 1,900 coins in hosted runs
// 47454881143 and 47456541597).
export const FIRE_MELEE_COINS: Readonly<Record<string, number>> = { mm: 2000 };
// A fire quest's pack: no cast runes (and FIRE_MELEE_COINS) for a melee fight, else the cast runes moved to the strongest
// spell the Magic level casts (fireRunesFor). Other quests' packs are unchanged.
export function fireQuestPack(quest: string, base: ReadonlyMap<number, number>, level: (skill: string) => number): Map<number, number> {
    if (quest === 'horror') return fireRunesFor(base, level('Magic'));
    if (!FIRE_QUESTS.has(quest)) return new Map(base);
    if (!fireQuestMelee(quest, level)) return fireRunesFor(base, level('Magic'));
    const out = withoutFireRunes(base);
    const coins = FIRE_MELEE_COINS[quest];
    if (coins) out.set(COINS, Math.max(coins, out.get(COINS) ?? 0));
    return out;
}
// stat_random(stat, low, high) passes when random(256) is below low*(99-L)/98 + high*(L-1)/98 + 1 (engine
// PlayerOps.ts STAT_RANDOM), L the current level up to 99.
export function statRandomChance(level: number, low: number, high: number): number {
    const l = Math.min(Math.max(Math.floor(level), 1), 99);
    return Math.min(1, (Math.floor((low * (99 - l)) / 98) + Math.floor((high * (l - 1)) / 98) + 1) / 256);
}
// A quest step that rolls a skill and takes its items on a failed roll: the preset (all 99) carries a few tries, a
// lower level needs more. The Tourist Trap's dart takes 10 feathers a try and passes by stat_random(fletching, 61, 254)
// (quest_desertrescue.rs2:650-673): at Fletching 13 about 1 try in 3 passes, so the preset's 40 feathers fail about 1
// run in 5 (hosted run 47499610264, seed 8). The pack holds the try count k with the least expected cost:
// k * each * unitTicks to gather the items, plus missTicks * (1 - p)^k for the refill trip after k misses, never more
// tries than leave a ROLL_PACK_RISK risk. Chickens give about 2.3 ticks a feather (22 kills, 110 feathers, 250 ticks);
// the dart's refill trip (quest-desertrescue.ts gatherLumbridgeFeathers) walks out of the Bedabin camp, through the
// Shantay Pass to the Lumbridge chickens and back, about 620 tiles, and gathers 60 feathers: about 450 ticks.
// `shop` sells the item at the quest start, so the sweep takes what the account owns and buys more tries there on its way
// (rollKit, rollShopBuys). Shantay had feathers on 34 of 45 live opens (packages/practice/src/live-shelves.json), 80 for
// 190 coins: `unitTicks` is their price in ticks of coin income, and `missTicks` estimates the way back to him from the
// Bedabin camp. The chickens instead held a live run for 171 ticks on the way.
type RollShop = { npc: string; npcId: number; tile: Tile; unitTicks: number; missTicks: number };
export const ROLL_PACK: Readonly<Record<string, readonly { id: number; each: number; skill: string; low: number; high: number; unitTicks: number; missTicks: number; shop?: RollShop }[]>> = {
    desertrescue: [{ id: 314, each: 10, skill: 'Fletching', low: 61, high: 254, unitTicks: 2.3, missTicks: 450,
        shop: { npc: 'Shantay', npcId: 836, tile: { x: 3304, z: 3123, level: 0 }, unitTicks: 0.15, missTicks: 170 } }],
};
export const ROLL_PACK_RISK = 1 / 50;
export function refillTries(p: number): number {
    return p >= 1 ? 1 : Math.ceil(Math.log(ROLL_PACK_RISK) / Math.log1p(-p));
}
export function rollTries(p: number, each: number, unitTicks: number, missTicks: number): number {
    if (p >= 1) return 1;
    const most = refillTries(p);
    let best = most, bestCost = Infinity;
    for (let k = 1; k <= most; k++) {
        const cost = k * each * unitTicks + missTicks * (1 - p) ** k;
        if (cost < bestCost) {
            best = k;
            bestCost = cost;
        }
    }
    return best;
}
export function rollQuestPack(quest: string, base: ReadonlyMap<number, number>, level: (skill: string) => number): Map<number, number> {
    const out = new Map(base);
    for (const r of ROLL_PACK[quest] ?? []) {
        if (!out.has(r.id)) continue;
        const p = statRandomChance(level(r.skill), r.low, r.high);
        out.set(r.id, Math.max(out.get(r.id)!, rollTries(p, r.each, r.unitTicks, r.missTicks) * r.each));
    }
    return out;
}
/** The items that a roll with a shop at the quest start is worth (ROLL_PACK `shop`). */
const rollShopWant = (r: (typeof ROLL_PACK)[string][number], level: (skill: string) => number): number =>
    rollTries(statRandomChance(level(r.skill), r.low, r.high), r.each, r.shop!.unitTicks, r.shop!.missTicks) * r.each;
/**
 * The need of a rolled step whose item the shop at the quest start sells: what the account owns, from one try to all
 * that are worth it. So no walk and no kill goes for the rest, which rollShopBuys buys. `stocked` is false for a shop
 * whose shelf is known to be empty, and then the pack of rollQuestPack stays.
 */
export function rollKit(quest: string, need: Map<number, number>, owned: (id: number) => number, level: (skill: string) => number, stocked: (npcId: number, id: number) => boolean): Map<number, number> {
    const rolls = (ROLL_PACK[quest] ?? []).filter((r) => need.has(r.id) && r.shop && stocked(r.shop.npcId, r.id));
    if (!rolls.length) return need;
    const out = new Map(need);
    for (const r of rolls) out.set(r.id, Math.min(rollShopWant(r, level), Math.max(r.each, owned(r.id))));
    return out;
}
/** The tries beyond the need of rollKit, from the shop at the quest start. `atLeast: 0` keeps a short shelf from failing the sweep. */
export function rollShopBuys(o: { quest: string; need: ReadonlyMap<number, number>; coins: number; level: (skill: string) => number; stocked: (npcId: number, id: number) => boolean }): { buys: Buy[]; extraCoins: number } {
    const buys: Buy[] = [];
    let extraCoins = 0;
    for (const r of ROLL_PACK[o.quest] ?? []) {
        const it = catalogItem(r.id);
        if (!r.shop || !it || !o.need.has(r.id) || !o.stocked(r.shop.npcId, r.id)) continue;
        const price = 3 * Math.max(1, it.cost);
        const count = Math.min(rollShopWant(r, o.level) - o.need.get(r.id)!, Math.floor((o.coins - extraCoins) / price / r.each) * r.each);
        if (count <= 0) continue;
        extraCoins += price * count;
        buys.push({ id: r.id, count, name: it.name, npcId: r.shop.npcId, npc: r.shop.npc, tile: r.shop.tile, atLeast: 0 });
    }
    return { buys, extraCoins };
}
// The gather rows that take pack slots. Milk goes into a carried bucket. A use or combine row turns an ingredient into the
// product in the same slot (a bucket filled at a sink, a pie baked on a range, a ranarr vial or pineapple chunks): when an
// ingredient is a planned gather, buy, or bank withdraw, its row holds the slot and the product adds none.
// The gathers that take a new pack slot. A gather's count is the amount still missing, so each takes its slots. A
// combine or identify whose source the pack holds, or another row brings, replaces that source in its slot. So does a trade
// with an NPC: Aggie takes three redberries for one red dye.
export function gatherSlotRows(gathers: readonly Gather[], buys: readonly Item[], withdraw: readonly Item[] = [], held: readonly Item[] = []): Gather[] {
    const planned = new Set([...gathers, ...buys, ...withdraw, ...held].map((g) => g.id));
    return gathers.filter(
        (g) =>
            g.how !== 'milk' &&
            !(g.how === 'use' && (USE_SOURCES[g.id]?.uses ?? []).some((u) => planned.has(u))) &&
            !(g.how === 'npc' && (NPC_SOURCES[g.id]?.needs ?? []).some((u) => u.id !== 995 && planned.has(u.id))) &&
            !(g.how === 'combine' && (COMBINE_SOURCES[g.id] ?? []).some((u) => planned.has(u))) &&
            !(g.how === 'identify' && IDENTIFY_SOURCES[g.id] && planned.has(IDENTIFY_SOURCES[g.id]!.from)),
    );
}
/**
 * The count of a withdrawal that also takes `more` for a later quest or a stop on the way: never more than the bank holds.
 * After a death took the purse, the quest alone can take every coin that is left.
 */
export const withdrawMore = (count: number, more: number, banked: number): number => Math.max(count, Math.min(count + more, banked));
/** A gather of this many items that do not stack is a bulk gather. */
const BULK_GATHER = 3;
/**
 * The gathers to do after all others when the inputs do not fit the pack: until then the small inputs become one potion, a
 * bowl of chunks or worn boots, and leave their slots. Eadgar's Ruse with nothing in the bank needs 28 slots beside the
 * runes and the weapon. An item that another gather uses up is not one of them.
 * Bench extra:sweep-eadgar-no-stock.
 */
export function bulkGathersLast(gathers: readonly Gather[], stackable: (id: number) => boolean): Gather[] {
    const used = new Set(gathers.flatMap((g) => [...(COMBINE_SOURCES[g.id] ?? []), ...(USE_SOURCES[g.id]?.uses ?? []), ...(NPC_SOURCES[g.id]?.needs ?? []).map((n) => n.id)]));
    const bulk = gathers.filter((g) => (g.how === 'pick' || g.how === 'kill') && g.count >= BULK_GATHER && !stackable(g.id) && !used.has(g.id));
    return bulk.length < gathers.length ? bulk : [];
}
// The shop plan visits the first seller of each item no source covers. Such a shop sells its other items with no detour,
// so they cost nothing to reach. Prince Ali Rescue buys its bronze bar from Shantay, and its two buckets of water come
// from Shantay at 6 coins each. A bucket spawn and the Falador fountain cost 156 to 236 ticks more (route-impact run
// 47503457967, ironman-qp-free-early 07-prince). `shops` gives an item's seller titles, nearest first.
// A seller within START_SHOP_REACH of the quest start is on the way too (`atStart`): Shantay stands 11 tiles from
// Irena, the Tourist Trap start.
export const START_SHOP_REACH = 20;
// Jiminua's Jungle Store (2767,3122) is 43 tiles from Trufitus (2810,3086), +6 running ticks off the Brimhaven path.
export const startShopReach = (quest: string): number => (quest === 'junglepotion' ? 50 : START_SHOP_REACH);
export function visitedShopSeller(
    still: readonly Item[],
    shops: (id: number) => readonly string[],
    seller: (id: number) => number,
    atStart: (id: number) => boolean = () => false,
): (id: number) => number {
    const visited = new Set(still.map((i) => shops(i.id)[0]).filter((t): t is string => !!t));
    return (id) => (shops(id).some((t) => visited.has(t)) || atStart(id) ? 0 : seller(id));
}
export const QUEST_ALT_PACK: Readonly<Record<string, readonly Item[]>> = {
    dig: [{ id: 1755, count: 1 }],
    mortton: [{ id: 592, count: 2 }],
};
export const BUILD_PACK: Record<string, Item[]> = {
    upass: [
        { id: 861, count: 1 },
        { id: 892, count: 600 },
        { id: 2434, count: 2 },
    ],
    regicide: [
        { id: 861, count: 1 },
        { id: 892, count: 600 },
    ],
};
export const BUILD_MEALS: Record<string, number> = { upass: 12, regicide: 8 };
export const buildPack = (quest: string, level: (skill: string) => number): Item[] =>
    level('Defence') < 40 && level('Ranged') >= 50 && level('Ranged') > level('Attack') ? BUILD_PACK[quest] ?? [] : [];

// herogloves-owned: the Ice Queen falls to Fire Blast, and worn melee armour lowers Magic attack (a rune full helm,
// platebody, platelegs and kiteshield total -65, knowledge/gear.json). magearena: Kolodion and the arena portal refuse
// any worn or carried armour or weapons (area_mage_arena/scripts/mage_arena.rs2:100-138). desertrescue: the mining camp's
// mercenaries jail a player who wields a weapon other than a pickaxe and wears armour (quest_desertrescue.rs2
// mercenary_search_equip; a bronze sword and a Khazard helmet were caught, hosted run 47489620475).
export const BARE = new Set(['zanaris', 'grail', 'hauntedmine', 'viking', 'ikov', 'herogloves-owned', 'magearena', 'desertrescue']);

export function ikovExcessMeals(
    pack: readonly Item[],
    food: ReadonlyMap<number, number>,
): { id: number; deposit: number }[] {
    let allowance = 0;
    for (const [id, c] of food) {
        if (isMeal(id)) allowance += c;
    }
    const deposits: { id: number; deposit: number }[] = [];
    for (const id of mealIds()) {
        const held = countItems(pack, id);
        if (!held) continue;
        const keep = Math.min(held, allowance);
        allowance -= keep;
        if (held > keep) deposits.push({ id, deposit: held - keep });
    }
    return deposits;
}

export const shopCoinTake = (shopCoins: number, packCoins: number, plannedCoins: number, questCoins: number) =>
    Math.max(0, shopCoins - Math.max(0, packCoins + plannedCoins - questCoins));

/**
 * The coins that a sweep asks for when it stops short of them. With no shop to pay it goes on from the fares of the trip,
 * so it asks for no more: 60 coins are 20 Men and 120 are 40.
 */
export const shortCoins = (take: number, floorTake: number, buys: number) => (buys ? take : Math.min(take, floorTake));

export function bareDeposits(
    quest: string,
    pack: readonly Item[],
    need: ReadonlyMap<number, number>,
    food: ReadonlyMap<number, number>,
    tradeable: (id: number) => boolean | undefined,
): number[] {
    gearById ??= new Map(loadGear().map((g) => [g.id, g]));
    const keep = new Set(QUEST_KEEP[quest] ?? []);
    const seen = new Set<number>();
    const out: number[] = [];
    for (let i = 0; i < pack.length; i++) {
        const id = pack[i]!.id;
        if (seen.has(id)) continue;
        seen.add(id);
        if (id !== COINS && !need.has(id) && !food.has(id) && !isMeal(id) && (!keepsItem(quest, id, tradeable) || (gearById.has(id) && !keep.has(id)))) {
            out.push(id);
        }
    }
    return out;
}

// Pack item ids to deposit before unequipping worn gear for a BARE quest when the pack lacks enough free slots.
// Meals and food are deposited first because the sweep's plan/mealPlan immediately re-withdraws exact quantities right after.
export function bareRoomDeposits(pack: readonly Item[], freeNeeded: number): number[] {
    let free = 28 - pack.length;
    if (free >= freeNeeded) return [];
    const slotCounts = new Map<number, number>();
    for (let i = 0; i < pack.length; i++) {
        const id = pack[i]!.id;
        slotCounts.set(id, (slotCounts.get(id) ?? 0) + 1);
    }
    const order = [...slotCounts.entries()].sort(([idA, slotsA], [idB, slotsB]) => {
        const rank = (id: number) => (isMeal(id) ? 0 : id === COINS ? 3 : STACKS.has(id) ? 2 : 1);
        return rank(idA) - rank(idB) || slotsB - slotsA;
    });
    const out: number[] = [];
    for (const [id, slots] of order) {
        if (free >= freeNeeded) break;
        out.push(id);
        free += slots;
    }
    return out;
}

// Worn item ids that a BARE pass unequipped and must deposit back into the bank, including untradeable armour/capes
// (for example Klank's gauntlets or god capes) that bareDeposits would otherwise retain in the pack.
export function bareWornDeposits(quest: string, removedWornIds: Iterable<number>, need: ReadonlyMap<number, number>): number[] {
    const keep = new Set(QUEST_KEEP[quest] ?? []);
    const out: number[] = [];
    const seen = new Set<number>();
    for (const id of removedWornIds) {
        if (seen.has(id) || need.has(id) || keep.has(id)) continue;
        seen.add(id);
        out.push(id);
    }
    return out;
}

/** Quest items that `quest` banks: the Wolfbane of Nature Spirit takes the slot of a temple set, and the karambwanji that
 *  Lubufu has not taken fill the pack (resume.ts tbwtHeld keeps a few for the paste). */
const QUEST_BANKS: Record<string, readonly number[]> = { mortton: [2952], tbwt: [3150] };
export function keepsItem(quest: string, id: number, tradeable: (id: number) => boolean | undefined, spend = 0): boolean {
    if (QUEST_BANKS[quest]?.includes(id)) return false;
    return (id === COINS && spend > 0) || (QUEST_KEEP[quest] ?? []).includes(id) || tradeable(id) === false;
}

/**
 * An untradeable item of an earlier run of the quest, which a new start puts in the bank. An item that the sweep holds for
 * this start (`held`, resume.ts caughtBeforeStart) is no such item.
 */
export function questLeftover(quest: string, id: number, o: { journal: string | undefined; wanted: (id: number) => boolean; held: readonly number[]; tradeable: (id: number) => boolean | undefined }): boolean {
    return o.journal === 'not started' && !o.held.includes(id) && !o.wanted(id) && !(QUEST_KEEP[quest] ?? []).includes(id) && o.tradeable(id) === false;
}

// Worn items that wielding `id` early would return to the pack (null when `id` is not a right-hand weapon).
export function displacedWornForEarlyWeapon(
    id: number,
    worn: readonly { id: number; slot: number }[],
): { id: number; slot: number }[] | null {
    gearById ??= new Map(loadGear().map((g) => [g.id, g]));
    const gear = gearById.get(id);
    if (gear?.slot !== 'righthand') return null;
    return worn.filter(e => e.slot === 3 || (e.slot === 5 && gear.covers.includes('lefthand')));
}

// The bank pass can count a free weapon slot only when no worn item returns to the pack.
export function canWearGatherWeaponEarly(id: number, worn: readonly { slot: number }[]): boolean {
    gearById ??= new Map(loadGear().map((g) => [g.id, g]));
    const gear = gearById.get(id);
    return gear?.slot === 'righthand' && !worn.some(e => e.slot === 3 || (e.slot === 5 && gear.covers.includes('lefthand')));
}

export const STACKS = new Set([COINS, 1854, 554, 555, 556, 557, 558, 559, 560, 561, 562, 563, 564, 565, 566, ...ARROWS]);

// The stacks in the pack that the quest does not keep. The bank pass keeps every stack, as a later teleport can use it;
// when the quest inputs do not fit, these go to the bank. Route chain 50066689913 seeds 7 and 9: Demon Slayer after
// Romeo and Juliet held 2 fire runes from the Varrock teleport beside 7 prestaged bones, and failed "input capacity
// short: free 19, required 20".
export function spareStacks(pack: readonly Item[], kept: (id: number) => boolean): number[] {
    return [...new Set(pack.map((i) => i.id))].filter((id) => STACKS.has(id) && !kept(id));
}

export function slotsFor(withdraw: readonly Item[], pack: readonly Item[]): number {
    const stack = (id: number) => STACKS.has(id) || pack.some((i) => i.id === id && i.count > 1);
    return withdraw.reduce((n, w) => n + (stack(w.id) ? (pack.some((i) => i.id === w.id) ? 0 : 1) : w.count), 0);
}

export const KEEP_FOOD = 8;

export const QUEST_PICKUP_SLOTS = 8;
export const MIN_PICKUP_SLOTS = 2;
export const QUEST_PICKUPS: Record<string, Item[]> = {
    // Three baits and the bellows stay in the pack while the bow displaces both
    // hands. Allow the shaft, headless, bone, tip and arrow stacks on a refill.
    chompybird: [
        { id: 2875, count: 3 }, { id: 2871, count: 1 },
        { id: 2883, count: 1 }, { id: 1540, count: 1 },
        { id: 2864, count: 1 }, { id: 2865, count: 1 }, { id: 2859, count: 1 },
        { id: 2861, count: 1 }, { id: 2866, count: 1 },
    ],
    // Reserve six repair sets, one paste stack and olive oil before staging Myreque.
    // Single-set trips can outlast all six doses of serum before Ulsquire's final talk.
    mortton: [
        { id: 960, count: 6 },
        { id: 3420, count: 6 },
        { id: 1941, count: 1 },
        { id: 3424, count: 1 },
    ],
    hunt: [
        { id: 1963, count: 10 },
        { id: 431, count: 1 },
    ],
    // The Grand Tree peak: the translation book, Glough's journal, Hazelmere's scroll, the lumber order, Anita's key and
    // the invasion plans are all in the pack when King Narnode checks inv_freespace >= 4 for the four twigs
    // (king_narnode.rs2:100-117).
    grandtree: [
        { id: 784, count: 1 },
        { id: 785, count: 1 },
        { id: 786, count: 1 },
        { id: 787, count: 1 },
        { id: 788, count: 1 },
        { id: 794, count: 1 },
        { id: 789, count: 1 },
        { id: 790, count: 1 },
        { id: 791, count: 1 },
        { id: 792, count: 1 },
    ],
    // Biohazard peak: doctor's gown (430, unequipping worn body), mourner's key (423),
    // Elena's three vials + plague sample (415..418) and chemist's touch paper (419).
    biohazard: [
        { id: 430, count: 1 },
        { id: 423, count: 1 },
        { id: 415, count: 1 },
        { id: 416, count: 1 },
        { id: 417, count: 1 },
        { id: 418, count: 1 },
        { id: 419, count: 1 },
    ],
};
export const QUEST_ARROWS: Record<string, number> = { merlin: 40, prince: 30, hazeelcult: 20, scorpion: 40, biohazard: 20 };
export const QUEST_CASTS: Record<string, number> = { hazeelcult: 12, prince: 15, scorpion: 30, biohazard: 12 };

export function jailerBowKit(
    quest: string,
    owned: readonly Item[],
    ranged: number,
    attack: number,
    coreKit: boolean,
): { bow: number; arrows: number } | null {
    if (quest !== 'scorpion' || coreKit || ranged <= attack || !QUEST_ARROWS[quest]) return null;
    const bow = selectGiantBow(owned, ranged);
    const arrows = bow && selectGiantArrows(owned, ranged, bow.level);
    return bow && arrows !== undefined ? { bow: bow.id, arrows } : null;
}

export const NET = 303;
export const RAW_SHRIMPS = 317;
export const RAW_ANCHOVIES = 321;
export const CATHERBY_BEACH: Tile = { x: 2838, z: 3431, level: 0 };
export const TRAIN_TICKS = 900;
export const questSkillTraining = (
    quest: string,
    level: (skill: string) => number,
): { skill: 'Fishing'; level: number; tools: Item[]; pickups: Item[] } | null =>
    quest === 'fishingcompo' && level('Fishing') < 10
        ? { skill: 'Fishing', level: 10, tools: [{ id: NET, count: 1 }], pickups: [{ id: RAW_SHRIMPS, count: 6 }] }
        : null;

export const staysCount = (pack: readonly Item[], keep: (id: number) => boolean) =>
    pack.filter((i) => i.id === COINS || keep(i.id) || (STACKS.has(i.id) && isEdible(i.id))).length;

/**
 * The slots that a quest fills with finds it keeps, for a quest that keeps more than QUEST_PICKUP_SLOTS. The Dig Site holds
 * the jar, the letter, the tray, three rock samples, a brush, gloves, opals and charcoal beside its inputs. The server gives a
 * rock sample to a full pack with no message: a pack with six items of an earlier row made 60 picks and got none (hosted
 * route run 52303563732, seed 9).
 */
export const QUEST_FIND_SLOTS: Readonly<Record<string, number>> = { dig: 14 };

export function slotNeed(supplies: number, stays: number, quest?: string): number {
    const room = 28 - supplies - stays;
    // The trap requires a free slot for the final orb (upass_obstacles.rs2).
    // All four stay in the pack until the furnace, even on a damage-free crossing.
    const minimum = quest === 'upass' ? PASS_ORBS.length : MIN_PICKUP_SLOTS;
    const finds = QUEST_FIND_SLOTS[quest ?? ''];
    const reserve = finds ?? Math.max(minimum, Math.min(QUEST_PICKUP_SLOTS, room - KEEP_FOOD));
    return Math.min(28 - stays, supplies + reserve);
}

export function depositPlan(
    pack: readonly Item[],
    need: number,
    keep: (id: number) => boolean,
    spare: (id: number) => boolean = () => false,
    // Horror from the Deep needs its meals, so the used keys of the quest before it leave the pack first.
    spareFirst = false,
): Item[] {
    let free = 28 - pack.length;
    const out: Item[] = [];
    const slotCounts = new Map<number, number>();
    for (let i = 0; i < pack.length; i++) {
        const id = pack[i]!.id;
        slotCounts.set(id, (slotCounts.get(id) ?? 0) + 1);
    }
    for (const [id, slots] of slotCounts) {
        if (free >= need) break;
        if (id === COINS || isEdible(id) || keep(id)) continue;
        out.push({ id, count: -1 });
        free += slots;
    }
    const banked = (id: number): boolean => out.some((d) => d.id === id && d.count === -1);
    const spares = (): void => {
        for (const [id, slots] of slotCounts) {
            if (free >= need) break;
            if (!spare(id) || banked(id)) continue;
            out.push({ id, count: -1 });
            free += slots;
        }
    };
    if (spareFirst) spares();
    let allowance = Math.max(0, Math.min(KEEP_FOOD, 28 - need - staysCount(pack, keep)));
    for (const [id, held] of slotCounts) {
        if (free >= need) break;
        if (!isEdible(id) || STACKS.has(id) || keep(id) || banked(id)) continue;
        const kept = Math.min(held, allowance);
        allowance -= kept;
        const bank = Math.min(held - kept, need - free);
        if (bank > 0) {
            out.push({ id, count: bank });
            free += bank;
        }
    }
    if (!spareFirst) spares();
    return out;
}

/**
 * The bank rows that a sweep's bank pass plans from before it walks to a bank: the bank as the status row last saw it
 * (Session.bankView). Null, so that the pass walks and plans from the open bank, when no bank was observed or when the
 * pass deposits in any case (`mustOpen`: a bare quest, a banked ghost skull).
 */
export function sweepBankView(view: readonly Item[] | null | undefined, mustOpen: boolean): Item[] | null {
    return view && !mustOpen ? view.map((i) => ({ id: i.id, count: i.count })) : null;
}

// The quest folder of each sweep key whose folder is not quest_<key> (knowledge/quests.json `folder`).
const SWEEP_QUEST_FOLDERS: Readonly<Record<string, string>> = {
    rj: 'quest_romeojuliet', dig: 'quest_itexam', elemental: 'quest_elemental_workshop', arrav: 'quest_blackarmgang',
    merlin: 'quest_arthur', scorpion: 'quest_scorpcatcher', trolllove: 'quest_troll_love',
};
let giveSlotsByFolder: Map<string, number> | undefined;

/**
 * The free pack slots a quest needs for what it picks up and what its NPCs give: the larger of the hard minimum
 * (MIN_PICKUP_SLOTS, the four orbs of Underground Pass) and the quest's `giveSlots` (knowledge/quests.json, an upper
 * bound over every `inv_add` of the quest folder) plus the slots of its QUEST_PICKUPS (ground pickups, which no
 * `inv_add` counts), at most 28. Undefined when the quest has no folder or no count.
 */
export function questPickupSlots(quest: string): number | undefined {
    giveSlotsByFolder ??= new Map(
        (JSON.parse(readFileSync(resolve(REPO_ROOT, 'knowledge/quests.json'), 'utf8')) as { folder?: string | null; giveSlots?: number }[])
            .flatMap((q) => (q.folder && Number.isInteger(q.giveSlots) ? [[q.folder, q.giveSlots!] as const] : [])),
    );
    const gives = giveSlotsByFolder.get(SWEEP_QUEST_FOLDERS[quest] ?? `quest_${quest}`);
    if (gives === undefined) return undefined;
    const pickups = slotsFor(QUEST_PICKUPS[quest] ?? [], []);
    return Math.min(28, Math.max(quest === 'upass' ? PASS_ORBS.length : MIN_PICKUP_SLOTS, gives + pickups));
}

/**
 * The quest inputs that leave the pack before the quest's first give (an `inv_add` of its folder). Tree Gnome Village
 * hands the six logs to Montai at ^tree_given_logs_montai; its first give, the orb, comes at ^tree_retrieved_orb after
 * the ballista (quest_tree.rs2:85), then the orbs (khazard_warlord.rs2:46) and the amulet (quest_tree.rs2:97).
 */
export const INPUTS_BEFORE_GIVES: Readonly<Record<string, readonly number[]>> = { tree: [1511] };

/** Whether every input row of a bank pass leaves the pack before the quest's first give (INPUTS_BEFORE_GIVES). */
export const inputsLeaveFirst = (quest: string, rows: readonly { id: number }[]): boolean =>
    rows.length > 0 && rows.every((r) => INPUTS_BEFORE_GIVES[quest]?.includes(r.id) ?? false);

/**
 * The work that a bank pass planned from the bank view has at the bank, or null when it has none: then the pass skips
 * the bank, and its shops and gathers start where the account stands. `pickupSlots` is set when every deposit only makes
 * room in the pack (depositPlan): the soft reserve of QUEST_PICKUP_SLOTS asks for them, and the quest needs fewer. A pass
 * with nothing to withdraw whose free slots hold the inputs and those pickup slots skips the bank (a Tree Gnome Village
 * pass walked 90 tiles to Ardougne North Bank to deposit 4 tools with 9 slots free, 6 inputs and 3 slots of gives).
 * `inputsFirst` (inputsLeaveFirst) says every input leaves the pack before the first give: then the pass needs room for
 * the larger of the two, not their sum.
 */
export function bankPassWork(pass: { deposits: readonly Item[]; withdraw: readonly Item[]; free: number; required: number; pickupSlots?: number; inputsFirst?: boolean }): string | null {
    const room = pass.inputsFirst ? Math.max(pass.required, pass.pickupSlots ?? 0) : pass.required + (pass.pickupSlots ?? 0);
    const roomOnly = pass.pickupSlots !== undefined && !pass.withdraw.length && pass.free >= room;
    if (pass.deposits.length && !roomOnly) return 'deposit';
    if (pass.withdraw.length) return 'withdraw';
    if (pass.free < pass.required) return 'capacity';
    return null;
}

/** A spawn this near is beside the account, and a bank past the second distance is a trip of its own. */
const BESIDE_SPAWN_TILES = 15, FAR_BANK_TILES = 60;
/**
 * The spawn gathers that a bank pass takes before it leaves for a far bank: a spawn lies beside the account and the pack
 * has the slots. FastHaggis relogged beside the Barbarian Outpost planks with 4 of 6, and a top-up of 2 sharks sent it to
 * Varrock and back (bench extra:sweep-routequest-planks-resume).
 */
export function besideGathers<G extends Gather>(gathers: readonly G[], sets: readonly (readonly Tile[] | null)[], here: Tile, bank: Tile | undefined, free: number): G[] {
    if (!bank || cheb(here, bank) <= FAR_BANK_TILES) return [];
    const out: G[] = [];
    let left = free;
    for (const [i, g] of gathers.entries()) {
        if (g.how !== 'spawn' || g.count > left || !sets[i]?.some((t) => t.level === here.level && cheb(t, here) <= BESIDE_SPAWN_TILES)) continue;
        out.push(g);
        left -= g.count;
    }
    return out;
}

/**
 * A bank pass that deposits an item and withdraws the same item ends with the same pack as a pass that does neither:
 * the deposit only made room for the withdrawal. The bank-view check nets the two before it decides to walk to a bank
 * (a gobdip rerun after a shop wait deposited 5 salmon, withdrew 5 salmon, and walked 217 ticks to Draynor Bank for
 * it). A deposit of all (count -1) counts what the pack holds.
 */
export function netBankPass(deposits: readonly Item[], withdraw: readonly Item[], pack: readonly Item[]): { deposits: Item[]; withdraw: Item[] } {
    const want = new Map<number, number>();
    for (const w of withdraw) want.set(w.id, (want.get(w.id) ?? 0) + w.count);
    const outDeposits: Item[] = [];
    for (const d of deposits) {
        const wanted = want.get(d.id) ?? 0;
        if (wanted <= 0) {
            outDeposits.push({ id: d.id, count: d.count });
            continue;
        }
        const deposit = d.count < 0 ? countItems(pack, d.id) : d.count;
        const both = Math.min(deposit, wanted);
        want.set(d.id, wanted - both);
        if (deposit > both) outDeposits.push({ id: d.id, count: deposit - both });
    }
    const outWithdraw: Item[] = [];
    for (const w of withdraw) {
        const left = want.get(w.id) ?? 0;
        if (left <= 0) continue;
        outWithdraw.push({ id: w.id, count: left });
        want.set(w.id, 0);
    }
    return { deposits: outDeposits, withdraw: outWithdraw };
}

export const MAX_HOP = 180;
export const HOP_GAIN = 50;
export const cheb = (a: Tile, b: Tile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

export function hopsTo(from: Tile, to: Tile, hubs: readonly Tile[] = [...BANKS, { x: 3222, z: 3218, level: 0 }]): Tile[] {
    const out: Tile[] = [];
    let at = from;
    for (let i = 0; i < 12; i++) {
        const curDist = cheb(at, to);
        if (curDist <= MAX_HOP) break;
        const maxToDist = curDist - HOP_GAIN;
        let next: Tile | undefined;
        let bestScore = Infinity;
        for (let hIdx = 0; hIdx < hubs.length; hIdx++) {
            const h = hubs[hIdx]!;
            if (h.level !== to.level) continue;
            const dFrom = cheb(at, h);
            if (dFrom > MAX_HOP) continue;
            const dTo = cheb(h, to);
            if (dTo > maxToDist) continue;
            const score = dFrom + dTo;
            if (score < bestScore) {
                bestScore = score;
                next = h;
            }
        }
        if (!next) break;
        out.push(next);
        at = next;
    }
    return out;
}

/** The Chebyshev length of the walk through `hops` to `to`: a lower bound on the tiles of that ground walk. */
export function hopRouteLength(from: Tile, to: Tile, hops: readonly Tile[]): number {
    let at = from, n = 0;
    for (const h of hops) {
        n += cheb(at, h);
        at = h;
    }
    return n + cheb(at, to);
}

/**
 * Whether a long surface walk follows its route plan (`planCost` tiles) in place of the ground walk. A plan with a
 * travel edge, or 20 tiles shorter than the straight line, wins. Past MAX_HOP the ground walk goes through bank hubs
 * (hopsTo), and the plan wins there too: it is the shortest walk on the same tiles, and the hub walk can only be
 * longer. hopRouteLength is a Chebyshev lower bound of the hub walk, not its length: heroes-quest's hub walk Varrock
 * west bank -> Edgeville bank -> Falador took 389 tiles against a 259-tile plan and a 239-tile bound, and
 * rune-mysteries' Varrock -> Wizards' Tower hub walk took 549 tiles against a 343-tile plan and a 237-tile bound.
 */
export function plannedWalkFirst(planCost: number, travel: boolean, from: Tile, to: Tile, hops: readonly Tile[]): boolean {
    if (travel || planCost + 20 < cheb(from, to)) return true;
    return hops.length > 0;
}

export const UNDERGROUND = 6400;
export const surfaceOf = (t: Tile): Tile => (t.z >= UNDERGROUND ? { ...t, z: t.z - UNDERGROUND } : t);

// Crossing White Wolf Mountain between the Kandarin coast (x <= 2845) and Taverley/Asgarnia (x >= 2875)
// adds ~190 walk tiles over Chebyshev distance (Taverley 2924,3485 -> Catherby Bank 2809,3441 is 115 cheb
// but 304 actual path tiles, whereas Falador West Bank 2947,3368 is 117 cheb and ~120 path tiles).
export const WHITE_WOLF_MOUNTAIN_PENALTY = 190;
export function crossesWhiteWolfMountain(from: Tile, to: Tile): boolean {
    if (from.level !== 0 || to.level !== 0) return false;
    if (from.z < 3270 || from.z >= 4000 || to.z < 3270 || to.z >= 4000) return false;
    return (from.x >= 2875 && to.x <= 2845) || (from.x <= 2845 && to.x >= 2875);
}

const KARAMJA_FERRY_COST = 40;
const KARAMJA_EXIT_BRIMHAVEN = { from: { x: 2772, z: 3234, level: 0 }, to: { x: 2683, z: 3271, level: 0 } } as const;
const KARAMJA_EXIT_MUSA = { from: { x: 2954, z: 3147, level: 0 }, to: { x: 3029, z: 3217, level: 0 } } as const;

/** A bank at most this many tiles farther than the nearest one is as near: the way after the bank decides. */
const BANK_NEAR_TIE = 12;
/**
 * The banks in the order of the way to them. With `onward` (the first stop after the bank) and an account, the banks that
 * are as near as the nearest one go in the order of the whole way: south of Al Kharid the Falador Teleport lands beside a
 * bank, and the Al Kharid bank is as near and on the way to Shantay Pass. The way after the bank can start with a cast,
 * because the bank stop packs the runes. So a bank that is only nearer to that stop on foot does not win.
 */
export function nearestBanks(at: Tile, actor?: Account, edges?: readonly Travel[], onward?: Tile): Tile[] {
    const inPocket = at.z >= 4000 && at.z < UNDERGROUND;
    const travelEdges = actor || inPocket ? (edges ?? loadTravel()) : [];
    // An isolated instance pocket (e.g. Fire Altar 2584,4840 after rc-fire-yanille) has no local bank;
    // rank surface banks from its exit portal rather than an unreachable z>=4000 cellar like Mage Arena Bank.
    const pocketExit = inPocket && !BANKS.some(b => b.level === at.level && cheb(at, b) <= 64)
        ? travelEdges.find(t => t.from && t.from.level === at.level && cheb(at, t.from) <= 40 && t.to.z < 4000)?.to
        : undefined;
    const here = pocketExit ?? surfaceOf(at);
    // An upstairs quest finish can have no bank on that floor, or only a bank in a
    // different building across the map. Keep local upstairs banks, otherwise rank
    // surface destinations. The guarded walker still starts at the actual level.
    const a = here.level !== 0 && !BANKS.some(b => b.level === here.level && cheb(here, b) <= 40)
        ? { ...here, level: 0 } : here;
    const landings = actor ? travelEdges.filter((t) => t.from === null && t.to.level === a.level && travelAllowed(t, actor)) : [];
    const directWalkDist = (from: Tile, to: Tile) => cheb(from, to) + (crossesWhiteWolfMountain(from, to) ? WHITE_WOLF_MOUNTAIN_PENALTY : 0);
    // From Karamja to a mainland bank, price the actual ferry exits (Brimhaven->Ardougne and Musa Point->Port Sarim)
    // rather than straight-line ocean Chebyshev, which falsely ranks Yanille Bank closer than Ardougne South Bank.
    const walkDist = (from: Tile, to: Tile) => {
        if (from.level === 0 && to.level === 0 && onKaramja(from) && !onKaramja(to) && to.z < 4000) {
            return Math.min(
                cheb(from, KARAMJA_EXIT_BRIMHAVEN.from) + KARAMJA_FERRY_COST + directWalkDist(KARAMJA_EXIT_BRIMHAVEN.to, to),
                cheb(from, KARAMJA_EXIT_MUSA.from) + KARAMJA_FERRY_COST + directWalkDist(KARAMJA_EXIT_MUSA.to, to),
            );
        }
        return directWalkDist(from, to);
    };
    const score = (bank: Tile) => Math.min(walkDist(a, bank), ...landings.map((t) => t.cost + directWalkDist(t.to, bank)));
    const banks = knownBankRecordsFor(at).filter((b) => b.level === a.level && (b.z < 4000 || cheb(at, b) <= 64)).sort((x, y) => score(x) - score(y));
    if (!onward || !actor || inPocket || onward.level !== 0 || onward.z >= 4000 || !banks.length) return banks;
    const cast = Math.min(...travelEdges.filter((t) => t.kind === 'spell' && t.from === null && t.to.level === 0
        && travelAllowed(t, { ...actor, counts: { ...actor.counts, ...Object.fromEntries(t.runes.map((r) => [r.item, r.count])) } }))
        .map((t) => t.cost + directWalkDist(t.to, onward)));
    const nearest = score(banks[0]!), over = (bank: Tile) => score(bank) + Math.min(walkDist(bank, onward), cast);
    const tied = banks.filter((b) => score(b) <= nearest + BANK_NEAR_TIE).sort((x, y) => over(x) - over(y));
    return [...tied, ...banks.slice(tied.length)];
}

/** The bank on Etceteria (banker misc_banker 1360 at 2621,3895 across the counter). The bank records do not list it. */
export const ETCETERIA_BANK: Tile = { x: 2619, z: 3895, level: 0 };

/**
 * The bank on the far side of the boat for Throne of Miscellania: from Rellekka the way to the quest start passes no
 * other bank, and the nearest one on the mainland (Seers' Village) is about 180 tiles back. Only from Rellekka or from
 * the isles; from anywhere else the nearest bank is on the way.
 */
export function questIsleBank(quest: string, at: Tile): Tile | undefined {
    if (quest !== 'misc') return undefined;
    if (landmass(at) === 'isles') return ETCETERIA_BANK;
    const inRellekka = at.z < UNDERGROUND && at.x >= 2590 && at.x <= 2720 && at.z >= 3620 && at.z <= 3740;
    return inRellekka ? ETCETERIA_BANK : undefined;
}

/** The coins the Flower Girl approval takes (quest-misc.ts FLOWER_TARGET_COINS), with the flowers and the sickle. */
export const MISC_ISLE_COINS = 3345;

/**
 * Throne of Miscellania's need at the Etceteria bank: the coins of the Flower Girl approval and the runes of the
 * Camelot Teleport at the end, so that quest-misc.ts makes no second trip to the same bank. Coins come only when the
 * account owns them all, and runes only beyond the reserve of the later rows.
 */
export function miscIsleBankNeeds(
    base: ReadonlyMap<number, number>, pack: readonly Item[], bank: readonly Item[], magic: number,
    reserve: Readonly<Record<string, number>> | undefined,
): Map<number, number> {
    const out = new Map(base);
    const owned = (id: number) => countItems(pack, id) + countItems(bank, id);
    if (owned(COINS) >= MISC_ISLE_COINS) out.set(COINS, Math.max(out.get(COINS) ?? 0, MISC_ISLE_COINS));
    if (magic >= 45 && owned(563) - (reserve?.lawrune ?? 0) >= 1 && owned(556) - (reserve?.airrune ?? 0) >= 5) {
        out.set(563, Math.max(out.get(563) ?? 0, 1));
        out.set(556, Math.max(out.get(556) ?? 0, 5));
    }
    return out;
}

const BONES = 526;
/** The runes of Demon Slayer's Lumbridge Teleport to the bones and its Varrock Teleport from the Wizards' Tower. */
const DEMON_CASTS: readonly Item[] = [{ id: 563, count: 2 }, { id: 556, count: 6 }, { id: 554, count: 1 }, { id: 557, count: 1 }];
/** Bones that quest-demon.ts takes from the men of Lumbridge when the bank holds fewer than 25. */
export const DEMON_BONES_FROM_MEN = 5;

/**
 * Demon Slayer with the bones left in the bank. 25 bones from Varrock fill the pack, so the runes stay behind: the bot
 * walks 394 tiles from Sir Prysin to the Wizards' Tower and then to Draynor for the runes of its way back. With the runes in the
 * pack it casts to Lumbridge, takes the bones at the Draynor bank on the way (267 tiles) and casts from the tower.
 */
export function demonBankBoneNeeds(
    base: ReadonlyMap<number, number>, pack: readonly Item[], bank: readonly Item[], magic: number, spendableLaws: number,
): Map<number, number> {
    const out = new Map(base);
    const bones = base.get(BONES) ?? 0, owned = (id: number) => countItems(pack, id) + countItems(bank, id);
    if (!bones || magic < 31 || spendableLaws < 2 || countItems(pack, BONES) >= bones || bones - owned(BONES) > DEMON_BONES_FROM_MEN) return out;
    if (DEMON_CASTS.some((r) => owned(r.id) < r.count)) return out;
    // The runes and the bones of the men need free slots before the Draynor bank empties the pack. The bank stop makes room
    // for the runes and for two pickups, so more missing bones need a pack with room for them.
    const newStacks = DEMON_CASTS.filter((r) => !countItems(pack, r.id)).length, missing = Math.max(0, bones - owned(BONES));
    if (missing > 2 && pack.length + newStacks + missing > 28) return out;
    out.delete(BONES);
    for (const r of DEMON_CASTS) out.set(r.id, Math.max(out.get(r.id) ?? 0, r.count));
    return out;
}

/**
 * The runes that a full pack of Demon Slayer leaves in the bank. The 25 bones, a weapon for the bones that the account still
 * kills for, the coins and the law and fire rune of the Varrock Teleport need 29 slots. quest-demon.ts takes the runes at the
 * Draynor bank on its way back when the pack cannot cast.
 */
export function demonRunesForBones(quest: string, rows: readonly Item[]): number[] {
    return quest === 'demon' && rows.some((r) => r.id === BONES) ? DEMON_CASTS.map((r) => r.id).filter((id) => rows.some((r) => r.id === id)) : [];
}

const CLAY = 434, SOFT_CLAY = 1761, PINK_SKIRT = 1013;

/**
 * Prince Ali Rescue's clay and pink skirt with Demon Slayer's kit. The clay rocks south-west of Varrock are 73 tiles from its
 * west bank and Thessalia stands 13 tiles from Gypsy Aris. After the wool, the clay took a walk of 300 tiles to
 * Rimmington and the skirt a teleport back to Varrock. With 25 bones in the pack there is no room for them.
 */
export function princeKitNeeds(base: ReadonlyMap<number, number>, pack: readonly Item[], bank: readonly Item[], upcoming: readonly string[]): Map<number, number> {
    const out = new Map(base), owned = (id: number) => countItems(pack, id) + countItems(bank, id);
    if (base.has(BONES) || countItems(pack, BONES) > 5 || !upcoming.includes('prince')) return out;
    if (!owned(CLAY) && !owned(SOFT_CLAY)) out.set(CLAY, 1);
    if (!owned(PINK_SKIRT)) out.set(PINK_SKIRT, 1);
    return out;
}

export function eatAtFor(maxHp: number): number {
    return Math.max(10, Math.floor(maxHp * 0.6));
}

export const FAR_SELLER = 800;

export function travelDistance(from: Tile, to: Tile): number {
    return cheb(from, to) + (crossesSea(from, to) ? SEA : 0);
}

// The Kharidian Desert south of the Shantay Pass. Each southbound crossing of the gate consumes a Shantay pass
// (knowledge/npc-travel.json shantay_guard_still); the northbound way is free.
export const SHANTAY_PASS = 1854;
export const inKharidDesert = (t: Tile) => t.level === 0 && t.x >= 3130 && t.x <= 3520 && t.z >= 2880 && t.z <= 3115;

// Items a quest start behind an item gate needs when the account is outside the gate. The preset starts inside, so its
// inventory does not hold them.
export const QUEST_TRAVEL_ITEMS: Record<string, readonly { id: number; inside: (t: Tile) => boolean }[]> = {
    desertrescue: [{ id: SHANTAY_PASS, inside: inKharidDesert }],
};
export function questTravelItems(quest: string, at: Tile, start: Tile): Item[] {
    return (QUEST_TRAVEL_ITEMS[quest] ?? []).filter((g) => g.inside(start) && !g.inside(at)).map((g) => ({ id: g.id, count: 1 }));
}

// With `chance` (the live stock chance of each seller, sellerStockChance) the order is by shopVisitCost: the travel, then
// a logged-out retry for each expected miss. A shelf that other players camp goes after a stocked one less than its
// retry cost farther (Jatix's vial, 5 of 30 opens: 59 tiles). A seller with chance 0 goes last, by travel.
export function sellersByTravel<S extends { tile: Tile }>(
    sellers: readonly S[],
    at: Tile,
    dest?: Tile,
    acct?: Pick<Account, 'skills'>,
    chance?: (seller: S) => number,
): S[] {
    const magic = acct?.skills?.magic;
    const reachable = typeof magic === 'number' && magic < MAGIC_GUILD.magic && !inMagicGuild(at)
        ? sellers.filter((s) => !inMagicGuild(s.tile))
        : sellers;
    const boats = (a: Tile, b: Tile) => (eastOfArdougne(a, b, acct) ? 1 : 0);
    // A seller across the Shantay Pass costs a pass that the quest start needs.
    const gate = (t: Tile) => (inKharidDesert(t) !== inKharidDesert(at) ? SEA : 0);
    const cost = (t: Tile) =>
        gate(t) +
        (dest
            ? detour([at, dest], t) + SEA * Math.max(0, boats(at, t) + boats(t, dest) - boats(at, dest))
            : travelDistance(at, t) + SEA * boats(at, t));
    if (!chance) return [...reachable].sort((a, b) => cost(a.tile) - cost(b.tile));
    const keyed = reachable.map((s) => ({ s, travel: cost(s.tile), reach: shopVisitCost({ chance: chance(s), travel: cost(s.tile) }) }));
    return keyed.sort((a, b) => (a.reach === b.reach ? a.travel - b.travel : a.reach - b.reach)).map((k) => k.s);
}

export function nearestBank(at: Tile): Tile {
    let best: Tile | undefined;
    let bestDist = Infinity;
    for (let i = 0; i < BANKS.length; i++) {
        const b = BANKS[i]!;
        if (b.level !== at.level) continue;
        const d = Math.max(Math.abs(b.x - at.x), Math.abs(b.z - at.z)) + (crossesWhiteWolfMountain(at, b) ? WHITE_WOLF_MOUNTAIN_PENALTY : 0);
        if (d < bestDist) {
            bestDist = d;
            best = b;
        }
    }
    return best ?? BANKS[0]!;
}

export const WEST_ARDOUGNE = {
    hqDoor: { id: 2036, x: 2551, z: 3320 },
    upDoor: { id: 2034, x: 2547, z: 3325 },
    gate: { id: 2060, x: 2551, z: 3325 },
    stairsTop: { id: 1740, x: 2543, z: 3325 },
    stairsDoor: { x: 2546, z: 3325 },
    // The open stairs door (loc 1531): the server adds it at 2547,3325 on the south edge (doors.rs2 open_door, angle
    // 2 + 1). With a chair at 2548,3325 it walls the doorway tile off from the HQ, so the exit shuts it from that tile.
    stairsLeaf: { x: 2547, z: 3325 },
    kilron: { id: 349, x: 2556, z: 3266 },
    // plaguemanholeclosed and plaguemanholeopen, and the mud pile at the garden end of the sewer.
    manhole: { ids: [2543, 2544], x: 2529, z: 3303 },
    mudPile: { id: 2533, x: 2561, z: 9738 },
    landing: { x: 2559, z: 3267 },
    teleport: { comp: 'magic:ardougne_teleport', x: 2661, z: 3301 },
} as const;
export const inWestArdougne = (p: { x: number; z: number }) => p.x >= 2496 && p.x <= 2557 && p.z >= 3264 && p.z <= 3335;

export const ELENA_HOUSE = { door: { id: 2054, x: 2592, z: 3339 }, outside: { x: 2592, z: 3339, level: 0 } } as const;
export const inElenaHouse = (p: { x: number; z: number; level: number }) =>
    p.level === 0 && p.x >= 2589 && p.x <= 2594 && p.z >= 3334 && p.z <= 3338;

export const MANOR_FOOD = { id: 272, x: 3108, z: 3356, level: 1 };
export const MANOR_POISON = { id: 273, x: 3097, z: 3366, level: 0 };
export const manorFoodNeed = (quest: string, missing: readonly Item[]) =>
    quest === 'haunted' && missing.some((m) => m.id === MANOR_FOOD.id && m.count === 1);
export const manorPoisonNeed = (quest: string, missing: readonly Item[]) =>
    quest === 'haunted' && missing.some((m) => m.id === MANOR_POISON.id && m.count === 1);
export const leaveToManorTrip = <G extends { id: number }>(gathers: readonly G[], manorFood: boolean, manorPoison = false): G[] =>
    gathers.filter((g) => !(manorFood && g.id === MANOR_FOOD.id) && !(manorPoison && g.id === MANOR_POISON.id));

export const HECKEL_DUST = { id: 1975, coins: 106, ground: { x: 2493, z: 3488, level: 0 }, ladder: { x: 2466, z: 3495 } };
export const heckelDustNeed = (quest: string, missing: readonly Item[]) =>
    quest === 'elena' && missing.some((m) => m.id === 1975 && m.count === 1);
export const groundShopNeeds = (quest: string, missing: readonly Item[]) =>
    missing.filter((m) => !(heckelDustNeed(quest, missing) && m.id === 1975));

/**
 * A buy whose count holds spares (the gather plan's `still` items with `spare`, packages/core/src/gather/sources.ts)
 * needs only the rest: `atLeast` ends the buy at a drained shelf with no restock wait (sweep-travel.ts buyFromShops).
 * The Knight's Sword pie plans 3 Redberries for 1 pie; Wydin keeps 1.
 */
export function spareBuys<B extends { id: number; count: number; atLeast?: number }>(buys: B[], still: readonly { id: number; count: number; spare?: number }[]): B[] {
    const spare = new Map<number, number>();
    for (const m of still) if (m.spare) spare.set(m.id, (spare.get(m.id) ?? 0) + m.spare);
    for (const b of buys) {
        const n = spare.get(b.id);
        if (n) b.atLeast = Math.max(0, Math.min(b.atLeast ?? b.count, b.count - n));
    }
    return buys;
}

export const JIMINUA: Tile = { x: 2767, z: 3122, level: 0 };
export const KARAMJA: Pt[] = [
    [2774, 3228, 3],
    [2800, 3200, 5],
    [2850, 3175, 5],
    [2920, 3160, 5],
    [2956, 3146, 3],
];
export const JIMINUA_FROM_BRIMHAVEN: Pt[] = [
    [2774, 3228, 2],
    [2800, 3200, 3],
    [2790, 3160, 3],
    [JIMINUA.x, JIMINUA.z, 2],
];
export const SARIM_NORTH: Pt[] = [
    [3047, 3237, 3],
    [3060, 3265, 3],
    [3089, 3266, 2],
    [3100, 3285, 3],
    [3180, 3258, 3],
];
export const SWEEP_PLAN_BUDGET_MS = 15_000;
export const SEERS_ALTAR = { id: 409, x: 2694, z: 3462, level: 0, stand: { x: 2695, z: 3462, level: 0 } } as const;
export const PRAYER_QUESTS: Record<string, number> = {
    dragon: 43,
    merlin: 30,
    grail: 60,
    viking: 43,
    ikov: 37,
    magearena: 37,
    hauntedmine: 40,
    horror: 40,
    eadgar: 40,
    troll: 43,
    trolllove: 43,
    // Witch's House: quest-ball.ts fails at its Protect from Melee step with no points ("You need to recharge your prayer
    // at an altar", hosted run 47489620475 seed 7, 0 points); seeds 8 and 9 used 1 of 42.
    ball: 10,
    // Protect from Melee stays on in the two fights of The Feud: up to 134 and 118 ticks, a point for each 5.
    feud: 60,
};
/** True when the quest passes an altar before its first fight: The Fremennik Trials pray in Seers' Village (quest-viking.ts east2). */
export const praysOnTheWay = (quest: string, stage = 0): boolean => quest === 'viking' && stage < 3;
export const prayerShort = (points: number, level: number, wanted: number) => points < Math.min(level, wanted);
/**
 * With the prayer guard: the most points that a quest used from its start to its first altar, or to its end. Protect
 * costs 1 point for each 5 ticks, and a flick saves nothing. The sweep wants a quarter more, at least 5 (prayerWanted).
 * Merlin's Crystal holds the points of Holy Grail too, because both start at Camelot. The Grand Tree and Monkey Madness
 * restore points on their way (quest-grandtree.ts demonChurch, quest-mm.ts churchStop).
 */
export const GUARDED_USED: Readonly<Record<string, number>> = {
    ball: 24, chompybird: 10, crest: 10, desertrescue: 10, dragon: 47, druidspirit: 43, elemental: 3, grail: 21, grandtree: 4, hero: 23,
    horror: 32, ikov: 29, itwatchtower: 19, legends: 29, merlin: 26, regicide: 29, routequest: 15, scorpion: 10, troll: 45, upass: 7,
    vampire: 3, zombiequeen: 37, arena: 35, tree: 34, feud: 50, roving: 28, dwarfrock: 18,
};
/** The points before the last trip to the demon of The Grand Tree: 9 for the cutscene, up to 26 for the demon, and 12 for
 *  the archers of Monkey Madness, which follows. */
export const GRANDTREE_DEMON_POINTS = 47;
// The prayer points that the sweep restores at an altar before a quest: GUARDED_USED, PRAYER_QUESTS, or for a fight
// quest whose Prayer level covers its fights (prayerCovers on the base level) the points that the fights use with the
// margin. The sweep then stages no prayer potion, and the brain preflight (packages/workers/src/quest/bank-needs.ts),
// which sees only the base level, asks for none. A melee fire quest (fireQuestMelee) uses PRAYER_USED_MELEE, the same
// budget that removed its potions.
export const prayerWanted = (quest: string, level: number, melee = false, guard = false, stage = 0): number | undefined => {
    if (guard && level >= 43) {
        if (quest === 'grandtree' && stage >= 100 && stage < 140) return GRANDTREE_DEMON_POINTS;
        const used = GUARDED_USED[quest];
        if (used !== undefined) return used + Math.max(5, Math.ceil(used / 4));
    }
    if (PRAYER_QUESTS[quest] !== undefined) return PRAYER_QUESTS[quest];
    if (!prayerCovers(quest, level, melee, guard)) return undefined;
    // The cave monk of Lost City takes 95% of the points, so a fuller bar gives nothing: ZANARIS_PRAYER_MIN is enough.
    if (guard && (quest === 'zanaris' || quest === 'tbwt')) return 43;
    return ((melee ? PRAYER_USED_MELEE[quest] : undefined) ?? PRAYER_USED[quest])! + PRAYER_MARGIN;
};

let grid: Promise<PathLength> | undefined;
export const sameArea = async (a: Tile, b: Tile, load = () => rsPathLength()) => {
    if (a.level !== b.level) return false;
    const area = (await (grid ??= load())).areaOf;
    if (!area) return true;
    const x = area(a);
    const y = area(b);
    return x < 0 || y < 0 || x === y;
};

export function wayDown(transports: readonly Transport[], at: Tile): Tile {
    const downs = transports
        .filter((t) => t.from.level === at.level && t.to.level < at.level && cheb(t.from, at) <= 80)
        .sort((a, b) => cheb(a.from, at) - cheb(b.from, at));
    return downs[0]?.to ?? { x: at.x, z: at.z, level: 0 };
}

export function wayUp(transports: readonly Transport[], to: Tile, depth = 3): Tile {
    if (to.level === 0 || depth === 0) return { x: to.x, z: to.z, level: 0 };
    const up = transports
        .filter((t) => t.to.level === to.level && t.from.level < to.level && cheb(t.to, to) <= 80)
        .sort((a, b) => cheb(a.to, to) - cheb(b.to, to))[0];
    if (!up) return { x: to.x, z: to.z, level: 0 };
    return up.from.level === 0 ? up.from : wayUp(transports, up.from, depth - 1);
}

export function approachOf(transports: readonly Transport[], to: Tile): Tile {
    if (to.z < UNDERGROUND) return wayUp(transports, to);
    const down = transports
        .filter((t) => t.from.level === 0 && t.from.z < UNDERGROUND && t.to.z >= UNDERGROUND && t.to.level === to.level && cheb(t.to, to) <= 80)
        .sort((a, b) => cheb(a.to, to) - cheb(b.to, to))[0];
    return down ? { ...down.from } : { ...surfaceOf(to), level: 0 };
}

export const TAVERLEY_SIDE = (to: Tile) => to.level === 0 && to.x >= 2880 && to.x < 2960 && to.z >= 3400;
const BIG_WOLF: Tile = { x: 2840, z: 3497, level: 0 };
export const mountainClosed = (acct: Pick<Account, 'skills'>, hunters = loadHunters()) =>
    hunters.filter((h) => h.spawns.some((s) => s.x === BIG_WOLF.x && s.z === BIG_WOLF.z && s.level === BIG_WOLF.level)).some((h) => deadlyTo(h, acct.skills));
export const eastOfArdougne = (from: Tile, to: Tile, acct?: Pick<Account, 'skills'>) =>
    from.level === 0 &&
    from.z >= 3270 &&
    (from.x < 2800 || (from.x < 2860 && !!acct && mountainClosed(acct))) &&
    (to.x >= 2950 || (!!acct && TAVERLEY_SIDE(to) && mountainClosed(acct)));
// The other way: from Asgarnia or Misthalin to the coast west of White Wolf Mountain while its big wolves are deadly to
// the account. A strict account at combat 3 walking from Draynor to Baxtorian Falls was refused at Falador: "route
// danger to 2809,3441,0: Big Wolf 2840,3497 needs 0 heal of food (expected damage 116.8)" (hosted run 47475182638).
// The walker's route danger check credits no prayer, so this test does not either: at Prayer 47 mountainClosed calls the
// pass open while the walker refuses it at Falador (hosted run 47475928081).
export const mountainUnwalkable = (acct: Pick<Account, 'skills'>, hunters = loadHunters()) =>
    hunters.filter((h) => h.spawns.some((s) => s.x === BIG_WOLF.x && s.z === BIG_WOLF.z && s.level === BIG_WOLF.level))
        .some((h) => deadly(h, combatLevel(acct.skills), acct.skills.hitpoints ?? 10));
export const westOfMountain = (from: Tile, to: Tile, acct: Pick<Account, 'skills'>) =>
    from.level === 0 && from.z < 4000 && (from.z >= 3270 ? from.x >= 2880 : from.x >= 2950 && from.z >= 3180) &&
    to.level === 0 && to.z >= 3270 && to.z < 4000 && to.x < 2860 && mountainUnwalkable(acct);
export const BOAT_FARES = 60;

export function jungleFare(quest: string | undefined, here: Tile, goal: Tile): number {
    return (quest === 'zombiequeen' || quest === 'junglepotion') && here.level === 0 && goal.level === 0 &&
        here.x >= 2400 && here.x <= 2700 && here.z >= 3000 && here.z <= 3400 &&
        goal.x >= 2760 && goal.x <= 2890 && goal.z >= 2940 && goal.z <= 3100 ? 30 : 0;
}

// From Ardougne North the baker is on the eastbound leg to Catherby. Keep
// the planned bread spawn if the nearby shop cannot supply the loaf immediately.
export function merlinBaker(quest: string, at: Tile, gathers: readonly Gather[], buy: Buy | undefined, coins: number): Buy | undefined {
    if (quest !== 'merlin' || at.level !== 0 || buy?.id !== 2309 || buy.npcId !== 571 || buy.count !== 1
        || cheb(at, buy.tile) > 50 || coins < BOAT_FARES + 100
        || !gathers.some(g => g.id === 2309 && g.how === 'spawn' && g.count === 1)) return;
    return { ...buy, alts: [], atLeast: 0 };
}

// Tribal Totem ends in Brimhaven. A bank pass from there sails to Ardougne.
// Take the missing cure before sailing so the shop leg needs no return voyage.
export function scorpionShopBeforeBank(quest: string, at: Tile, pack: readonly Item[], shop: { buys: readonly Buy[]; coins: number }): boolean {
    if (quest !== 'scorpion' || at.level !== 0 || cheb(at, JIMINUA) > PRESTAGE_REACH || pack.length >= 28) return false;
    const buy = shop.buys[0];
    return shop.buys.length === 1 && buy?.id === 175 && buy.count === 1 && buy.npcId === 560
        && countItems(pack, COINS) >= shop.coins + BOAT_FARES;
}

export type Buy = {
    id: number;
    count: number;
    name: string;
    npcId: number;
    npc: string;
    tile: Tile;
    alts?: { npc: string; npcId: number; tile: Tile }[];
    atLeast?: number;
    /** Cast runes that this buy takes in its place at an open shelf without the rest of the count (castSwapAt). */
    swaps?: readonly CastSwap[];
    /** Called after buyFromShops bought a swap, so that the caller changes its need to the swap's runes. */
    onSwap?: (to: CastSwap) => void;
};

/**
 * The next spell down for a quest fight: its cast rune and count, and the pack totals of its other runes (`with`).
 * Live IronKilt plan-70 (Haunted Mine): the Magic Guild shelf read 0 blood and 1000 chaos, and the sweep ended
 * `bought 0 of 40 Blood rune from 1 sellers wait_offline=1500`, which costs a relog.
 */
export type CastSwap = { readonly id: number; readonly count: number; readonly name: string; readonly with: readonly Item[] };

/**
 * The first swap that the open shelf and the pack can fill, or null. A buy takes a swap only when the shelf has fewer
 * of its own item than the `short` count. `shelf` is the open shop's count of an item and `held` the pack's count.
 */
export function castSwapAt(
    b: Pick<Buy, 'id' | 'swaps'>,
    short: number,
    shelf: (id: number) => number,
    held: (id: number) => number,
): CastSwap | null {
    if (short <= 0 || !b.swaps?.length || shelf(b.id) >= short) return null;
    return b.swaps.find((w) => [{ id: w.id, count: w.count }, ...w.with].every((i) => held(i.id) + shelf(i.id) >= i.count)) ?? null;
}

export function scorpionCureJourney(from: Tile, b: Pick<Buy, 'id' | 'count' | 'npcId' | 'tile'>): 'sarim' | 'ardougne' | null {
    if (b.id !== 175 || b.count !== 1 || b.npcId !== 560 || b.tile.level !== 0 || b.tile.x !== JIMINUA.x || b.tile.z !== JIMINUA.z || from.level !== 0) {
        return null;
    }
    if (from.x >= 2950 && from.x <= 3280 && from.z >= 3190 && from.z <= 3500) return 'sarim';
    if (from.x >= 2540 && from.x <= 2630 && from.z >= 3070 && from.z <= 3110) return 'ardougne';
    if (from.x === 2655 && from.z === 3283) return 'ardougne';
    return null;
}

// The Jiminua corridor walks one floor. A shop pass that buys runes from the Magic Store owner (2595,3087,1) first
// leaves the account upstairs in the guild, where no cure journey starts (route run 48216282627 seed 7:
// QUEST_SWEEP_SELLER_FAR from 2595,3088,1). The ground tile outside the east door is in the Yanille entry box.
export const MAGIC_GUILD_EAST_OUTSIDE: Tile = { x: 2598, z: 3087, level: 0 };
export function scorpionCureExit(from: Tile): Tile | null {
    return inMagicGuild(from) && from.level !== 0 ? MAGIC_GUILD_EAST_OUTSIDE : null;
}

// A teleport that a quest script casts mid-quest, walked by an account that cannot cast it (quest-lib teleport): The
// Grand Tree's Varrock Teleport (Magic 25, 1 law rune) from the Karamja shipyard at stage 100 (quest-grandtree.ts).
// The walk takes the Karamja boat to Port Sarim, so the sweep withdraws a fare. A strict account has no law runes
// (other bot farms empty the rune shops); with 0 coins the walk found no route (hosted run 47445321395, seeds 7, 8, 9:
// WALK_KARAMJA_FARE ... coins=0, then WALK_NO_ROUTE from 2938,3106).
export const QUEST_TELEPORT_WALKS: Record<string, { magic: number; law: number; walks?: number }> = {
    grandtree: { magic: 25, law: 1 },
    grail: { magic: 45, law: 8, walks: 2 },
};
export const teleportWalkFare = (quest: string, magic: number, laws: number): number => {
    const t = QUEST_TELEPORT_WALKS[quest];
    return t && (magic < t.magic || laws < t.law) ? BOAT_FARES * (t.walks ?? 1) : 0;
};

export const fares = (from: Tile, targets: readonly Tile[], acct?: Pick<Account, 'skills'>, scorpionBuys: readonly Buy[] = []) =>
    (targets.some((t) => eastOfArdougne(from, t, acct) || (!!acct && westOfMountain(from, t, acct))) ? BOAT_FARES : 0) +
    (scorpionBuys.some((b) => scorpionCureJourney(from, b)) ? BOAT_FARES : 0);

export const SARIM_LANDING: Tile = { x: 3029, z: 3217, level: 0 };
export const SHOP_TALK: Record<number, RegExp[]> = { 874: [/^yes i do/i] };
export const eastOfPass = (at: Tile, acct: Pick<Account, 'skills'>) =>
    at.level === 0 && at.z < 4000 && (at.z >= 3270 ? at.x >= 2880 || (at.x >= 2780 && at.z >= 3470) : at.x >= 2950) && mountainClosed(acct);

export const OBSERVATORY_FROM_ARDOUGNE: Pt[] = [
    [2657, 3275, 2],
    [2626, 3260, 2],
    [2588, 3243, 2],
    [2549, 3230, 2],
    [2527, 3240, 2],
    [2501, 3228, 2],
    [2481, 3204, 2],
    [2466, 3180, 2],
    [2456, 3167, 2],
];

export function shopPlan(
    missing: readonly Item[],
    at: Tile,
    item: (id: number) => { debugname: string; name: string; cost: number } | undefined,
    seller: (debugname: string, at: Tile, count: number) => { npc: string; npcId: number; tile: Tile; stock?: number } | null,
    alts: (debugname: string, at: Tile, count: number) => { npc: string; npcId: number; tile: Tile; stock?: number }[] = () => [],
    // The seller's price of one unit at its base stock (its sell multiplier, shop.rs2 calc_shop_value), or undefined.
    unit: (debugname: string, seller: { npc: string; npcId: number; tile: Tile }, cost: number) => number | undefined = () => undefined,
) {
    const buys: Buy[] = [];
    const unsold: Item[] = [];
    const keyOf = (s: { npcId: number; tile: Tile }) => `${s.npcId}:${s.tile.x}:${s.tile.z}:${s.tile.level}`;
    type SellerCand = { npc: string; npcId: number; tile: Tile; stock?: number };
    const entries: { m: Item; it: { debugname: string; name: string; cost: number }; primary: SellerCand; cands: SellerCand[] }[] = [];
    for (const m of missing) {
        const it = item(m.id);
        const s = it && m.id !== COINS ? seller(it.debugname, at, m.count) : null;
        if (!it || !s) {
            unsold.push(m);
            continue;
        }
        const rawAlts = alts(it.debugname, at, m.count).filter((a) => m.count <= 1 || (a.stock !== undefined && a.stock >= m.count));
        const seen = new Set<string>([keyOf(s)]);
        const cands: SellerCand[] = [s];
        for (const a of rawAlts) {
            const k = keyOf(a);
            if (seen.has(k)) continue;
            seen.add(k);
            cands.push(a);
        }
        entries.push({ m, it, primary: s, cands });
    }
    const primaryKeys = new Set(entries.map((e) => keyOf(e.primary)));
    const coverByKey = new Map<string, number[]>();
    entries.forEach((e, idx) => {
        for (const c of e.cands) {
            const k = keyOf(c);
            const list = coverByKey.get(k);
            if (list) list.push(idx);
            else coverByKey.set(k, [idx]);
        }
    });
    // `coins` takes three times each item's value and 100 more, for stock that has run down; `floor` is the seller's
    // price at its base stock, below which a full shop cannot sell the order (shop.rs2 calc_shop_value). The price is the
    // value times the keeper's sell multiplier: Jiminua (1500) sells Antipoison(3), value 288, at 432.
    let coins = 0, floor = 0;
    for (let idx = 0; idx < entries.length; idx++) {
        const { m, it, primary, cands } = entries[idx]!;
        let chosen = primary;
        let bestCount = coverByKey.get(keyOf(primary))?.length ?? 1;
        for (const c of cands) {
            const k = keyOf(c);
            const covered = coverByKey.get(k) ?? [];
            const isExistingStop = primaryKeys.has(k);
            const maxPrimaryDist = covered.length ? Math.max(...covered.map((j) => travelDistance(at, entries[j]!.primary.tile))) : 0;
            if ((isExistingStop || (covered.length > bestCount && travelDistance(at, c.tile) <= maxPrimaryDist)) && covered.length > bestCount) {
                chosen = c;
                bestCount = covered.length;
            }
        }
        const chosenKey = keyOf(chosen);
        buys.push({
            id: m.id,
            count: m.count,
            name: it.name,
            npcId: chosen.npcId,
            npc: chosen.npc,
            tile: chosen.tile,
            alts: cands
                .filter((a) => keyOf(a) !== chosenKey)
                .map(({ npc, npcId, tile }) => ({ npc, npcId, tile }))
                .slice(0, 8),
        });
        // shop.rs2 calc_shop_value caps depleted-stock markup at +500% (-5000 / 1000) above shop_sell_multiplier (1000..1500),
        // so high-stock shared shops (stock >= 200, e.g. rune shops) can sell up to 6.5x base cost on live.
        const mult = (chosen.stock ?? 0) >= 200 ? 7 : 3;
        const full = Math.max(1, it.cost, unit(it.debugname, chosen, it.cost) ?? 0);
        coins += Math.max(mult * Math.max(1, it.cost), full) * m.count;
        floor += full * m.count;
    }
    return { buys, unsold, coins: buys.length ? coins + 100 : 0, floor };
}

export function detour(stops: readonly Tile[], t: Tile): number {
    if (stops.length < 2) return stops.length ? travelDistance(stops[0]!, t) : 0;
    let best = Infinity;
    for (let i = 1; i < stops.length; i++) {
        best = Math.min(best, travelDistance(stops[i - 1]!, t) + travelDistance(t, stops[i]!) - travelDistance(stops[i - 1]!, stops[i]!));
    }
    return best;
}

export function tourOrder(from: Tile, stops: readonly Tile[]): Tile[] {
    const out: Tile[] = [];
    const left = stops.slice();
    let at = from;
    while (left.length) {
        let bestIdx = 0;
        let bestDist = travelDistance(at, left[0]!);
        for (let i = 1; i < left.length; i++) {
            const d = travelDistance(at, left[i]!);
            if (d < bestDist) {
                bestDist = d;
                bestIdx = i;
            }
        }
        const next = left[bestIdx]!;
        left[bestIdx] = left[left.length - 1]!;
        left.pop();
        out.push(next);
        at = next;
    }
    return out;
}

// Ta Quir Priw Gnome Glider landings from the Grand Tree (knowledge/npc-travel.json, glider.constant:1..5).
export const GRAND_TREE_GLIDER_OVERHEAD = 60;
export const GRAND_TREE_GLIDER_LANDINGS: readonly Tile[] = [
    { x: 2850, z: 3497, level: 0 }, // Sindarpos (White Wolf Mountain)
    { x: 3320, z: 3430, level: 0 }, // Lemanto Andra (Digsite)
    { x: 3284, z: 3211, level: 0 }, // Kar-Hewo (Al Kharid)
    { x: 2971, z: 2969, level: 0 }, // Gandius (Karamja shipyard)
];

const inGrandTreeTrunk = (t: Tile) => t.x >= 2440 && t.x <= 2495 && t.z >= 3480 && t.z <= 3512;

export function tourLegCost(from: Tile, to: Tile, gliderUnlocked = false): number {
    const wwm = crossesWhiteWolfMountain({ ...from, level: 0 }, { ...to, level: 0 }) ? WHITE_WOLF_MOUNTAIN_PENALTY : 0;
    const walk = travelDistance(from, to) + wwm;
    if (gliderUnlocked && inGrandTreeTrunk(from) && to.z < UNDERGROUND) {
        let best = walk;
        for (const landing of GRAND_TREE_GLIDER_LANDINGS) {
            const fly = GRAND_TREE_GLIDER_OVERHEAD + travelDistance(landing, to);
            if (fly < best) best = fly;
        }
        return best;
    }
    return walk;
}

// The index of the stop to visit first on the shortest open path from `from` through every stop to `dest` (tourLegCost
// legs; every order up to TOUR_EXACT stops, nearest first past that). With no dest the path ends at its last stop.
// When The Grand Tree is complete (`gliderUnlocked`), legs leaving the Grand Tree price Ta Quir Priw's Gnome Glider
// landings so Death Plateau routes Ardougne Baker -> Blurberry Barman -> Sindarpos Glider -> Tostig instead of
// backtracking from the Grand Tree to Ardougne Market and walking through Yanille's Magic Guild portal.
export const TOUR_EXACT = 7;
export function nextBuyIndex(from: Tile, stops: readonly Tile[], dest?: Tile, gliderUnlocked = false): number {
    if (stops.length <= 1) return 0;
    const leg = (a: Tile, b: Tile) => tourLegCost(a, b, gliderUnlocked);
    if (stops.length > TOUR_EXACT) {
        let best = 0;
        for (let i = 1; i < stops.length; i++) if (leg(from, stops[i]!) < leg(from, stops[best]!)) best = i;
        return best;
    }
    let bestFirst = 0, bestCost = Infinity;
    const used = new Array<boolean>(stops.length).fill(false);
    const walk = (at: Tile, cost: number, depth: number, first: number) => {
        if (cost >= bestCost) return;
        if (depth === stops.length) {
            const total = cost + (dest ? leg(at, dest) : 0);
            if (total < bestCost) {
                bestCost = total;
                bestFirst = first;
            }
            return;
        }
        for (let i = 0; i < stops.length; i++) {
            if (used[i]) continue;
            used[i] = true;
            walk(stops[i]!, cost + leg(at, stops[i]!), depth + 1, depth === 0 ? i : first);
            used[i] = false;
        }
    };
    walk(from, 0, 0, 0);
    return bestFirst;
}

// A short buy whose next seller is farther than REQUEUE_REACH goes back on the tour as a buy of the rest from that seller,
// the sellers after it as its alts. Death Plateau's 10 bread: the Ardougne baker held 1, and Sigmund in Rellekka sells the
// other 9; the tour reaches him between the Gnome Stronghold and Burthorpe.
export const REQUEUE_REACH = 40;
/**
 * The alts of a requeued buy: the sellers after the far one, then the earlier sellers whose shelf read empty. A near
 * seller that ran out restocks (Jatix: 1 vial a 100 ticks, taverly.inv). When the far sellers are out of reach, the
 * requeued buy then still has that near seller, and every seller in reach reads drained: the buy ends in a logged-out
 * wait for the restock, not a failure (live IronKilt plan-16-dig-site: Jatix sold out, Obli and Jiminua out of reach).
 */
export function requeueAlts<T extends { npcId: number }>(sellers: readonly T[], k: number, drained: (npcId: number) => boolean): T[] {
    return [...sellers.slice(k + 1), ...sellers.slice(0, k).filter(c => drained(c.npcId))];
}
export function requeueBuy(b: Buy, next: { npc: string; npcId: number; tile: Tile }, after: readonly { npc: string; npcId: number; tile: Tile }[], got: number): Buy {
    const { atLeast, ...rest } = b;
    return {
        ...rest,
        count: Math.max(1, b.count - got),
        npc: next.npc,
        npcId: next.npcId,
        tile: next.tile,
        alts: after.map(({ npc, npcId, tile }) => ({ npc, npcId, tile })),
        ...(atLeast !== undefined ? { atLeast: Math.max(0, atLeast - got) } : {}),
    };
}

// A seller within AT_START tiles of the quest start (same level) is the sweep's last stop: the account goes there for
// the quest anyway. Shantay, 12 tiles from the Tourist Trap start at 3303,3112, sells its waterskins, pass and desert
// clothes: a buy there before the hammer and feather gathers walks west and back again.
export const AT_START = 20;
// The buys to make after the gathers: a seller at the start, of an item that no gather uses (`gatherInputs`: the gather
// tools and the ingredients of its recipes). With no gathers every buy is early.
export function buysAtStart(buys: readonly Buy[], start: Tile, gatherInputs: ReadonlySet<number>, gathers: number, reach = AT_START): { early: Buy[]; late: Buy[] } {
    const early: Buy[] = [], late: Buy[] = [];
    for (const b of buys) {
        const atStart = gathers > 0 && !gatherInputs.has(b.id) && b.tile.level === start.level
            && Math.max(Math.abs(b.tile.x - start.x), Math.abs(b.tile.z - start.z)) <= reach;
        (atStart ? late : early).push(b);
    }
    return { early, late };
}

// A step of the staging tour: the buys at one place in the tour, or the run of gathers up to the next buys.
export type StageStep = { buys: Buy[] } | { gathers: Gather[] };

// The staging tour of the early buys and the gathers as one tour. The gathers keep the order gatherItems gives them from
// `start` (killTourOrder over `sets`, their gatherTourTiles from start and end). A buy of a gather input (`gatherInputs`)
// stays before every gather. Each other buy goes, in plan order, to the place in the tour where tourCost (Chebyshev
// tiles from `start` through one tile of each stop to `end`) is least. The split tour is every buy first, then the
// gathers. The joint tour is used only when tourCost prices it at least STAGE_TOUR_MIN_GAIN tiles under the split tour.
// Route chain 50221659778 seed 7, Dragon Slayer from the Ardougne market: the split tour bought at Catherby, Burthorpe
// and Varrock, walked from Varrock to the planks north of Ardougne (planned cost 550), then to the Rimmington clay
// (planned cost 686): 1,487 ticks to stage.
export const STAGE_TOUR_MIN_GAIN = 20;
export function stageTour(
    buys: readonly Buy[],
    gathers: readonly Gather[],
    start: Tile,
    end: Tile,
    sets: readonly (readonly Tile[] | null)[],
    gatherInputs: ReadonlySet<number>,
): { steps: StageStep[]; split: number; joint: number } {
    const order = killTourOrder(gathers, start, end, sets);
    type Stop = { buy: Buy } | { gather: number };
    const tiles = (stops: readonly Stop[]) => stops.map((x) => ('buy' in x ? [x.buy.tile] : sets[order[x.gather]!] ?? null));
    const cost = (stops: readonly Stop[]) => tourCost(start, tiles(stops), end);
    const gatherStops: Stop[] = order.map((_, i) => ({ gather: i }));
    const splitStops: Stop[] = [...buys.map((buy) => ({ buy })), ...gatherStops];
    const free = buys.filter((b) => !gatherInputs.has(b.id));
    const insert = (base: readonly Stop[], buy: Buy): { stops: Stop[]; cost: number } => {
        let best: Stop[] = [...base, { buy }], bestCost = Infinity;
        for (let p = 0; p <= base.length; p++) {
            const tried = [...base.slice(0, p), { buy }, ...base.slice(p)], c = cost(tried);
            if (c < bestCost) { best = tried; bestCost = c; }
        }
        return { stops: best, cost: bestCost };
    };
    let stops: Stop[] = [...buys.filter((b) => gatherInputs.has(b.id)).map((buy) => ({ buy })), ...gatherStops];
    for (const buy of free) stops = insert(stops, buy).stops;
    // Each buy taken out and put back at its best place, until no move shortens the tour (at most a pass for each buy).
    for (let pass = 0; pass <= free.length; pass++) {
        let moved = false;
        for (const buy of free) {
            const now = cost(stops), again = insert(stops.filter((x) => !('buy' in x && x.buy === buy)), buy);
            if (again.cost < now) { stops = again.stops; moved = true; }
        }
        if (!moved) break;
    }
    const split = cost(splitStops), joint = cost(stops);
    const chosen = split - joint >= STAGE_TOUR_MIN_GAIN ? stops : splitStops;
    const steps: StageStep[] = [];
    for (const x of chosen) {
        const last = steps[steps.length - 1];
        if ('buy' in x) {
            if (last && 'buys' in last) last.buys.push(x.buy);
            else steps.push({ buys: [x.buy] });
        } else {
            const g = gathers[order[x.gather]!]!;
            if (last && 'gathers' in last) last.gathers.push(g);
            else steps.push({ gathers: [g] });
        }
    }
    return { steps, split, joint };
}

/**
 * Whether `sweep.ts` should execute the `stageTour` order instead of the default `[buys, gathers]` split order.
 * Accepts both interleaved tours (`steps.length > 2`) and reversed `[gathers, buys]` tours (e.g. Dragon Slayer
 * `split: 1895 -> joint: 1277`, Jungle Potion `split: 802 -> joint: 527`) whenever the gain meets `STAGE_TOUR_MIN_GAIN`.
 */
export function useStageTour(tour: { steps: readonly StageStep[]; split: number; joint: number } | null): boolean {
    if (!tour || tour.split - tour.joint < STAGE_TOUR_MIN_GAIN) return false;
    return tour.steps.length > 2 || (tour.steps.length === 2 && 'gathers' in tour.steps[0]!);
}

// Every item consumed by a gather step (tools, nested recipe inputs, and top-level items referenced by a gather's
// recipe) must be bought before the gathers run.
export function stageTourInputs(gathers: readonly Gather[], base: ReadonlySet<number>): Set<number> {
    const out = new Set(base);
    for (const g of gathers) {
        if (g.how === 'use') for (const u of USE_SOURCES[g.id]?.uses ?? []) out.add(u);
        else if (g.how === 'combine') for (const u of COMBINE_SOURCES[g.id] ?? []) out.add(u);
        else if (g.how === 'identify' && IDENTIFY_SOURCES[g.id]) out.add(IDENTIFY_SOURCES[g.id]!.from);
        else if (g.how === 'npc') for (const n of NPC_SOURCES[g.id]?.needs ?? []) out.add(n.id);
        else if (g.how === 'burn' && BURN_SOURCES[g.id]) {
            out.add(BURN_SOURCES[g.id]!.logs);
            if (BURN_SOURCES[g.id]!.uses !== undefined) out.add(BURN_SOURCES[g.id]!.uses!);
        }
    }
    return out;
}

// Ground spawns strictly on `start`'s side of White Wolf Mountain when every pre-gather stop (`preTiles`: early shop
// buys and Heckel Funch) and the quest start (`end`) sit across the mountain. Gathering them before crossing avoids
// crossing west for shops, returning east for one spawn, and crossing west again (Plague City from Falador East Bank:
// Hobgoblin Peninsula Snape grass 231 before Heckel Funch and Ardougne).
export function sameSideSpawnsFirst<G extends Gather>(
    gathers: readonly G[],
    start: Tile,
    preTiles: readonly Tile[],
    end: Tile,
    sets: readonly (readonly Tile[] | null)[],
): { before: G[]; after: G[] } {
    if (!gathers.length || !preTiles.length) return { before: [], after: [...gathers] };
    const groundOf = (t: Tile): Tile => ({ x: t.x, z: t.z >= UNDERGROUND ? t.z - UNDERGROUND : t.z, level: 0 });
    const startG = groundOf(start), endG = groundOf(end);
    if (start.level !== 0 || start.z >= UNDERGROUND || !crossesWhiteWolfMountain(startG, endG)) {
        return { before: [], after: [...gathers] };
    }
    if (!preTiles.every((t) => crossesWhiteWolfMountain(startG, groundOf(t)))) {
        return { before: [], after: [...gathers] };
    }
    const before: G[] = [], after: G[] = [];
    for (let i = 0; i < gathers.length; i++) {
        const g = gathers[i]!;
        const tiles = sets[i];
        const onStartSide = g.how === 'spawn'
            && !!tiles
            && tiles.length > 0
            && tiles.every((t) => t.level === 0 && t.z < UNDERGROUND && !crossesWhiteWolfMountain(startG, t) && crossesWhiteWolfMountain(t, endG));
        (onStartSide ? before : after).push(g);
    }
    return { before, after };
}

// The buys less the counts another buy pass bought. A gather replan buys every short item, the late buys among them,
// and `buyFromShops` buys `count` more than the pack holds, so the late pass buys only what the replan left.
export function lessBought(buys: readonly Buy[], bought: readonly { id: number; count: number }[]): Buy[] {
    const done = new Map<number, number>();
    for (const b of bought) done.set(b.id, (done.get(b.id) ?? 0) + b.count);
    const out: Buy[] = [];
    for (const b of buys) {
        const covered = Math.min(b.count, done.get(b.id) ?? 0);
        if (covered) done.set(b.id, done.get(b.id)! - covered);
        if (b.count > covered) out.push({ ...b, count: b.count - covered });
    }
    return out;
}

export function pickInstead(
    buys: readonly Buy[],
    from: Tile,
    end: Tile,
    fields: (id: number, at: Tile) => Tile[] = (id, at) => locsByDistance(PICK_SOURCES[id]!.loc, at),
): { buys: Buy[]; picks: { id: number; count: number; field: Tile; detours: { field: number; seller: number } }[] } {
    const picks: { id: number; count: number; field: Tile; detours: { field: number; seller: number } }[] = [];
    let left = [...buys];
    for (const b of buys) {
        if (!PICK_SOURCES[b.id]) continue;
        const stops = [
            from,
            ...tourOrder(
                from,
                left.filter((o) => o !== b).map((o) => o.tile),
            ),
            end,
        ];
        const field = stops
            .map((a) => fields(b.id, a)[0])
            .filter((t): t is Tile => !!t)
            .sort((a, c) => detour(stops, a) - detour(stops, c))[0];
        if (!field) continue;
        const detours = { field: detour(stops, field), seller: detour(stops, b.tile) };
        if (detours.field < detours.seller) {
            picks.push({ id: b.id, count: b.count, field, detours });
            left = left.filter((o) => o !== b);
        }
    }
    return { buys: left, picks };
}

export function runeInventoryAccount(
    acct: Account,
    bank: readonly Item[],
    nameOf: (id: number) => string | undefined,
): Account | null {
    const counts: Record<string, number> = { ...(acct.counts ?? {}) };
    const items = new Set(acct.items);
    for (const b of bank) {
        const n = nameOf(b.id);
        if (!n || !/rune$/.test(n) || b.count <= 0) continue;
        counts[n] = (counts[n] ?? 0) + b.count;
        items.add(n);
    }
    return (counts.lawrune ?? 0) > 0 ? { ...acct, items: [...items], counts } : null;
}

export function extractSpellRunes(legs: readonly Leg[], idOf: (name: string) => number | undefined): Item[] {
    const out: Item[] = [];
    for (const l of legs) {
        if (l.kind === 'travel' && l.travel.kind === 'spell') {
            for (const r of l.travel.runes) {
                const id = idOf(r.item);
                if (id === undefined) continue;
                const o = out.find((x) => x.id === id);
                if (o) o.count += r.count;
                else out.push({ id, count: r.count });
            }
        }
    }
    return out;
}

export function teleportRunes(
    route: (acct: Account) => ReturnType<World['route']>,
    acct: Account,
    bank: readonly Item[],
    nameOf: (id: number) => string | undefined,
    idOf: (name: string) => number | undefined,
): Item[] {
    const withRunes = runeInventoryAccount(acct, bank, nameOf);
    if (!withRunes) return [];
    const plan = route(withRunes);
    return plan.ok ? extractSpellRunes(plan.legs, idOf) : [];
}

type CatalogItem = { id: number; debugname: string; name: string; cost: number; tradeable?: boolean };
let itemsByIdCache: Map<number, CatalogItem> | undefined;
let itemsByDebugCache: Map<string, number> | undefined;

function loadItemsById(): Map<number, CatalogItem> {
    if (itemsByIdCache) return itemsByIdCache;
    const rows = loadItems();
    const byId = new Map<number, CatalogItem>();
    for (const i of rows) {
        byId.set(i.id, {
            id: i.id,
            debugname: i.debugname,
            name: i.name,
            cost: i.cost,
            ...(i.tradeable !== undefined ? { tradeable: i.tradeable } : {}),
        });
    }
    return (itemsByIdCache = byId);
}

function loadItemsByDebug(): Map<string, number> {
    if (itemsByDebugCache) return itemsByDebugCache;
    const byDebug = new Map<string, number>();
    for (const item of loadItemsById().values()) byDebug.set(item.debugname, item.id);
    return (itemsByDebugCache = byDebug);
}

export const itemIdOf = (debugname: string) => loadItemsByDebug().get(debugname);

// QUEST_SWEEP_EMPTY_SHOPS=<id,...>: no shop sells these items. Other bot farms buy out the live world's rune, arrow,
// feather, vial and eye of newt shelves (the Ironman planner prices them as empty), so the strict route sets the list;
// the gather plan then takes a spawn, kill or recipe, and an item with no other source fails the sweep as missing.
// Al Kharid inside its toll gate (3268,3227; 10 coins a crossing from the Lumbridge side), and the Kharidian Desert south
// of the Shantay Pass: its gate lets a player out north at no cost (shantay_pass.rs2 oploc1 shantay_pass_henge_doorway),
// so the Al Kharid bank is on the same side. The Tourist Trap ends at 3306,3112, below the pass.
export const behindKharidToll = (t: Tile) => t.level === 0 && ((t.x >= 3268 && t.x < 3400 && t.z >= 3115 && t.z < 3300) || (t.x >= 3136 && t.x < 3520 && t.z >= 2750 && t.z < 3115));
// QUEST_SWEEP_NO_TOLL_BANK=1: the sweep's bank stop is never behind the toll gate for an account outside it. A strict
// account after The Restless Ghost holds 85 coins, and the 10-coin toll to the nearest bank left it short of the
// Waterfall boats (hosted run 47476371368).
export const noTollBank = (env: Record<string, string | undefined> = process.env) => env.QUEST_SWEEP_NO_TOLL_BANK === '1';
// QUEST_SWEEP_CARRY=<id>:<count>[,...]: ground spawn items that a later quest takes. After its own gathers the sweep picks
// up each one that the account does not own when its nearest spawn is at most CARRY_REACH tiles away and the pack keeps
// QUEST_PICKUP_SLOTS free for the quest. A carry is never a sweep failure. The Waterfall sweep ends its gathers at the
// earth rune spawn 3195,3515: the leather gloves at 3097,3486 are 98 tiles away and on its walk to Port Sarim (plan-cost:
// 396 tiles against 393 direct); from Ned's tile the nearest gloves (3234,3151) are 134 tiles away and off the route.
export const CARRY_REACH = 120;
// <id>:<count>@<x>/<z> names the spawn tile. The sweep walks there first, at any distance, when the tile adds at most
// CARRY_DETOUR straight-line tiles to the way to the quest start. From the Ardougne north bank to the Wizards' Tower the
// knives at 2700,3407 and 2903,3148 (Musa Point) tie at 488 tiles, and only the second is on the boat route.
export const CARRY_DETOUR = 16;
/** QUEST_SPARE_COINS=<coins>: coins beside those of the plan, for a trip of the quest after this one. Jungle Potion ends on
 *  Karamja, and Shilo Village then took both boats to an altar in Ardougne with no coins for the second one. */
export function spareCoins(env: Record<string, string | undefined> = process.env): number {
    const text = env.QUEST_SPARE_COINS?.trim();
    if (!text) return 0;
    if (!/^\d{1,4}$/.test(text)) throw Error(`QUEST_SPARE_COINS needs 0 to 9999 coins, not ${text}`);
    return Number(text);
}
export type Carry = Item & { at?: Tile };
export function sweepCarry(env: Record<string, string | undefined> = process.env): Carry[] {
    const text = env.QUEST_SWEEP_CARRY?.trim();
    if (!text) return [];
    return text.split(',').map((part) => {
        const m = /^(\d+):(\d+)(?:@(\d+)\/(\d+))?$/.exec(part);
        const id = Number(m?.[1]), count = Number(m?.[2]);
        if (!m || id <= 0 || count <= 0) throw Error(`QUEST_SWEEP_CARRY needs <id>:<count>[@<x>/<z>][,...], not ${text}`);
        return { id, count, ...(m[3] ? { at: { x: Number(m[3]), z: Number(m[4]), level: 0 } } : {}) };
    });
}
export function carryGathers(
    carry: readonly Carry[],
    owned: (id: number) => number,
    here: Tile,
    free: number,
    spawns: (id: number, at: Tile) => readonly Tile[] = spawnsByDistance,
    reach = CARRY_REACH,
    dest?: Tile,
): { gathers: Gather[]; skipped: { id: number; why: string }[] } {
    const gathers: Gather[] = [], skipped: { id: number; why: string }[] = [];
    let room = free - QUEST_PICKUP_SLOTS;
    for (const c of carry) {
        const short = c.count - owned(c.id);
        if (short <= 0) { skipped.push({ id: c.id, why: 'owned' }); continue; }
        // gatherItems walks to the spawns in this order (spawn-index rank), so the first one is the one priced.
        const at = spawns(c.id, here)[0];
        const d = (a: Tile, b: Tile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
        const far = at ? d(at, here) : Infinity;
        if (c.at) {
            const added = dest ? d(here, c.at) + d(c.at, dest) - d(here, dest) : Infinity;
            if (added > CARRY_DETOUR) { skipped.push({ id: c.id, why: `${c.at.x},${c.at.z} adds ${added} tiles` }); continue; }
        } else if (far > reach) { skipped.push({ id: c.id, why: at ? `nearest spawn ${far} tiles away` : 'no spawn' }); continue; }
        const slots = STACKS.has(c.id) ? 1 : short;
        if (slots > room) { skipped.push({ id: c.id, why: `pack room ${Math.max(0, room)}` }); continue; }
        room -= slots;
        gathers.push({ id: c.id, count: short, how: 'spawn' });
    }
    return { gathers, skipped };
}
// The waypoint of a walk that the harm check refused (walk/harm.ts routeDangerText "route danger to x,z,level"), or
// null for any other failure.
export function dangerRefusedLeg(detail: string | undefined): Tile | null {
    const m = /route danger to (\d+),(\d+),(\d+)/.exec(detail ?? '');
    return m ? { x: Number(m[1]), z: Number(m[2]), level: Number(m[3]) } : null;
}
// Protect from Melee: prayer index 14, level 43 (prayers.dbrow prayer_protect_from_melee).
export const PROTECT_MELEE = { index: 14, level: 43 } as const;
// The protection for the retry of a walk that the harm check refused. Thrower Trolls only shoot: Protect from Missiles
// (prayer index 13, level 40), from 20 points on: the walk below the Troll Stronghold took 14, 13 and 14 points (seeds 7, 8
// and 9 of extra:sweep-troll-general-weak), and the prayer must not end between them. Every other zone keeps Protect from Melee.
export const refusedLegPrayer = (detail: string | undefined): { readonly index: number; readonly level: number; readonly points?: number } =>
    /route danger to \d+,\d+,\d+: Thrower Troll /.test(detail ?? '') ? { index: 13, level: 40, points: 20 } : PROTECT_MELEE;
/** Whether an account with this Prayer level and these points may retry the refused walk under that protection. */
export const praysRefusedLeg = (protection: { readonly level: number; readonly points?: number }, level: number, points: number): boolean =>
    level >= protection.level && points >= (protection.points ?? 1);
// QUEST_SWEEP_STRICT_SOURCES=1: the gather plan counts every shop as empty, so a spawn, kill, recipe, mine or NPC source
// wins however far it is. Only an item with no such source goes to the shop plan. IrnBru's live logs found the rune,
// vial, eye of newt, thread, feather and bait shelves empty in all 283 out-of-stock snapshots
// (.practice/ironman-audit-2026-12/shop-stock.ts), and Aubury showed 0 runes though he adds one every 10 ticks.
export const strictSources = (env: Record<string, string | undefined> = process.env) => env.QUEST_SWEEP_STRICT_SOURCES === '1';
// A shop whose open record shows the item often enough still wins: its distance becomes the reach past which the visit
// pays (shopReach, from shouldLookInShop), and with no record that is Infinity. `chance` gives the stock chance at the
// nearest seller (shopStockChance). A normal sweep with `live` (sellerStockChance at the nearest seller) prices a shop
// with a live record by shopVisitCost, so a spawn wins over a shelf that other players camp when the spawn is nearer
// than the shelf's expected retries; with too few opens the shop is its distance.
// A seller at no detour (a shop the plan already visits, or one at the quest start: visitedShopSeller) is a source
// unless the account's own open record shows the item out of stock. Its shop config stocks the item (sellersByDistance
// lists only stock >= 1), and the shelves that read 0 live are in QUEST_SWEEP_EMPTY_SHOPS, which lists no seller at all.
// Shantay stocks 10 hammers (shantaypass.inv stock12=hammer,10,500) beside the Tourist Trap kit, so the strict sweep
// buys its hammer there and walks to no hammer spawn.
export const gatherSeller = (
    seller: (id: number) => number,
    env: Record<string, string | undefined> = process.env,
    chance: (id: number) => number = () => 0,
    knownEmpty: (id: number) => boolean = () => false,
    live?: (id: number) => number,
) =>
    strictSources(env)
        ? (id: number) => {
              const detourTicks = seller(id);
              return detourTicks === 0 && !knownEmpty(id) ? 0 : shopReach({ chance: chance(id), detourTicks });
          }
        : live
          ? (id: number) => {
                // `live` (sellerStockChance) is 1 with too few opens on record: the plain distance.
                const travel = seller(id), c = live(id);
                return c >= 1 || !Number.isFinite(travel) ? travel : shopVisitCost({ chance: c, travel });
            }
          : seller;
// Whether the account's recent opens of `title` (SHOP_SEEN_MIN_OPENS or more) never listed the item in stock.
export function shopKnownEmpty(account: string, title: string | undefined, id: number, now = shelfClock(), base?: string): boolean {
    if (!title) return false;
    const { chance, opens } = recentStockChance(readShopSeenFor(account, title, base), id, now);
    return opens >= SHOP_SEEN_MIN_OPENS && chance <= 0;
}
// The share of an account's recent opens of `title` that listed the item in stock; 0 under SHOP_SEEN_MIN_OPENS opens.
export function shopStockChance(account: string, title: string | undefined, id: number, now = shelfClock(), base?: string): number {
    if (!title) return 0;
    const { chance, opens } = recentStockChance(readShopSeenFor(account, title, base), id, now);
    return opens >= SHOP_SEEN_MIN_OPENS ? chance : 0;
}
// The live stock chance of `title` for the seller ranking (sellersByTravel): 1 with too few opens on record, as a shop
// that no account has opened is taken at its config stock.
export function sellerStockChance(account: string | undefined, title: string | undefined, id: number, now = shelfClock(), base?: string): number {
    if (!account || !title) return 1;
    const { chance, opens } = recentStockChance(readShopSeenFor(account, title, base), id, now);
    return opens >= SHOP_SEEN_MIN_OPENS ? chance : 1;
}
// A camped shelf: other players buy each restocked unit, so the world's record (SHOP_SEEN_MIN_OPENS or more opens in the
// window) lists the item in stock on fewer than CAMPED_SHELF_CHANCE of the opens. Live shop-seen: Jatix's vial on 3 of
// 24 opens and Aemad's vial of water on 2 of 22; Jiminua's vial on 6 of 6.
export const CAMPED_SHELF_CHANCE = 0.25;
export function shelfCamped(account: string, title: string | undefined, id: number, now = shelfClock(), base?: string): boolean {
    if (!title) return false;
    const { chance, opens } = recentStockChance(readShopSeenFor(account, title, base), id, now);
    return opens >= SHOP_SEEN_MIN_OPENS && chance < CAMPED_SHELF_CHANCE;
}
/**
 * Whether the account's last open of `title` showed fewer than `want` of the item, and the shelf has not had the time
 * to restock the rest since: `restockTicks` a unit (World.ts: tick % stockrate === 0), at the live tick length. The
 * shop memory's drained mark ends after at most DEFAULT_SHOP_DRAINED_COOLDOWN_MS. Live IronKilt plan-70 opened the
 * Magic Guild 815 s after a 0-blood open (shop-seen `at` 1797527601918 and 1797528417129), planned blood again and
 * read 0 again. Forty blood runes at 300 ticks a unit take 12,000 ticks.
 */
export function shelfShortSinceSeen(
    account: string,
    title: string | undefined,
    id: number,
    want: number,
    restockTicks: number | null | undefined,
    now = shelfClock(),
    base?: string,
): boolean {
    if (!title || !restockTicks || restockTicks <= 0) return false;
    let last: { at: number; count: number } | null = null;
    for (const r of readShopSeenFor(account, title, base)) {
        if (r.at > now || (last && r.at < last.at)) continue;
        last = { at: r.at, count: r.items.find((i) => i.id === id)?.count ?? 0 };
    }
    if (!last || last.count >= want) return false;
    return now - last.at < offlineWaitMs(restockTicks * (want - last.count));
}
/**
 * Whether another player takes each unit that the shelf restocks: the newest open and one at least two restocks before it
 * both showed none, with no unit seen between them. The stock chance of the last hours stays high after a full shelf
 * empties. Live HaggisBTW plan-52 read 0 laws at the Magic Guild on each of 7 opens in 4 hours, and its chance was above 0.
 */
export function shelfTaken(account: string, title: string | undefined, id: number, restockTicks: number, now = shelfClock(), base?: string): boolean {
    if (!title) return false;
    const seen = readShopSeenFor(account, title, base).filter((r) => r.at <= now && now - r.at < SHOP_SEEN_WINDOW_MS).sort((a, b) => b.at - a.at);
    const last = seen[0];
    for (const r of seen) {
        if ((r.items.find((i) => i.id === id)?.count ?? 0) > 0) return false;
        if (last!.at - r.at >= offlineWaitMs(2 * restockTicks)) return true;
    }
    return false;
}
export const emptyShopIds = (env: Record<string, string | undefined> = process.env): Set<number> =>
    new Set((env.QUEST_SWEEP_EMPTY_SHOPS ?? '').split(',').map((v) => v.trim()).filter((v) => /^\d+$/.test(v)).map(Number));
export const catalogItem = (id: number) => loadItemsById().get(id);

// The Mining level each pickaxe needs (skill_mining configs): bronze, iron, steel, mithril, adamant, rune.
export const PICKAXE_LEVEL: Record<number, number> = { 1265: 1, 1267: 1, 1269: 6, 1273: 21, 1271: 31, 1275: 41 };
export const AXE_LEVEL: Record<number, number> = { 1351: 1, 1349: 1, 1353: 6, 1361: 11, 1355: 21, 1357: 31, 1359: 41 };
function bestOwnedTool(owned: readonly Item[], level: number, levels: Record<number, number>, bronze: number): number {
    let best = bronze;
    for (const { id, count } of owned) {
        const required = levels[id];
        if (count > 0 && required !== undefined && required <= level && (best === bronze || required > levels[best]!)) best = id;
    }
    return best;
}

// Gather recipes add bronze placeholders after preset selection (extra:sweep-doric-owned-pickaxe). Apply only to the recipe tools, before adding
// exact weapons and supplies. Lost City must drop its bronze axe before the boat to Entrana.
export function ownedGatherTools(tools: readonly Item[], owned: readonly Item[], mining: number, woodcutting: number, quest: string): Item[] {
    return tools.map(t => {
        if (t.id === 1265) return { ...t, id: bestOwnedTool(owned, mining, PICKAXE_LEVEL, t.id) };
        if (t.id === 1351 && quest !== 'zanaris') return { ...t, id: bestOwnedTool(owned, woodcutting, AXE_LEVEL, t.id) };
        return t;
    });
}

/** The preset's tool gives way to the best owned one that the level uses, and with none owned to the cheapest (`bronze`): a quest buys no dearer variant. */
function withOwnedTool(base: ReadonlyMap<number, number>, owned: readonly Item[], skillLevel: number, levels: Record<number, number>, bronze: number): Map<number, number> {
    const out = new Map(base);
    const wanted = [...out.keys()].find((id) => levels[id] !== undefined);
    if (wanted === undefined || countItems(owned, wanted) > 0) return out;
    const best = bestOwnedTool(owned, skillLevel, levels, bronze);
    out.delete(wanted);
    out.set(best, 1);
    return out;
}
// A preset pickaxe is only a tool: any pickaxe mines a quest's ore (The Knight's Sword's blurite needs Mining 10, not a
// rune pickaxe). The account's best owned pickaxe that its Mining level uses takes the preset's place, so the sweep
// buys no rune pickaxe for 96,000 coins (hosted run 47487572529: "missing 995:96160 to buy 1933,1275" with a bronze
// pickaxe in the bank). With no usable pickaxe owned, a bronze one takes the place.
export const withOwnedPickaxe = (base: ReadonlyMap<number, number>, owned: readonly Item[], mining: number): Map<number, number> =>
    withOwnedTool(base, owned, mining, PICKAXE_LEVEL, 1265);
// Lost City drops only the bronze axe after Shamus. A substitute stays in
// the pack and the monk refuses passage. Source a bronze axe when short.
export const withOwnedAxe = (base: ReadonlyMap<number, number>, owned: readonly Item[], woodcutting: number, quest?: string): Map<number, number> =>
    quest === 'zanaris' ? new Map(base) : withOwnedTool(base, owned, woodcutting, AXE_LEVEL, 1351);

// The quest preset's tradeable melee weapon, when the account does not own it, gives way to the best melee weapon that
// the account owns and can wield (fireMeleeWeapon). A strict account buys no rune scimitar for Holy Grail: hosted run
// 47509088364 stopped "missing 1333:1" with Excalibur in the pack. A quest weapon (not tradeable, such as Silverlight)
// stays, and so does the preset's weapon when the account owns no melee weapon. A preset tool stays too: Lost City's
// bronze axe chops Shamus's tree (quest-zanaris.ts). A quest in QUEST_WEAPON_CHOICES takes only a listed weapon: Holy
// Grail drops its weapons at the Entrana dock. The guard protects a rune scimitar (1333) from that drop.
// Leave it banked when an adamant or mithril scimitar or Excalibur can take its place. Horror from the Deep puts its
// bronze dagger into the strange wall, so no other weapon takes that place.
const WEAPON_TOOL = /\b(?:axe|pickaxe|harpoon|sickle)\b/i;
export const QUEST_WEAPON_CHOICES: Record<string, readonly number[]> = { grail: [1331, 1329, 35], routequest: [], horror: [] };
export function withOwnedWeapon(
    base: ReadonlyMap<number, number>,
    owned: readonly Item[],
    level: (skill: string) => number,
    tradeable: (id: number) => boolean | undefined,
    quest = '',
): Map<number, number> {
    const out = new Map(base);
    gearById ??= new Map(loadGear().map((g) => [g.id, g]));
    const melee = (id: number) => {
        const g = gearById!.get(id);
        return !!g && g.slot === 'righthand' && !g.staffOnly && !MELEE_SKIP.test(g.name) && g.bonuses.rangeAttack <= 0 && PICKAXE_LEVEL[id] === undefined;
    };
    const wanted = [...out.keys()].find((id) => melee(id) && !WEAPON_TOOL.test(gearById!.get(id)!.name) && tradeable(id));
    if (wanted === undefined || (countItems(owned, wanted) > 0 && !(quest === 'grail' && wanted === 1333))) return out;
    const levels = { attack: level('Attack'), strength: level('Strength'), defence: level('Defence'), ranged: level('Ranged'), magic: level('Magic'), slayer: level('Slayer') };
    const choices = QUEST_WEAPON_CHOICES[quest];
    const best = choices
        ? choices.find((id) => countItems(owned, id) > 0 && (!gearById!.get(id) || canWear(gearById!.get(id)!, levels, null)))
        : fireMeleeWeapon(owned, level);
    if (best === undefined) return out;
    out.delete(wanted);
    out.set(best, Math.max(1, out.get(best) ?? 0));
    return out;
}

/** The weapons of Holy Grail: Excalibur, then the scimitars that quest-grail.ts wields. No weapon goes to Entrana. */
export const GRAIL_WEAPONS = [35, 1333, 1331, 1329] as const;
/**
 * The weapons that Holy Grail leaves in the bank from its first step. The script casts Camelot Teleport on Entrana and
 * takes them at the Seers bank, on the way to Galahad. The other way drops them on the Port Sarim dock, where another
 * player can take the scimitar, and goes back there by ship. Empty when the account cannot cast each teleport of the quest.
 */
export function grailBankWeapons(quest: string, resumed: boolean, magic: number, kit: ReadonlyMap<number, number>, owned: (id: number) => number): number[] {
    const casts = QUEST_TELEPORT_WALKS.grail!;
    if (quest !== 'grail' || resumed || magic < casts.magic || owned(35) === 0) return [];
    // Falador three times with one water rune each, Camelot five air runes.
    if ((kit.get(563) ?? 0) < casts.law || owned(563) < casts.law || owned(556) < 29 || owned(555) < 3) return [];
    return GRAIL_WEAPONS.filter(id => owned(id) > 0);
}

// Top-level quest shortages already subtract inventory. A nested request for a spawn, a plant or an ore is a recipe quantity
// instead. Retain its packed inputs through banking, withdraw any remaining count already held in an
// open bank (beyond questWithdraw), and spend each owned copy at most once.
export function creditSpawnInputs(
    gathers: readonly Gather[],
    need: ReadonlyMap<number, number>,
    pack: readonly Item[],
    bank: readonly Item[] = [],
    questWithdraw: readonly Item[] = [],
) {
    const packLeft = new Map<number, number>();
    const bankLeft = new Map<number, number>();
    const keep = new Set<number>();
    const withdraw: Item[] = [];
    const remaining = gathers.flatMap(g => {
        if (!(g.how === 'spawn' || g.how === 'pick' || g.how === 'mine') || need.has(g.id)) return [g];
        const pAvail = packLeft.get(g.id) ?? countItems(pack, g.id);
        const fromPack = Math.min(g.count, pAvail);
        if (fromPack > 0) {
            keep.add(g.id);
            packLeft.set(g.id, pAvail - fromPack);
        }
        let short = g.count - fromPack;
        if (short > 0 && bank.length) {
            const bAvail = bankLeft.get(g.id) ?? Math.max(0, countItems(bank, g.id) - countItems(questWithdraw, g.id));
            const fromBank = Math.min(short, bAvail);
            if (fromBank > 0) {
                keep.add(g.id);
                bankLeft.set(g.id, bAvail - fromBank);
                withdraw.push({ id: g.id, count: fromBank });
                short -= fromBank;
            }
        }
        if (short <= 0) return [];
        if (short === g.count) return [g];
        return [{ ...g, count: short, ...(g.spare !== undefined ? { spare: Math.min(g.spare, short) } : {}) }];
    });
    return { remaining, keep, withdraw: coalesceItems(withdraw) };
}

/**
 * A filled item that a recipe of the plan takes (a vial of water for the ranarr potion) and that the account holds: its
 * fill step and the inputs of that step leave the plan. A held one was put in the bank and made again: live FastHaggis
 * found the vial shop of Taverley empty and walked to Rellekka for a new vial.
 */
export function creditFilledInputs(
    plan: { gathers: readonly Gather[]; still: readonly Item[] },
    need: ReadonlyMap<number, number>,
    pack: readonly Item[],
    bank: readonly Item[] = [],
    questWithdraw: readonly Item[] = [],
) {
    const gathers = plan.gathers.map(g => ({ ...g })), still = plan.still.map(i => ({ ...i }));
    const keep = new Set<number>(), withdraw: Item[] = [];
    const drop = (id: number, n: number): void => {
        const g = gathers.findLast(x => x.id === id && x.count > 0), row = g ?? still.find(x => x.id === id && x.count > 0);
        if (!row) return;
        const less = Math.min(n, row.count);
        row.count -= less;
        if (g?.spare !== undefined) g.spare = Math.min(g.spare, g.count);
        if (g?.how === 'use') for (const input of USE_SOURCES[id]!.uses) drop(input, less);
    };
    for (const g of gathers.filter(x => x.how === 'use' && !need.has(x.id) && !USE_SOURCES[x.id]!.spare)) {
        if (keep.has(g.id)) continue;
        const packed = countItems(pack, g.id), fromPack = Math.min(g.count, packed);
        const fromBank = Math.min(g.count - fromPack, Math.max(0, countItems(bank, g.id) - countItems(questWithdraw, g.id)));
        if (fromPack + fromBank === 0) continue;
        keep.add(g.id);
        if (fromBank > 0) withdraw.push({ id: g.id, count: fromBank });
        drop(g.id, fromPack + fromBank);
    }
    return { gathers: gathers.filter(g => g.count > 0), still: still.filter(i => i.count > 0), keep, withdraw };
}

type GatherArgs = Parameters<typeof gatherPlan>;
const WATERFALL_RUNES: ReadonlySet<number> = new Set([555, 556, 557]);
// Required worn kit comes from the bank or a shop, except in a strict sweep, which counts every shop as empty: Witch's
// House's leather gloves then come from a ground spawn (Edgeville 3097,3486 or the Lumbridge swamp 3234,3151).
export function questGatherPlan(
    quest: string,
    missing: readonly Item[],
    at: Tile,
    seller: (id: number) => number,
    ...rest: [GatherArgs[4]?, GatherArgs[5]?, GatherArgs[6]?, GatherArgs[7]?, GatherArgs[8]?, GatherArgs[9]?, GatherArgs[10]?]
) {
    const kitSpawns = strictSources();
    const plan = gatherPlan(
        missing,
        at,
        (id, tile) => {
            // The Fishing Platform rope has no walking exit to the bone
            // sources or Shilo. A missing banked rope can come from Ned.
            if ((quest === 'hunt' && id === 1005) || (quest === 'zombiequeen' && id === 954)) return [];
            // Waterfall asks 18 runes, and a rune spawn gives one in 100 ticks. Betty sells them.
            if (quest === 'waterfall' && WATERFALL_RUNES.has(id)) return [];
            if (!kitSpawns && WORN_KIT[quest]?.some(i => i.required && i.id === id)) return [];
            return spawnsByDistance(id, tile);
        },
        seller,
        ...rest,
    );
    // Collect Wyson's leaves on the way back from the goblin camp. All
    // three dyes can then be made on the same visit to Aggie in Draynor.
    if (quest === 'gobdip') {
        const dye = (g: Gather) => Number([1763, 1765, 1767, 1769].includes(g.id));
        plan.gathers.sort((a, b) => dye(a) - dye(b));
    }
    return plan;
}

export const MAGIC_GUILD = {
    magic: 66,
    doors: [
        { x: 2584, z: 3087, level: 0 },
        { x: 2597, z: 3087, level: 0 },
    ] as Tile[],
    locs: [1600, 1601],
} as const;

export const inMagicGuild = (t: Tile) => t.x >= 2585 && t.x <= 2596 && t.z >= 3082 && t.z <= 3093;

export function magicGuildApproach(to: Tile, at: Tile, magic: number): { door?: Tile; refused?: string } {
    if (!inMagicGuild(to) || inMagicGuild(at)) return {};
    if (magic < MAGIC_GUILD.magic) return { refused: `Magic Guild entry needs Magic ${MAGIC_GUILD.magic}, have ${magic}` };
    return { door: [...MAGIC_GUILD.doors].sort((a, b) => cheb(at, a) - cheb(at, b))[0]! };
}

export function generalStores(
    at: Tile,
    sellers = shopSellers(),
): { npcId: number; npc: string; tile: Tile }[] {
    const seen = new Map<string, { npcId: number; npc: string; tile: Tile }>();
    for (const list of sellers.values()) {
        for (const s of list) {
            if (s.shop.startsWith('general')) {
                for (const t of s.spawns) {
                    if (t.level === at.level) seen.set(`${s.npcId}@${t.x},${t.z}`, { npcId: s.npcId, npc: s.npc, tile: t });
                }
            }
        }
    }
    const d = (t: Tile) => Math.max(Math.abs(t.x - at.x), Math.abs(t.z - at.z));
    return [...seen.values()].sort((a, b) => d(a.tile) - d(b.tile));
}

export const questScriptId = (script: string) => String(script).replace(/^.*[\\/]/, '').replace(/\.ts$/, '');
/** The witch's potion is destroyed (journal stage 3): only the talk with Sir Amik is left. */
export const returnToAmik = (quest: string, state: string, stage?: number) => quest === 'blackknight' && state === 'started' && stage === 3;

export const STAIRS_DOWN = /(climb|walk)-down/i;
export const STAIRS_UP = /(climb|walk)-up/i;
type DownLoc = { distance: number; optionsWithIndex?: { text: string; opIndex: number }[] };
export function downward<L extends DownLoc>(locs: readonly L[]): { loc: L; opIndex: number } | undefined {
    let bestLoc: L | undefined;
    let bestOp: number | undefined;
    let bestDist = Infinity;
    for (let i = 0; i < locs.length; i++) {
        const l = locs[i]!;
        if (l.distance >= bestDist || !l.optionsWithIndex) continue;
        for (let o = 0; o < l.optionsWithIndex.length; o++) {
            const opt = l.optionsWithIndex[o]!;
            if (STAIRS_DOWN.test(opt.text)) {
                bestDist = l.distance;
                bestLoc = l;
                bestOp = opt.opIndex;
                break;
            }
        }
    }
    return bestLoc && bestOp !== undefined ? { loc: bestLoc, opIndex: bestOp } : undefined;
}

export const FLUFFS_FENCE = { id: 2618, x: 3305, z: 3493 };
// The boy takes the coins several pages before the fence clue (quest_fluffs.rs2).
// A closed page can also be a transition. Count distinct ticks, not predicate calls.
export function fluffsTalkSettled(planDrainedAt: number) {
    let closedAt: number | undefined;
    return (tick: number, open: boolean, clue: boolean, charged: boolean) => {
        if (open) {
            closedAt = undefined;
            return false;
        }
        if (clue) return true;
        closedAt ??= tick;
        return !charged && tick >= planDrainedAt && tick - closedAt >= 2;
    };
}
type YardPos = { worldX: number; worldZ: number; level: number };
export const inLumberYard = (p?: YardPos | null) =>
    !!p && p.level >= 0 && p.level <= 1 && p.worldX >= 3293 && p.worldX <= 3313 && p.worldZ >= FLUFFS_FENCE.z && p.worldZ <= 3517;
export const fluffsKittenGiven = (journal: string | undefined, pack: readonly { id: number }[], p?: YardPos | null) =>
    journal === 'started' && inLumberYard(p) && !pack.some((i) => i.id === 1927 || i.id === 1552 || i.id === 1554);
export const fluffsExit = (castable: boolean, p?: YardPos | null): 'teleport' | 'fence' =>
    !castable && inLumberYard(p) ? 'fence' : 'teleport';

export { rSellersByDistance };
function rSellersByDistance() {
    return sellersByDistance;
}

/** Merge duplicate item ids while preserving first-seen order and dropping non-positive counts. */
export function coalesceItems(items: readonly Item[]): Item[] {
    const order: number[] = [];
    const totals = new Map<number, number>();
    for (let i = 0; i < items.length; i++) {
        const it = items[i]!;
        if (it.count <= 0) continue;
        if (!totals.has(it.id)) order.push(it.id);
        totals.set(it.id, (totals.get(it.id) ?? 0) + it.count);
    }
    return order.map((id) => ({ id, count: totals.get(id)! }));
}

/** Merge shop needs with toolPlan missing counts without double-counting p.missing items already included in toolPlan. */
export function mergeShopAndToolMissing(
    shopNeeds: readonly Item[],
    toolMissing: readonly Item[],
    pMissingIds: ReadonlySet<number>,
): Item[] {
    const toolById = new Map(toolMissing.map((t) => [t.id, t.count]));
    const out: Item[] = [];
    const seen = new Set<number>();
    for (const s of shopNeeds) {
        const tc = toolById.get(s.id);
        if (tc !== undefined && pMissingIds.has(s.id)) {
            out.push({ id: s.id, count: Math.max(s.count, tc) });
            seen.add(s.id);
        } else {
            out.push(s);
        }
    }
    for (const t of toolMissing) {
        if (!seen.has(t.id)) out.push(t);
    }
    return coalesceItems(out);
}

const SHARED_TELEPORT_RUNES = [563, 556, 555, 557, 554] as const;

/**
 * Fold upcoming stackable shop/travel items from the same quest chain onto shops already being visited
 * without adding extra shop stops or inventory slots.
 */
export function prestageSharedHubItems(
    currentQuest: string,
    upcomingQuests: readonly string[],
    at: Tile,
    buys: readonly Buy[],
    pack: readonly Item[],
    bank: readonly Item[],
    availableCoins: number,
    level: (skill: string) => number,
): { buys: Buy[]; extraCoins: number } {
    if (!upcomingQuests.length || !buys.length || BARE.has(currentQuest)) return { buys: buys.map((b) => ({ ...b })), extraCoins: 0 };
    const demand = new Map<number, number>();
    for (const uq of upcomingQuests) {
        if (!uq || uq === currentQuest) continue;
        let preset: ReturnType<typeof presetFor>;
        try {
            preset = presetFor(uq);
        } catch {
            continue;
        }
        const uqBase = needs(preset, false, uq);
        const uqFood = needs(preset, true, uq);
        for (const t of questTravelItems(uq, at, preset.position)) uqBase.set(t.id, Math.max(t.count, uqBase.get(t.id) ?? 0));
        if (QUEST_EXIT_RUNES[uq]) {
            const exit = withExitRunes(uqBase, uqFood, uq, level('Magic'));
            for (const [id, c] of exit.base) uqBase.set(id, Math.max(c, uqBase.get(id) ?? 0));
        }
        for (const [id, c] of uqBase) {
            if (id !== COINS && STACKS.has(id)) demand.set(id, (demand.get(id) ?? 0) + c);
        }
    }
    let extraCoins = 0;
    const out = buys.map((b) => {
        const extra = demand.get(b.id) ?? 0;
        if (extra <= 0 || !STACKS.has(b.id)) return { ...b };
        const owned = countItems(pack, b.id) + countItems(bank, b.id);
        const needMore = Math.max(0, b.count + extra - owned) - b.count;
        if (needMore <= 0) return { ...b };
        const unit = 3 * Math.max(1, catalogItem(b.id)?.cost ?? 1);
        const affordable = Math.floor(Math.max(0, availableCoins - extraCoins) / unit);
        const add = Math.min(needMore, affordable);
        if (add <= 0) return { ...b };
        extraCoins += add * unit;
        return { ...b, count: b.count + add, ...(b.atLeast !== undefined ? { atLeast: b.count } : {}) };
    });
    return { buys: out, extraCoins };
}

// Stage the shared crossing once. Do not also shop for a second kit on the island.
export function jungleChainNeeds(quest: string, next?: string) {
    if (quest !== 'junglepotion' || next?.split(',')[0]?.trim() !== 'zombiequeen') return undefined;
    const preset = presetFor('zombiequeen');
    return { kit: needs(preset, false, 'zombiequeen'), food: needs(preset, true, 'zombiequeen') };
}

export const BREAD = 2309;
/**
 * The need of a Jungle Potion sweep chained to Shilo Village (jungleChainNeeds), with bread for the Shilo falls. The
 * zombiequeen entry of QUEST_FIGHT_DAMAGE needs food that heals its damage less half the base Hitpoints. Bread fills the
 * heal that the meals in the pack and the bank do not give. The sweep buys it on its route (the Ardougne bakery or
 * Jiminua, both stock 10), and the zombiequeen sweep eats it from the pack. Route chain 50291468678 seed 7 held 2 bread.
 * Bench: extra:jungle-shilo-bread.
 */
export function withJungleChainBread(
    need: ReadonlyMap<number, number>,
    quest: string,
    next: string | undefined,
    maxHp: number,
    pack: readonly Item[],
    bank: readonly Item[],
    heal: (id: number) => number = (id) => foodTotalHeal(id) ?? 0,
): Map<number, number> {
    const out = new Map(need);
    if (!jungleChainNeeds(quest, next)) return out;
    let left = (QUEST_FIGHT_DAMAGE.zombiequeen ?? 0) - Math.floor(maxHp / 2);
    for (const id of mealIds()) left -= heal(id) * Math.max(0, countItems(pack, id) + countItems(bank, id) - (need.get(id) ?? 0));
    if (left <= 0) return out;
    const bread = countItems(pack, BREAD) + countItems(bank, BREAD) + Math.ceil(left / Math.max(1, heal(BREAD)));
    out.set(BREAD, Math.max(out.get(BREAD) ?? 0, bread));
    return out;
}

// The items a quest's own sweep plans to hold: the preset's needs, with the antipoison that Scorpion Catcher and Family
// Crest take in place of the preset's (scorpionAntipoisonNeeds, crestAntipoisonNeeds), and the owned dig kit (digOpalKitNeeds).
export function upcomingQuestNeeds(quest: string, pack: readonly Item[], bank: readonly Item[], hitpoints?: number): Map<number, number> {
    let preset: ReturnType<typeof presetFor>;
    try {
        preset = presetFor(quest);
    } catch {
        return new Map();
    }
    const base = needs(preset, false, quest);
    if (quest === 'scorpion') return scorpionAntipoisonNeeds(base, pack, bank, hitpoints);
    if (quest === 'crest') return crestAntipoisonNeeds(base, pack, bank);
    if (quest === 'dig') return digOpalKitNeeds(base, pack, bank);
    return base;
}

// A seller this near the current quest's start or one of its shop stops is on the current route. The next quest's item
// is bought there when its own start is more than PRESTAGE_FAR from that seller, so its sweep would walk back for it:
// Jiminua (2767,3122) is 62 tiles from Tribal Totem's start (2791,3183) and 282 from Scorpion Catcher's (2702,3404);
// Wydin (3014,3204) is 48 tiles from Pirate's Treasure's start (3051,3252) and 373 from Murder Mystery's (2740,3577).
export const PRESTAGE_REACH = 64;
export const PRESTAGE_FAR = 2 * PRESTAGE_REACH;
// Pack slots that a prestage leaves free beyond the current quest's own plan (prestageBankHubItems keeps 4).
export const PRESTAGE_SPARE_SLOTS = 4;

/** Redbeard Frank's menu. The server opens it after he hands over a new chest key, and no page of it takes a "continue"
 *  (redbeard_frank.rs2 [label,redbeard_options]). */
export const frankMenu = (options: readonly { text: string }[]): boolean => options.some((o) => /anything for trade/i.test(o.text));
/** Where a started Pirate's Treasure goes on after the talk with Frank. He gives a new key until the message is read. So his
 *  menu with no key means that the message is read, and the dig does not ask for it (dig.rs2 [label,hunt_dig]). */
export const huntResumeStage = (held: { key: boolean; message: boolean }, menu: boolean): 'rum' | 'chest' | 'dig' =>
    held.message ? 'dig' : held.key ? 'chest' : menu ? 'dig' : 'rum';

// Port Sarim food store, m47_50.jm2. The employee door at 3012,3204 separates the crate from the public exit.
export function wydinRoom(x: number, z: number): 'storeroom' | 'shop' | undefined {
    if (z < 3203 || z > 3210 || x < 3009 || x > 3016) return undefined;
    return x < 3012 ? 'storeroom' : 'shop';
}

export function wydinBeforeBank(at: Tile, pack: readonly Item[], shop: { buys: readonly Buy[]; coins: number }): boolean {
    const buy = shop.buys[0];
    return at.level === 0 && wydinRoom(at.x, at.z) === 'shop' && shop.buys.length === 1 &&
        buy?.npcId === 557 && buy.id === 1951 && 28 - pack.length >= buy.count && countItems(pack, COINS) >= shop.coins;
}
// Re-read the NPC after walking. Serum can expire during the approach and
// the afflicted form has neither shop option. A null option means use serum.
// The healed form shows to every player, but the NPC talks sense only to a player whose own serum works (`cured`,
// razmire_keelgan.rs2:71-83). With an own cure, Talk-to works on the afflicted form too and saves the dose.
// Razmire's builders' store asks for a swamp paste 28 coins at 1,000 in stock and 178 at 875 or less (razmire_keelgan.rs2:243,
// cost 30, 4 % a paste below the stock, at most 5,000 more in 1,000). Six sets cost 1,500 to 5,500 coins, so the 4,000 of the
// kit (needs) end in the first trip when other players empty the shelf: live HaggisNew then stood there with 5 coins.
const MORTTON_KIT_COINS = 12_000;
/** More coins for the Mort'ton kit from a bank that has them: two store trips at the highest price. */
export const morttonExtraCoins = (pack: number, withdrawn: number, bank: number): number =>
    Math.max(0, Math.min(MORTTON_KIT_COINS - pack - withdrawn, bank - withdrawn));

export { morttonDoses, morttonDosesNeeded };
/** What one more brew takes from the bank when a resumed quest holds too few doses: a tarromin (clean, else unidentified),
 * the ashes and a vial (of water, else empty), each one that the account owns. quest-mortton.ts finds the herb and the vial
 * in the town, and the sweep makes the ashes (resume.ts morttonSpent). */
export function morttonBrewParts(stage: number, pack: (id: number) => number, bank: (id: number) => number, oilLost = false): Item[] {
    if (stage < 10 || stage >= 85 || morttonDoses(pack) + morttonDoses(bank) >= morttonDosesNeeded(stage, oilLost)) return [];
    return [[253, 203], [592], [227, 229]].flatMap((ids) => ids.find((id) => pack(id) > 0) ?? ids.find((id) => bank(id) > 0) ?? []).map((id) => ({ id, count: 1 }));
}
/** The parts of one more brew, or nothing when the account does not own all three. */
export function morttonBrewKit(...of: Parameters<typeof morttonBrewParts>): Item[] {
    const parts = morttonBrewParts(...of);
    return parts.length === 3 ? parts : [];
}

/** The temple sets (a plank, a brick, 5 pastes in one stack) that the pack holds after a store trip, at most 8: the free
 * slots and the slots of the pieces that it holds now. Each more trip can cost the last dose of serum. */
export const morttonSets = (free: number, planks: number, bricks: number, paste: number): number => {
    // Planks beyond the sets keep their slots, for example those of the next quest.
    const slots = free - (paste > 0 ? 0 : 1);
    for (let sets = 8; sets > 1; sets--) if (Math.max(0, sets - planks) + Math.max(0, sets - bricks) <= slots) return sets;
    return 1;
};

export function morttonNpcOption(name: string, requested: 1 | 3 | 4, cured: boolean) {
    if (!cured) return null;
    return /^afflicted/i.test(name) ? 1 : requested;
}
/** Ticks that a serum 207 lets its user talk with Razmire or Ulsquire (longqueue razmire_reset, ulsquire_reset). */
export const MORTTON_CURE_TICKS = 200;
export const MORTTON_AFFLICTED_TALK = /doesn't make any sense at all|^\s*afflicted\s*\(/i;
/** The server counts a Loar kill only from Razmire's task (15) on, each with this message (mortton_shades.rs2:35-52). */
export const MORTTON_SHADE_COUNTED = /^that's (?:one shade|(?:two|three|four|all five) shades)!/i;
/** The Flamtaer altar: lit (4090), ready to light (4091), or broken (4092): only a build with every wall up makes it ready. */
export const morttonAltar = (locId: number | undefined): 'lit' | 'ready' | 'broken' => locId === 4090 ? 'lit' : locId === 4091 ? 'ready' : 'broken';
/** Sanctity % that ends the repair: the fire and the oil need 10 (flamtaer_temple.rs2), and 1 drains each 100 ticks. */
export const MORTTON_ALTAR_SANCTITY = 12;

/**
 * The build total that a wall must pass to leave `level` (flamtaer_temple.rs2, one server counter for all walls), and the
 * least total that `xpGained` Crafting XP of repairs added: 5 for each resource spent, 1 XP for each 2 resources.
 */
export const morttonWallStep = (level: number): number => 300 + 400 * level;
export const morttonBuildOf = (xpGained: number): number => Math.floor(Math.max(0, xpGained) / XP_RATE) * 10;
/**
 * The wall to repair next, or -1 with every wall up. A build raises a wall by one level only when the total is past that
 * level's step, so one wall alone takes about 35 builds in place of 10. The bot stays on a wall while a build raises it, then
 * takes the nearest wall that a build raises: the build timer runs on during a short walk. `build` is the known total.
 * A wall at a level also proves the step below it.
 */
export function morttonNextWall(levels: readonly number[], build: number, distance: (wall: number) => number, current = -1): number {
    const open = levels.flatMap((level, wall) => (level >= 0 && level < 10 ? [wall] : []));
    const top = Math.max(-1, ...levels);
    const rises = (wall: number) => build > morttonWallStep(levels[wall]!) || levels[wall]! < top;
    if (open.includes(current) && rises(current)) return current;
    const nearest = (walls: readonly number[]) => walls.reduce((a, b) =>
        (distance(b) - distance(a) || levels[a]! - levels[b]!) < 0 ? b : a, walls[0] ?? -1);
    const ready = open.filter(rises);
    if (ready.length) return nearest(ready);
    return open.includes(current) ? current : nearest(open);
}
/** Goods of the way to Mort'ton and of the brewing that no later step uses: a pie dish, rotten food, an empty vial, a
 *  meat pie and a tarromin. Dropped before the first store visit, they make room for the sets of one trip. */
export const MORTTON_JUNK: readonly number[] = [2313, 2959, 229, 2327, 2323, 203, 253];

export const morttonShadesToKill = (stage: number, counted: number): number =>
    Math.max(0, Math.min(5, (40 - Math.max(15, stage)) / 5) - counted);
/** At 45 Ulsquire takes one shade remains and says nothing of the temple without it. A death can leave the account with none. */
export const morttonRemainsShort = (stage: number, held: number): boolean => stage === 45 && held < 1;
/** Tiles that a risen Loar Shade costs more than a Loar Shadow: another player woke it, and may get its drop. */
const MORTTON_RISEN_SHADE_TILES = 15;
export function morttonShadeTarget<T extends { name: string; hp?: number | null; distance: number; reachable?: boolean }>(
    npcs: readonly T[], onMe: (n: T) => boolean, onOther: (n: T) => boolean,
): T | undefined {
    const live = npcs.filter(n => /^loar shad(ow|e)$/i.test(n.name) && (n.hp ?? 1) > 0);
    const cost = (n: T) => n.distance + (/shade$/i.test(n.name) ? MORTTON_RISEN_SHADE_TILES : 0);
    const best = (list: readonly T[], by: (n: T) => number) => [...list].sort((a, b) => by(a) - by(b))[0];
    return best(live.filter(n => /shade$/i.test(n.name) && onMe(n)), n => n.distance)
        ?? best(live.filter(n => n.reachable !== false && !onOther(n)), cost);
}
/** The attack on a shade is over: it is dead or out of view, or it walked into a house and no route leads to it. */
export const morttonShadeLost = <T extends { hp?: number | null; reachable?: boolean }>(shade: T | undefined, onMe: (n: T) => boolean): boolean =>
    !shade || (shade.hp ?? 1) <= 0 || (shade.reachable === false && !onMe(shade));

/**
 * The planks that In Search of the Myreque still lacks, bought at Razmire's store. The quest can come many rows later
 * (qp-fenkenstrain), and the other source is the plank spawns at the Barbarian Outpost, a trip of about 450 ticks.
 */
export function razmirePlanks(myrequeDone: boolean, pack: readonly Item[], bank: readonly Item[] | null | undefined): number {
    if (myrequeDone || !bank) return 0;
    const want = upcomingQuestNeeds('routequest', pack, bank).get(960) ?? 0;
    const short = want - countItems(pack, 960) - countItems(bank, 960);
    return short > 0 && 28 - pack.length >= short && countItems(pack, COINS) >= 100 * short ? short : 0;
}

// The banana shipment frees ten slots at Wydin's. Only buy the shortfall
// for the very next quest, keeping space for Redbeard's key and message.
export function wydinFlour(next: string | undefined, pack: readonly Item[], bank: readonly Item[] | null | undefined): number {
    if (next !== 'murder' || !bank || !countItems(pack, 431)) return 0;
    const want = upcomingQuestNeeds(next, pack, bank).get(1933) ?? 0;
    const short = want - countItems(pack, 1933) - countItems(bank, 1933);
    return short > 0 && 28 - pack.length >= short + PRESTAGE_SPARE_SLOTS
        && countItems(pack, COINS) >= 30 * short ? short : 0;
}

// Jiminua and Obli: both hold vials of water and empty vials in stock on all 113 live opens but one.
const JIMINUA_NPC = 560, ANTIPOISON_3 = 175;
const KARAMJA_VIAL_NPCS: readonly number[] = [JIMINUA_NPC, 516];
/**
 * What later quests of the Ironman route take from a shelf that is empty near them: a vial of water for Heroes' Quest,
 * Watchtower and Legends' Quest, and an empty vial for the Digsite Quest.
 */
export const LATER_VIALS: readonly { id: number; count: number }[] = [{ id: 227, count: 3 }, { id: 229, count: 1 }];
/**
 * The vials that the Jungle Potion sweep buys at the Karamja shop where it already stops. Aemad beside Watchtower's prep
 * showed 0 vials of water on 74 of 85 live opens, and that prep then fetched one through Taverley and Karamja: 759, 1,156
 * and 1,129 ticks live (FastHaggis, HaggisAgain, HaggisBTW) against 243 with the vial. `atLeast: 0` keeps an empty shelf
 * from failing the sweep. The row sets QUEST_LATER_VIALS=1 (plan-stages.ts shilo-village).
 *
 * `merlinWaits`: Merlin's Crystal is not started. The same shelf holds 10 breads, and that quest gives one to the beggar.
 * An account with fish for the Shilo falls buys no bread there, and its Merlin sweep then takes one from a cellar below Ardougne.
 * Bench: extra:jungle-shilo-loaf buys it, and extra:sweep-merlin-camelot-laws-8-loaf plays the quest with it
 * (extra:sweep-merlin-camelot-laws-8 without it).
 */
export function laterVialBuys(o: { quest: string; wanted: boolean; buys: readonly Buy[]; pack: readonly Item[]; bank: readonly Item[]; freeSlots: number; coins: number; merlinWaits?: boolean }): { buys: Buy[]; extraCoins: number } {
    const stop = o.wanted && o.quest === 'junglepotion' ? o.buys.find((b) => KARAMJA_VIAL_NPCS.includes(b.npcId)) : undefined;
    const out: Buy[] = [];
    let slots = o.freeSlots, extraCoins = 0;
    for (const v of stop ? [...LATER_VIALS, ...(o.merlinWaits ? [{ id: BREAD, count: 1 }] : [])] : []) {
        const it = catalogItem(v.id);
        const count = Math.min(slots, v.count - countItems(o.pack, v.id) - countItems(o.bank, v.id));
        if (!it || count <= 0 || o.buys.some((b) => b.id === v.id)) continue;
        const price = 3 * Math.max(1, it.cost) * count;
        if (price > o.coins - extraCoins) continue;
        slots -= count;
        extraCoins += price;
        out.push({ id: v.id, count, name: it.name, npcId: stop!.npcId, npc: stop!.npc, tile: stop!.tile, atLeast: 0 });
    }
    // One dose against the Poison Spiders of Scorpion Catcher (scorpion-poison.ts): a spider takes up to 87 Hitpoints, which
    // is about nine salmon and 27 ticks of eating. No way round them exists, because Scorpion A stands among them. A trip
    // for the dose alone costs both Karamja fares, but here the account already stands at the shop.
    const dose = stop && slots > 0 && !ANTIPOISONS.some((id) => countItems(o.pack, id) + countItems(o.bank, id) > 0) ? catalogItem(ANTIPOISON_3) : undefined;
    // Jiminua asks half more than the value (karamja.npc shop_sell_multiplier 1500).
    const dosePrice = Math.ceil(1.6 * (dose?.cost ?? 0));
    if (dose && stop!.npcId === JIMINUA_NPC && dosePrice <= o.coins - extraCoins && !o.buys.some((b) => b.id === ANTIPOISON_3)) {
        extraCoins += dosePrice;
        out.push({ id: ANTIPOISON_3, count: 1, name: dose.name, npcId: stop!.npcId, npc: stop!.npc, tile: stop!.tile, atLeast: 0 });
    }
    return { buys: out, extraCoins };
}

export type PrestageSeller = { npc: string; npcId: number; tile: Tile; stock?: number };

/**
 * The next row quest's shop items that a seller on the current route sells, as extra buys of the current sweep. An item
 * that the account owns beyond the current quest's need, or that a current buy already covers, is not bought. Each added
 * item takes its slots out of `freeSlots` less PRESTAGE_SPARE_SLOTS, and three times its value out of `coins`.
 */
export function prestageRouteBuys(o: {
    currentQuest: string;
    next: string | undefined;
    start: Tile;
    buys: readonly Buy[];
    currentNeed: ReadonlyMap<number, number>;
    pack: readonly Item[];
    bank: readonly Item[];
    freeSlots: number;
    coins: number;
    sellers: (id: number, at: Tile) => readonly PrestageSeller[];
    item?: (id: number) => { name: string; cost: number } | undefined;
    // The account's Hitpoints level: the next quest's optional antipoison (scorpionAntipoisonNeeds) is not bought.
    hitpoints?: number;
}): { buys: Buy[]; extraCoins: number } {
    const item = o.item ?? catalogItem;
    if (!o.next || o.next === o.currentQuest || BARE.has(o.currentQuest)) return { buys: [], extraCoins: 0 };
    let nextStart: Tile;
    try {
        nextStart = presetFor(o.next).position as Tile;
    } catch {
        return { buys: [], extraCoins: 0 };
    }
    const stops = [o.start, ...o.buys.map((b) => b.tile)];
    const bought = new Set(o.buys.map((b) => b.id));
    const owned = (id: number) => Math.max(0, countItems(o.pack, id) + countItems(o.bank, id) - (o.currentNeed.get(id) ?? 0));
    const out: Buy[] = [];
    let slots = o.freeSlots - PRESTAGE_SPARE_SLOTS, coins = o.coins, extraCoins = 0;
    for (const [id, want] of upcomingQuestNeeds(o.next, o.pack, o.bank, o.hitpoints)) {
        const count = want - owned(id);
        if (id === COINS || count <= 0 || bought.has(id)) continue;
        const it = item(id);
        if (!it) continue;
        const seller = o.sellers(id, o.start).find((s) => stops.some((t) => t.level === s.tile.level && cheb(t, s.tile) <= PRESTAGE_REACH));
        if (!seller || (seller.tile.level === nextStart.level && cheb(seller.tile, nextStart) <= PRESTAGE_FAR)) continue;
        const need = STACKS.has(id) ? (countItems(o.pack, id) > 0 ? 0 : 1) : count;
        const price = 3 * Math.max(1, it.cost) * count;
        if (need > slots || price > coins) continue;
        slots -= need;
        coins -= price;
        extraCoins += price;
        out.push({ id, count, name: it.name, npcId: seller.npcId, npc: seller.npc, tile: seller.tile });
    }
    return { buys: out, extraCoins };
}

/**
 * The coins that the Agility potion step takes along from the bank stop before it: 200 for the arena, two cart fares and
 * two vials. With under 320 it leaves for a bank first and ends off Karamja (tbwt-agility-potion.ts), 1,590 ticks
 * against 1,310 (hosted runs 51785782861 and 51784858866).
 */
export const POTION_STEP_COINS = 600;

/** Runes of a teleport from the end of a quest to the start of the next one. The quest ends far from a bank, so its own
 *  bank stop brings them. Camelot Teleport out of the jungle to the boat of Rellekka: the stop at Ardougne took 124 ticks. */
const NEXT_START_RUNES: Readonly<Record<string, { next: string; magic: number; items: readonly Item[] }>> = {
    tbwt: { next: 'misc', magic: 45, items: [{ id: 563, count: 1 }, { id: 556, count: 5 }] },
};

/**
 * QUEST_SWEEP_NEXT_KIT=<item id>[|<item id>...]:<count>,...: what the step after this quest takes from the bank stop of the
 * quest. A rune count comes on top of the runes of the quest. The kit comes whole or not at all: the next step then does
 * without it, and the quest keeps its slots. `held` names the tools of the kit that the pack holds: the deposits of the stop
 * must leave them, and `free` has no slot for them unless `keeps` names them.
 */
export function nextStepKit(kit: readonly PackKeepItem[], pack: readonly Item[], bank: readonly Item[], taken: readonly Item[], free: number,
    keeps: (id: number) => boolean = () => false): { items: Item[]; held: number[] } {
    const out: Item[] = [], held: number[] = [], none = { items: [], held: [] };
    for (const want of kit) {
        const ids = [want.id, ...(want.alts ?? [])];
        const own = STACKS.has(want.id) ? undefined : ids.find(id => countItems(pack, id) + countItems(taken, id) >= want.amount);
        if (own !== undefined) {
            if (countItems(pack, own) > 0) held.push(own);
            continue;
        }
        const id = ids.find(i => countItems(bank, i) - countItems(taken, i) >= want.amount);
        if (id === undefined) return none;
        out.push({ id, count: want.amount });
    }
    const slots = out.reduce((n, i) => n + (STACKS.has(i.id) ? Number(countItems(pack, i.id) + countItems(taken, i.id) === 0) : i.count), 0)
        + held.reduce((n, id) => n + (keeps(id) ? 0 : countItems(pack, id)), 0);
    return slots <= free ? { items: out, held } : none;
}

/** `reserve` with the runes of the kit on top, while the bank and the pack hold the whole kit. The teleports of the quest are
 *  counted before the kit is taken, so without this hold one cast could take a rune that the kit cannot do without. */
export function withNextKitHolds(kit: readonly PackKeepItem[], pack: readonly Item[], bank: readonly Item[],
    reserve: ReadonlyMap<number, number> = new Map()): Map<number, number> {
    const holds = new Map(reserve);
    for (const { id, count } of nextStepKit(kit, pack, bank, [], 28).items) if (STACKS.has(id)) holds.set(id, (holds.get(id) ?? 0) + count);
    return holds;
}

/** Pre-stage shared bank travel items and teleport runes for upcoming quests when spare pack slots exist. */
export function prestageBankHubItems(
    currentQuest: string,
    upcomingQuests: readonly string[],
    at: Tile,
    pack: readonly Item[],
    bank: readonly Item[],
    withdraw: readonly Item[],
    freeSlotsAfterCurrent: number,
    magic = 1,
): Item[] {
    if (!upcomingQuests.length || BARE.has(currentQuest) || freeSlotsAfterCurrent < 6) return [];
    // The Agility potion step stands between this quest and Tai Bwo Wannai Trio, and it ends at a bank with the rest of
    // the kit. It uses the small net on the way (scripts/route/tbwt-agility-potion.ts).
    const potionFirst = (uq: string) => uq === 'tbwt' && countItems(pack, 3032) + countItems(bank, 3032) < 1;
    const want = new Map<number, number>();
    for (const uq of upcomingQuests) {
        if (!uq || uq === currentQuest || potionFirst(uq)) continue;
        let preset: ReturnType<typeof presetFor>;
        try {
            preset = presetFor(uq);
        } catch {
            continue;
        }
        for (const t of questTravelItems(uq, at, preset.position)) want.set(t.id, Math.max(t.count, want.get(t.id) ?? 0));
        const base = needs(preset, false, uq);
        for (const id of SHARED_TELEPORT_RUNES) {
            const c = base.get(id) ?? 0;
            if (c > 0) want.set(id, Math.max(c, want.get(id) ?? 0));
        }
    }
    const start = NEXT_START_RUNES[currentQuest];
    if (start && start.next === upcomingQuests[0] && magic >= start.magic) {
        for (const i of start.items) want.set(i.id, Math.max(i.count, want.get(i.id) ?? 0));
    }
    const extra: Item[] = [];
    let slotsLeft = freeSlotsAfterCurrent - 4;
    for (const [id, needCount] of want) {
        if (!STACKS.has(id)) continue;
        const inPack = countItems(pack, id) > 0 || countItems(withdraw, id) > 0;
        if (!inPack && slotsLeft <= 0) continue;
        const already = countItems(pack, id) + countItems(withdraw, id);
        const avail = countItems(bank, id) - countItems(withdraw, id);
        const take = Math.min(Math.max(0, needCount - already), Math.max(0, avail));
        if (take > 0) {
            extra.push({ id, count: take });
            if (!inPack) slotsLeft--;
        }
    }
    // The next row quest's other kit (a sickle, an amulet, a quest item) comes out of this bank too when the slots allow,
    // so its sweep needs no bank stop of its own.
    const next = upcomingQuests.find((q) => !!q && q !== currentQuest);
    if (next && potionFirst(next)) {
        // Its own coins come on top of what the current quest spends.
        const taken = countItems(withdraw, COINS);
        const take = Math.min(Math.max(0, POTION_STEP_COINS - countItems(pack, COINS)), countItems(bank, COINS) - taken);
        const slot = countItems(pack, COINS) + taken > 0 ? 0 : 1;
        if (take > 0 && slotsLeft >= slot) {
            extra.push({ id: COINS, count: take });
            slotsLeft -= slot;
        }
        // The toad's legs of an earlier row (passing-stops.ts toadLegsStop): without them the step goes to the Shilo Village bank.
        const legs = Math.min(2 - countItems(pack, TOADS_LEGS), countItems(bank, TOADS_LEGS), slotsLeft);
        if (legs > 0) {
            extra.push({ id: TOADS_LEGS, count: legs });
            slotsLeft -= legs;
        }
    }
    if (next) {
        for (const [id, needCount] of upcomingQuestNeeds(next, pack, bank)) {
            if (id === COINS || STACKS.has(id) || (potionFirst(next) && id !== 303)) continue;
            const already = countItems(pack, id) + countItems(withdraw, id) + countItems(extra, id);
            const avail = countItems(bank, id) - countItems(withdraw, id) - countItems(extra, id);
            const take = Math.min(Math.max(0, needCount - already), Math.max(0, avail), slotsLeft);
            if (take > 0) {
                extra.push({ id, count: take });
                slotsLeft -= take;
            }
        }
    }
    return extra;
}

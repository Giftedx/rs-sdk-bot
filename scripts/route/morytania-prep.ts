// Prepare Morytania chain quest inputs: Silver sickle (2961, Nature Spirit), 30x Steel nails (1539, Myreque),
// Death/Air runes + Haunted Mine / Mort'ton / Myreque shop supplies stocked along the Varrock -> Al Kharid -> Falador
// loop, and fallback Catherby sharks only when banked meals are low.
// Usage: bun scripts/route/morytania-prep.ts <account> [exit|fenk|fenk-bar|silver-bar|mortton|meals]
// mortton makes nothing for Nature Spirit, In Search of the Myreque and Haunted Mine, which a later row plays.
// fenk combines the conductor bar with sickle production. fenk-bar tops up only that bar on resume. silver-bar makes one bar for Desert Treasure.
import { bankShut, ensureBankOpen, leaveBank, walkFromBank, withdrawBatchFast } from '../../packages/core/src/bank-trip';
import { mealIds } from '../../packages/core/src/meals';
import { accountOf, getWorld, openBot, settle } from '../../packages/core/src/bot';
import { depositPack } from '../../packages/core/src/deposit';
import { clearShopItemDrained, isShopItemDrained, markShopItemDrained } from '../../packages/core/src/shop-memory';
import { PLAIN_FOOD } from '../../packages/core/src/eat-guard';
import { accountForSdk } from '../../packages/core/src/door-policy';
import type { Session } from '../../packages/core/src/inprocess';
import { componentId } from '../../packages/core/src/logout';
import { waitForCompleteQuests } from '../../packages/core/src/quest-complete';
import { questFlags } from '../../packages/core/src/quest-status';
import { castUntilLanded } from '../../packages/core/src/teleport-cast';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { goTo, walkRoute, withoutSpells } from '../../packages/core/src/walk';
import { installDoorPolicy } from '../../packages/core/src/world';
import { catchSharks, sharkSpot } from '../../packages/workers/src/gather/fishing';
import { spareHerbLoot } from '../../packages/workers/src/bank-artisan/herblore-recipes';
import { runGenericCombatSession } from '../../packages/workers/src/combat/melee-gather';
import { smithRecipe } from '../../packages/workers/src/bank-artisan/recipes';
import {
    HAMMER,
    SMITHING_INTERFACE,
    SMITH_POST_DELAY_TICKS,
    smithBatchClickOption,
    smithBatchTimeoutTicks,
} from '../../packages/workers/src/bank-artisan/smithing';
import { exitMorytaniaPocketsToSurface, inGrottoIsland, inHauntedMineGrid, inMorytania, leaveMorytania, onMorytaniaSurface, reachCanifisBank, walkFar } from '../../packages/workers/src/quest/sweep-travel';
import { makeFromMenu, unitsWithin } from '../../packages/workers/src/quest/prep-utils';
import { needs } from '../../packages/workers/src/quest/sweep-needs';
import { fightMeals, mealPlan, morttonBrewKit, morttonDoses, morttonDosesNeeded, nearestBanks, presetFor, withFightMeals } from '../../packages/workers/src/quest/sweep-plan';
import { treusCovered, treusReserve, treusTopUp } from '../../packages/workers/src/quest/treus';
import { ORE_AREAS } from '../../packages/workers/src/gather/mining';
import { DRAYNOR_BANK, TREE_STAND } from './fm-unlock';
import { auburyRunePrice } from './hero-prep';
import { FALADOR_FURNACE_STAND, FALADOR_WEST_BANK, IRON_ORE, KNIFE, NORMAL_LOG, PICKAXES, mine, smelt, walk } from './smith-unlock';
import { COAL, DORIC_ANVIL, DORIC_ANVIL_STAND, steelMineTarget, STEEL_BAR, STEEL_NAILS } from './steel-nails';
import { countById } from '../../packages/core/src/inventory-count';

const COINS = 995;
const AXES = [1359, 1357, 1355, 1353, 1351, 1349, 1361];
const NAILS_RECIPE = smithRecipe(STEEL_NAILS);
const SILVER_ORE = 442;
const SILVER_BAR = 2355;
const SILVER_SICKLE = 2961;
const BLESSED_SICKLE = 2963;
const SICKLE_MOULD = 2976;
const TARGET_NAILS = 30;
const TARGET_AIR_RUNES = 260;
const TARGET_DEATH_RUNES = 70;
const MIN_DEATH_RESERVE = 60;

const TINDERBOX = 590;
const CHISEL = 1755;
const STAFF_OF_FIRE = 1387;
const STEEL_LONGSWORD = 1295;
const STEEL_SWORD = 1281;
const STEEL_DAGGER = 1207;
const STEEL_MACE = 1424;
/** Flynn's price for the last steel mace on his shelf (lastUnitPrice); a full shelf asks 225. */
const STEEL_MACE_COINS = 231;
const STEEL_WARHAMMER = 1339;
/** Skulgrimen's price for the last steel warhammer on his shelf (lastUnitPrice); a full shelf asks 832. */
const STEEL_WARHAMMER_COINS = 870;
const WARHAMMER_RECIPE = smithRecipe(STEEL_WARHAMMER);
const VIAL_WATER = 227;
const VIAL_EMPTY = 229;
const TARGET_VIALS = 2;
const JATIX_SHOP = { x: 2899, z: 3427, level: 0 };
// Jatix (npc 587) owns herbloreshop, the vial seller on the Falador loop (packages/core/src/shop-index.ts).
const JATIX_NPC = 587;
// Taverley fountain (loc 879 at 2891,3438; walkable stand 2891,3437) lies 11 tiles NW of Jatix, replacing the 114-tile walk back to Falador waterpump.
const TAVERLEY_FOUNTAIN = { x: 2891, z: 3437, level: 0 };
// High-density normal tree grove outside Falador west gate (walkable stand 2930,3365, 17 tiles from Falador West Bank).
const FALADOR_WEST_TREES = { x: 2930, z: 3365, level: 0 };
const vialCoinsNeeded = (needVials: number): number => (needVials > 0 ? Math.max(100, needVials * 10 + 80) : 0);

const AL_KHARID_BANK = { x: 3269, z: 3167, level: 0 };
const VARROCK_EAST_BANK = { x: 3253, z: 3420, level: 0 };
const AUBURY_SHOP = { x: 3253, z: 3402, level: 0 };
const VARROCK_GENERAL_STORE = { x: 3218, z: 3415, level: 0 };
const VARROCK_SWORDSHOP = { x: 3205, z: 3399, level: 0 };
const ZAFF_SHOP = { x: 3203, z: 3433, level: 0 };
const FLYNN_SHOP = { x: 2950, z: 3387, level: 0 };
const CATHERBY_BANK = { x: 2809, z: 3441, level: 0 };
const CATHERBY_SHARKS = { x: 2837, z: 3431, level: 0 };
const CATHERBY_RANGE = { x: 2816, z: 3443, level: 0 };
const HARRY_SHOP = { x: 2834, z: 3445, level: 0 };
const HARPOON = 311;
const LOBSTER_POT = 301;
const SMALL_NET = 303;
const RAW_SHARK = 383;
const RAW_LOBSTER = 377;
const RAW_TUNA = 359;
const RAW_SHRIMP = 317;
const RAW_ANCHOVIES = 321;
const HIGH_MEAL_IDS = [385, 373, 379, 365];
const QUEST_MEAL_IDS = [385, 373, 379, 365, 361, 329];
const TARGET_SHARKS = 16;
const TARGET_DECENT_MEALS = 40;
/**
 * The meals that an account which can fish sharks keeps for the quests beside the Haunted Mine, or more when the fight of
 * Priest in Peril needs more. Their Treus fight counts
 * on its own (treusSharkShortfall). Priest in Peril, Nature Spirit, Shades of Mort'ton and In Search of the Myreque ate
 * no meal in 20 to 24 whole-route plays each. A trip to Catherby for 40 meals took 883 ticks.
 */
const SPARE_MEALS = 2;
/** Sharks beyond the Treus shortfall, once the account fishes for it anyway. A shark takes about 34 ticks, a lost fight about 2,000. */
const TREUS_SPARE_SHARKS = 1;
const EDGEVILLE_MIN_PLAIN_FOOD = 5;
const AIR_RUNE = 556;
const WATER_RUNE = 555;
const FIRE_RUNE = 554;
const LAW_RUNE = 563;
const DEATH_RUNE = 560;
// Keep 12 Law runes untouched in the bank so qp-morytania-chain's PLAN_ROW_RESERVE (8 laws) plus margin stays intact.
export const MORYTANIA_KEEP_LAWS = 12;
/** The fenk prep opens the last row: one law leaves the Haunted Mine and two fetch the conductor. No other row follows. */
export const LAST_ROW_KEEP_LAWS = 3;

export type MorytaniaTeleLeg = 'falador' | 'camelot' | 'varrock';

const TELE_SPECS: Record<MorytaniaTeleLeg, {
    level: number;
    spell: 'magic:falador_teleport' | 'magic:camelot_teleport' | 'magic:varrock_teleport';
    air: number;
    water: number;
    fire: number;
    box: { minX: number; maxX: number; minZ: number; maxZ: number };
}> = {
    falador: { level: 37, spell: 'magic:falador_teleport', air: 3, water: 1, fire: 0, box: { minX: 2955, maxX: 2975, minZ: 3370, maxZ: 3388 } },
    camelot: { level: 45, spell: 'magic:camelot_teleport', air: 5, water: 0, fire: 0, box: { minX: 2748, maxX: 2768, minZ: 3470, maxZ: 3486 } },
    varrock: { level: 25, spell: 'magic:varrock_teleport', air: 3, water: 0, fire: 1, box: { minX: 3202, maxX: 3224, minZ: 3420, maxZ: 3438 } },
};

/** Plans bank teleport rune withdrawals for Morytania prep legs while preserving MORYTANIA_KEEP_LAWS. */
export function morytaniaTeleRunes(
    bank: (id: number) => number,
    magicLevel: number,
    legs: readonly MorytaniaTeleLeg[],
    keep = MORYTANIA_KEEP_LAWS,
): { id: number; amount: number }[] {
    let lawsLeft = Math.max(0, bank(LAW_RUNE) - keep);
    let airLeft = bank(AIR_RUNE);
    let waterLeft = bank(WATER_RUNE);
    let fireLeft = bank(FIRE_RUNE);
    let law = 0, air = 0, water = 0, fire = 0;
    for (const leg of legs) {
        const spec = TELE_SPECS[leg];
        if (magicLevel < spec.level || lawsLeft < 1 || airLeft < spec.air || waterLeft < spec.water || fireLeft < spec.fire) continue;
        lawsLeft -= 1;
        airLeft -= spec.air;
        waterLeft -= spec.water;
        fireLeft -= spec.fire;
        law += 1;
        air += spec.air;
        water += spec.water;
        fire += spec.fire;
    }
    const out: { id: number; amount: number }[] = [];
    if (law > 0) out.push({ id: LAW_RUNE, amount: law });
    if (air > 0) out.push({ id: AIR_RUNE, amount: air });
    if (water > 0) out.push({ id: WATER_RUNE, amount: water });
    if (fire > 0) out.push({ id: FIRE_RUNE, amount: fire });
    return out;
}

/** Walks straight into the 37-rock Mining Guild coal field (adjacent to the exit ladder) after Dwarven Mine iron at Mining >= 60. */
export function coalMineTarget(mining: number): { x: number; z: number; level: number } | undefined {
    return mining >= 60 ? steelMineTarget(mining, true) : undefined;
}

export function canCastMorytaniaTeleport(
    leg: MorytaniaTeleLeg,
    magicLevel: number,
    heldCount: (id: number) => number,
    wornIds: readonly number[] = [],
): boolean {
    const spec = TELE_SPECS[leg];
    const hasFire = spec.fire <= 0 || heldCount(FIRE_RUNE) >= spec.fire || wornIds.includes(STAFF_OF_FIRE);
    return magicLevel >= spec.level
        && heldCount(LAW_RUNE) >= 1
        && heldCount(AIR_RUNE) >= spec.air
        && heldCount(WATER_RUNE) >= spec.water
        && hasFire;
}

export async function castMorytaniaTeleport(s: Session, leg: MorytaniaTeleLeg): Promise<boolean> {
    const spec = TELE_SPECS[leg];
    const magic = s.sdk.getSkill('Magic')?.baseLevel ?? 1;
    const wornIds = s.sdk.getEquipment().map(e => e.id);
    const count = (id: number) => held(s, id);
    // A fight on the way can put the staff back into the pack, and the worn staff was the fire rune of the plan.
    // Bench: extra:morytania-exit-staff-in-pack.
    let staff;
    if (!canCastMorytaniaTeleport(leg, magic, count, wornIds)) {
        staff = s.sdk.getInventory().find(i => i.id === STAFF_OF_FIRE);
        if (!staff || !canCastMorytaniaTeleport(leg, magic, count, [STAFF_OF_FIRE])) return false;
    }
    const inBox = () => {
        const p = s.sdk.getState()?.player;
        return !!p && p.level === 0 && p.worldX >= spec.box.minX && p.worldX <= spec.box.maxX
            && p.worldZ >= spec.box.minZ && p.worldZ <= spec.box.maxZ;
    };
    if (inBox()) return true;
    await bankShut(s);
    if (s.sdk.getState()?.modalOpen) await s.direct({ type: 'closeModal', reason: 'SDK' });
    if (s.sdk.getState()?.player?.delayed) await waitUntil(s, () => !s.sdk.getState()?.player?.delayed, { timeoutTicks: 4 });
    if (staff && !(await s.bot.equipItem(staff)).success) return false;
    return castUntilLanded(s, spec.spell, inBox);
}
const EDGEVILLE_BANK = { x: 3094, z: 3491, level: 0 };
const GRIMY_TARROMIN = 203;
const CLEAN_TARROMIN = 253;
const TARGET_TARROMIN = 2;
const AL_KHARID_MINE = { x: 3294, z: 3300, level: 0 };
const DOMMIK_STAND = { x: 3322, z: 3194, level: 0 };
const AL_KHARID_FURNACE_STAND = { x: 3274, z: 3186, level: 0 };
/** Between the three silver rocks south-west of Varrock (maps m49_52). */
const VARROCK_WEST_MINE = { x: 3177, z: 3368, level: 0 };
const SILVER_ROCK_IDS = new Set([2100, 2101]);

const held = (s: Session, id: number) => countById(s.sdk.getInventory(), id);
const bankCount = (s: Session, id: number) => countById((s.sdk.getState()?.bank?.items ?? []), id);
const wornHas = (s: Session, ids: readonly number[]) => s.sdk.getEquipment().some(e => ids.includes(e.id));
// The prep plan counts the bank and the worn gear: depositPack leaves the gear on, so a worn staff of fire counted as
// none and sent the account to Zaff for a second one (1,500 coins and the walk).
export const bankAndWorn = (bank: (id: number) => number, worn: readonly { id: number; count?: number }[]) =>
    (id: number) => bank(id) + worn.reduce((n, e) => n + (e.id === id ? Math.max(1, e.count ?? 1) : 0), 0);

async function walkNoSpells(s: Session, to: { x: number; z: number; level: number }, what: string) {
    // Full-ore/bar/shark legs have 0 free slots so plan on foot without goTo's bank-stock teleport stop.
    const p = s.sdk.getState()?.player;
    const world = await getWorld();
    if (p) {
        await installDoorPolicy(s.sdk, s.client);
        const from = { x: p.worldX, z: p.worldZ, level: p.level };
        const d = world.route(from, to, withoutSpells(accountForSdk(s.sdk)), { deadline: performance.now() + 5000 });
        if (d.ok) {
            const res = await walkRoute(s as any, d.legs, { legTimeoutTicks: 120, noSpells: true });
            if (res.ok) return;
            throw Error(`${what} walk: ${res.detail ?? res.reason}`);
        }
    }
    const r = await goTo(s as any, world, to, accountOf(s), { legTimeoutTicks: 120, noSpells: true });
    if (!r.ok) throw Error(`${what} walk: ${r.detail ?? r.reason}`);
}

async function openNearestShop(s: Session, npcPattern: RegExp, maxDist = 10, filter?: (n: { x: number; z: number }) => boolean): Promise<boolean> {
    for (let t = 0; t < 4 && !s.sdk.getState()?.shop?.isOpen; t++) {
        const npc = (s.sdk.getState()?.nearbyNpcs ?? [])
            .filter(n => npcPattern.test(n.name) && n.distance <= maxDist && (!filter || filter(n)) && n.optionsWithIndex.some(o => /trade/i.test(o.text)))
            .sort((a, b) => a.distance - b.distance)[0];
        if (npc) await s.bot.openShop(npc);
        else await s.bot.openShop(npcPattern);
        await waitUntil(s, () => !!s.sdk.getState()?.shop?.isOpen, { timeoutTicks: 6 });
    }
    return !!s.sdk.getState()?.shop?.isOpen;
}

async function buyExact(s: Session, itemPattern: RegExp, itemId: number, targetTotal: number): Promise<void> {
    for (let tries = 0; tries < 4 && held(s, itemId) < targetTotal; tries++) {
        const left = targetTotal - held(s, itemId);
        const r = await s.bot.buyFromShop(itemPattern, left);
        await waitTicks(s, 1);
        if (!r.success) break;
    }
}

async function ensurePickaxeEquippedOrHeld(s: Session): Promise<void> {
    if (wornHas(s, PICKAXES) || PICKAXES.some(id => held(s, id) > 0)) return;
    const row = s.sdk.getState()?.bank?.items.find(i => PICKAXES.includes(i.id));
    if (!row) throw Error('no pickaxe in the bank');
    if (!(await s.bot.withdrawItem(row, 1)).success) throw Error('pickaxe withdraw refused');
    await waitUntil(s, () => PICKAXES.some(id => held(s, id) > 0), { timeoutTicks: 4 });
    const invPick = s.sdk.getInventory().find(i => PICKAXES.includes(i.id));
    // OpHeld is refused while the bank interface (modal=5) is open; mining works with the pickaxe held in pack.
    if (invPick && !s.sdk.getState()?.bank?.isOpen) {
        await s.bot.equipItem(invPick).catch(() => undefined);
        await waitTicks(s, 1);
    }
}

// Leave any spare bar banked. Withdraw only what the sickle and the remaining smelts consume.
export function silverTrip(count: (id: number) => number, sickle: boolean, conductor: boolean) {
    const stocked = count(SILVER_BAR);
    const bar = sickle && stocked > 0 ? 1 : 0;
    const smelts = Math.max(0, Number(sickle) + Number(conductor) - stocked);
    const ore = Math.min(smelts, count(SILVER_ORE));
    const rows = [{ id: SILVER_BAR, amount: bar }, { id: SILVER_ORE, amount: ore }].filter(r => r.amount > 0);
    return { rows, smelts, mine: smelts - ore };
}

/**
 * The Falador way for the silver: the rocks beside Varrock, the Falador Teleport and the Falador furnace. It needs no
 * shop of Al Kharid, so the mould must be owned (buyInPassing), and Falador must have work of its own.
 */
export const silverByFalador = (needMould: boolean, faladorWork: boolean): boolean => !needMould && faladorWork;

async function mineSilver(s: Session, target: number, mine = AL_KHARID_MINE): Promise<void> {
    await walk(s, mine, 'silver mine');
    for (let tries = 0; tries < 24 && held(s, SILVER_ORE) < target; tries++) {
        const dlg = s.sdk.getDialog();
        if (dlg?.isOpen && !dlg.isWaiting) await s.sdk.sendClickDialog(0).catch(() => undefined);
        const rock = s.sdk.getState()?.nearbyLocs
            ?.filter(l => SILVER_ROCK_IDS.has(l.id) && Math.abs(l.x - mine.x) <= 8 && Math.abs(l.z - mine.z) <= 8)
            .sort((a, b) => a.distance - b.distance)[0];
        if (!rock) { await waitTicks(s, 3); continue; }
        const before = held(s, SILVER_ORE);
        const r = await s.sdk.sendInteractLoc(rock.x, rock.z, rock.id, 1);
        if (r.success) await waitUntil(s, () => held(s, SILVER_ORE) > before, { timeoutTicks: 10 });
        else await waitTicks(s, 2);
    }
    if (held(s, SILVER_ORE) < target) throw Error('failed to mine silver ore');
}

async function prepareSilver(s: Session, opts: { needMould: boolean; sickle: boolean; smelts: number; falador?: boolean }): Promise<void> {
    if (held(s, SILVER_ORE) < opts.smelts) await mineSilver(s, opts.smelts, opts.falador ? VARROCK_WEST_MINE : AL_KHARID_MINE);
    if (opts.falador) await castMorytaniaTeleport(s, 'falador');
    if (opts.needMould && held(s, SICKLE_MOULD) === 0) {
        await walk(s, DOMMIK_STAND, 'Dommik crafting store');
        if (!(await openNearestShop(s, /^dommik$/i, 12))) throw Error('Dommik shop did not open');
        await buyExact(s, /^sickle mould$/i, SICKLE_MOULD, 1);
        if (held(s, SICKLE_MOULD) === 0) throw Error('sickle mould buy failed');
        await s.bot.closeInterface();
    }
    await walk(s, opts.falador ? FALADOR_FURNACE_STAND : AL_KHARID_FURNACE_STAND, 'silver furnace');
    if (opts.smelts && await smelt(s, 'silver', SILVER_ORE, opts.smelts, SILVER_BAR) !== opts.smelts) throw Error('silver smelts short');
    if (!opts.sickle) return;
    if (held(s, SILVER_BAR) === 0) throw Error('failed to smelt silver bar');

    const barOnFurnace = async () => {
        const furnace = s.sdk.findNearbyLoc(/^furnace$/i, { withOption: /smelt/i });
        const bar = s.sdk.getInventory().find(i => i.id === SILVER_BAR);
        if (!furnace || !bar) throw Error('missing furnace or silver bar');
        await s.sdk.sendUseItemOnLoc(bar.slot, furnace.x, furnace.z, furnace.id);
    };
    if (!(await makeFromMenu(s, componentId('skill_multi3:make1_c'), barOnFurnace, () => held(s, SILVER_SICKLE) > 0))) {
        throw Error('failed to craft silver sickle');
    }
}

async function ensureCleanTarrominAtOpenBank(s: Session, reopenBank: { x: number; z: number; level: number }): Promise<boolean> {
    const clean = bankCount(s, CLEAN_TARROMIN);
    if (clean >= TARGET_TARROMIN) return true;
    const dirty = bankCount(s, GRIMY_TARROMIN);
    if (dirty <= 0 || (s.sdk.getSkill('Herblore')?.baseLevel ?? 1) < 11) return false;
    const take = Math.min(TARGET_TARROMIN - clean, dirty);
    const row = s.sdk.getState()?.bank?.items.find(i => i.id === GRIMY_TARROMIN && i.count > 0);
    if (!row) return false;
    if (!(await s.bot.withdrawItem(row, take)).success) throw Error('tarromin withdraw refused');
    if (!(await waitUntil(s, () => held(s, GRIMY_TARROMIN) >= take, { timeoutTicks: 6 }))) {
        throw Error('tarromin withdraw unobserved');
    }
    await s.bot.closeBank();
    await waitUntil(s, () => !s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 5 });
    for (let i = 0; i < take; i++) {
        const item = s.sdk.getInventory().find(it => it.id === GRIMY_TARROMIN);
        if (!item) break;
        const before = held(s, CLEAN_TARROMIN);
        await s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: 1, reason: 'SDK' });
        await waitUntil(s, () => held(s, CLEAN_TARROMIN) > before, { timeoutTicks: 5 });
    }
    if (!(await ensureBankOpen(s as any, { targetBank: reopenBank, boundsRadius: 4 })).ok) {
        throw Error('bank did not reopen after cleaning tarromin');
    }
    await depositPack(s);
    return bankCount(s, CLEAN_TARROMIN) >= TARGET_TARROMIN;
}

// The one-use herb table stands beside the diary, and quest-mortton.ts reads the diary first. So the table is intact while
// the journal shows the quest as not started (`unopened`: serum_book.rs2 starts it), and before the first way into Morytania.
export function morttonTableAvailable(done?: ReadonlySet<string>, unopened = false): boolean {
    return !!done && (unopened || !done.has('priest in peril')) && !done.has('shades of mortton');
}

export function tarrominTrip(s: Session, remaining: number, initialBanked: number) {
    // Allow a full descent and fight in addition to the combat worker's 200-tick return reserve.
    if (remaining < 350) return;
    return {
        cap: remaining,
        // The druids drop a herb in about a third of the kills. Two slots stay free for the tarromin.
        onlyLoot: (id: number) => id === GRIMY_TARROMIN || spareHerbLoot({
            herblore: s.sdk.getSkill('Herblore')?.baseLevel ?? 99, freeSlots: 28 - s.sdk.getInventory().length, reservedSlots: 2,
        }).includes(id),
        includeGlobalLoot: false,
        returnAfterLoot: () => {
            const bank = s.bankObservation?.()?.items;
            const stored = bank ? countById(bank, CLEAN_TARROMIN) + countById(bank, GRIMY_TARROMIN) : initialBanked;
            return stored + held(s, CLEAN_TARROMIN) + held(s, GRIMY_TARROMIN) >= TARGET_TARROMIN;
        },
    };
}

async function ensureTarromin(s: Session, alreadyReady: boolean): Promise<void> {
    if (alreadyReady) return;
    await walk(s, EDGEVILLE_BANK, 'Edgeville bank tarromin check');
    if (!(await ensureBankOpen(s as any, { targetBank: EDGEVILLE_BANK, boundsRadius: 4 })).ok) {
        throw Error('Edgeville bank did not open for tarromin check');
    }
    await depositPack(s);
    let ready = await ensureCleanTarrominAtOpenBank(s, EDGEVILLE_BANK);
    let bankedTarromin = bankCount(s, CLEAN_TARROMIN) + bankCount(s, GRIMY_TARROMIN);
    await s.bot.closeBank();
    if (ready) return;

    const deadlineTick = s.tick() + 1800;
    while (!ready && s.tick() < deadlineTick) {
        const trip = tarrominTrip(s, deadlineTick - s.tick(), bankedTarromin);
        if (!trip) break;
        const res = await runGenericCombatSession(s as any, {
            target: 'edgeville_druid',
            ...trip,
            maximum: 80,
            env: { ALLOW_WILDERNESS: '1', RECONCILE_LOADOUT: '1', BANK_PACK: '1' },
        });
        await walk(s, EDGEVILLE_BANK, 'Edgeville bank deposit tarromin');
        if (!(await ensureBankOpen(s as any, { targetBank: EDGEVILLE_BANK, boundsRadius: 4 })).ok) {
            throw Error('Edgeville bank did not open after tarromin druids');
        }
        await depositPack(s);
        ready = await ensureCleanTarrominAtOpenBank(s, EDGEVILLE_BANK);
        bankedTarromin = bankCount(s, CLEAN_TARROMIN) + bankCount(s, GRIMY_TARROMIN);
        await s.bot.closeBank();
        if (!res.ok && res.kills === 0 && !ready) {
            throw Error(`tarromin druid gather failed: ${res.detail}`);
        }
    }
    if (!ready) throw Error(`tarromin short after fallback (${bankedTarromin} < ${TARGET_TARROMIN})`);
}

async function chopNormalLogsNearby(s: Session, want: number): Promise<void> {
    let misses = 0;
    while (held(s, NORMAL_LOG) < want && misses < 8) {
        if (s.sdk.getState()?.modalOpen) await s.direct({ type: 'closeModal', reason: 'SDK' });
        const tree = (s.sdk.getState()?.nearbyLocs ?? [])
            .filter(l => /^tree$/i.test(l.name) && l.distance <= 14 && (l as any).reachable !== false && l.optionsWithIndex.some(o => /chop/i.test(o.text)))
            .sort((a, b) => a.distance - b.distance)[0];
        if (!tree) {
            misses++;
            await waitTicks(s, 3);
            continue;
        }
        const op = tree.optionsWithIndex.find(o => /chop/i.test(o.text))!.opIndex;
        const before = held(s, NORMAL_LOG);
        const hadDlg = Boolean(s.sdk.getDialog()?.isOpen);
        const sendTick = s.tick();
        const sent = await s.sdk.sendInteractLoc(tree.x, tree.z, tree.id, op);
        if (!sent.success) break;
        const got = await waitUntil(s, st => held(s, NORMAL_LOG) > before || (Boolean(st.dialog?.isOpen) && (!hadDlg || s.tick() > sendTick)), { timeoutTicks: 35 });
        if (!got || held(s, NORMAL_LOG) <= before) misses++;
        else misses = 0;
    }
    const dlg = s.sdk.getDialog();
    if (dlg?.isOpen && !dlg.isWaiting) await s.direct({ type: 'closeModal', reason: 'SDK' });
}

async function smithAllNails(s: Session, bars: number): Promise<number> {
    const start = held(s, STEEL_NAILS);
    const open = () => !!s.sdk.getState()?.interface?.isOpen && s.sdk.getState()!.interface.interfaceId === SMITHING_INTERFACE;
    let idle = 0;
    for (let tries = 0; tries < bars * 3 + 6 && held(s, STEEL_BAR) > 0 && held(s, STEEL_NAILS) - start < bars * NAILS_RECIPE.amount; tries++) {
        if (!open()) {
            const bar = s.sdk.getInventory().find(i => i.id === STEEL_BAR)!;
            const anvil = s.sdk.findNearbyLoc(/^anvil$/i) ?? DORIC_ANVIL;
            const r = await s.sdk.sendUseItemOnLoc(bar.slot, anvil.x, anvil.z, anvil.id);
            if (!r.success) throw Error(`anvil use refused: ${r.message}`);
            if (!(await waitUntil(s, open, { timeoutTicks: 12 }))) {
                if (++idle >= 3) throw Error('the smithing window did not open in 3 tries');
                continue;
            }
        }
        const before = held(s, STEEL_BAR);
        const left = bars - Math.floor((held(s, STEEL_NAILS) - start) / NAILS_RECIPE.amount);
        const click = smithBatchClickOption(left, before);
        await s.sdk.sendClickComponentWithOption(NAILS_RECIPE.component, click.option, NAILS_RECIPE.slot);
        const goal = before - click.count;
        const used = await waitUntil(s, () => held(s, STEEL_BAR) < before, { timeoutTicks: 8 });
        if (used) {
            await waitUntil(s, () => held(s, STEEL_BAR) <= goal || !!s.sdk.getDialog()?.isOpen, { timeoutTicks: smithBatchTimeoutTicks(click.count) });
            if (!s.sdk.getDialog()?.isOpen) await waitTicks(s, SMITH_POST_DELAY_TICKS);
        }
        idle = used ? 0 : idle + 1;
        console.log(`STEEL_NAILS_SMITH ${JSON.stringify({ tries, option: click.option, used, bars: held(s, STEEL_BAR), nails: held(s, STEEL_NAILS) })}`);
        if (idle >= 3) throw Error('3 nail clicks used no bar');
    }
    return held(s, STEEL_NAILS) - start;
}

async function smithOneWarhammer(s: Session): Promise<void> {
    if (held(s, STEEL_WARHAMMER) > 0 || held(s, STEEL_BAR) < WARHAMMER_RECIPE.bars) return;
    const open = () => !!s.sdk.getState()?.interface?.isOpen && s.sdk.getState()!.interface.interfaceId === SMITHING_INTERFACE;
    for (let tries = 0; tries < 4 && held(s, STEEL_WARHAMMER) === 0; tries++) {
        if (!open()) {
            const bar = s.sdk.getInventory().find(i => i.id === STEEL_BAR)!;
            const anvil = s.sdk.findNearbyLoc(/^anvil$/i) ?? DORIC_ANVIL;
            const r = await s.sdk.sendUseItemOnLoc(bar.slot, anvil.x, anvil.z, anvil.id);
            if (!r.success) throw Error(`anvil warhammer use refused: ${r.message}`);
            if (!(await waitUntil(s, open, { timeoutTicks: 12 }))) continue;
        }
        await s.sdk.sendClickComponentWithOption(WARHAMMER_RECIPE.component, 1, WARHAMMER_RECIPE.slot);
        const made = await waitUntil(s, () => held(s, STEEL_WARHAMMER) > 0, { timeoutTicks: 8 });
        if (made && !s.sdk.getDialog()?.isOpen) await waitTicks(s, SMITH_POST_DELAY_TICKS);
    }
    if (held(s, STEEL_WARHAMMER) === 0) throw Error('failed to smith steel warhammer at Doric anvil');
}

export interface VialShopDeps {
    walk?: (s: Session, to: { x: number; z: number; level: number }, what: string) => Promise<void>;
    openNearestShop?: (s: Session, npcPattern: RegExp, maxDist?: number) => Promise<boolean>;
    buyExact?: (s: Session, itemPattern: RegExp, itemId: number, targetTotal: number) => Promise<void>;
    closeShop?: (s: Session) => Promise<unknown>;
    fillAtPump?: (s: Session, wantTotal: number) => Promise<void>;
    /** The open shop's shelf count of an item; null when the shop does not list it. */
    shelfCount?: (s: Session, itemId: number) => number | null;
}

async function fillEmptyVialsAtPump(s: Session, wantTotal: number): Promise<void> {
    const pumpTrip = await walkFar(s, await getWorld(), TAVERLEY_FOUNTAIN);
    if (!pumpTrip.ok) throw Error(`Taverley fountain walk: ${pumpTrip.detail ?? pumpTrip.reason}`);
    for (let tries = 0; tries < 8 && held(s, VIAL_WATER) < wantTotal && held(s, VIAL_EMPTY) > 0; tries++) {
        const empty = s.sdk.getInventory().find(i => i.id === VIAL_EMPTY);
        const pump = (s.sdk.getState()?.nearbyLocs ?? [])
            .filter(l => l.id === 879 || l.id === 874 || /waterpump|pump|fountain|well|sink/i.test(l.name ?? ''))
            .sort((a, b) => a.distance - b.distance)[0];
        if (!empty || !pump) { await waitTicks(s, 2); continue; }
        const before = held(s, VIAL_WATER);
        await s.sdk.sendUseItemOnLoc(empty.slot, pump.x, pump.z, pump.id);
        await waitUntil(s, () => held(s, VIAL_WATER) > before, { timeoutTicks: 8 });
    }
}

const openShelfCount = (s: Session, itemId: number): number | null =>
    (s.sdk.getState()?.shop?.shopItems ?? []).find(i => i.id === itemId)?.count ?? null;

// Vials of water are a pre-stock for Shades of Mort'ton, never a stage gate. Live shelves of Jatix (vials) and Aemad
// (vials of water) read 0 on most visits (research/combat-measure.md "No shop supply"). quest-mortton.ts takes the
// vials it lacks from the two empty-vial spawns in Herbi Flax's house and the Mort'ton sink, so a short buy here logs
// and returns. A shelf that reads 0 is marked drained in the shared shop memory (keyed by NPC id, as the quest sweep's
// buyFromShops keys it), and a drained Jatix is not walked to again within the cooldown.
export async function ensureVialsOfWater(s: Session, wantTotal: number, deps: VialShopDeps = {}): Promise<number> {
    if (wantTotal <= 0 || held(s, VIAL_WATER) >= wantTotal) return held(s, VIAL_WATER);
    const go = deps.walk ?? walk;
    const openShop = deps.openNearestShop ?? openNearestShop;
    const buy = deps.buyExact ?? buyExact;
    const closeShop = deps.closeShop ?? ((sess: Session) => sess.bot.closeShop());
    const fillPump = deps.fillAtPump ?? fillEmptyVialsAtPump;
    const shelf = deps.shelfCount ?? openShelfCount;
    const haveTotal = () => held(s, VIAL_WATER) + held(s, VIAL_EMPTY);
    let skipped = false;

    if (haveTotal() < wantTotal) {
        if (isShopItemDrained(JATIX_NPC, VIAL_EMPTY)) {
            skipped = true;
        } else {
            await go(s, JATIX_SHOP, 'Jatix vials');
            if (await openShop(s, /^jatix$/i, 12)) {
                const before = held(s, VIAL_EMPTY);
                await buy(s, /^vial$/i, VIAL_EMPTY, Math.max(0, wantTotal - held(s, VIAL_WATER)));
                if (held(s, VIAL_EMPTY) > before) clearShopItemDrained(JATIX_NPC, VIAL_EMPTY);
                if (haveTotal() < wantTotal && (shelf(s, VIAL_EMPTY) ?? 0) <= 0) markShopItemDrained(JATIX_NPC, VIAL_EMPTY);
                await closeShop(s);
            }
        }
    }
    if (held(s, VIAL_WATER) < wantTotal && held(s, VIAL_EMPTY) > 0) {
        await fillPump(s, wantTotal);
    }
    if (held(s, VIAL_WATER) < wantTotal) {
        console.log(`MORYTANIA_PREP_VIALS_SHORT ${JSON.stringify({ want: wantTotal, water: held(s, VIAL_WATER), empty: held(s, VIAL_EMPTY), jatixDrained: skipped, fallback: "quest-mortton Mort'ton spawns and sink" })}`);
    }
    return held(s, VIAL_WATER);
}

// One iron and two coal per bar. An incidental gem can end a mining trip
// early. Credit the leftover ores when sizing the next trip.
export function steelOreBatch(remaining: number, free: number, iron: number, coal: number) {
    const ready = Math.min(remaining, iron, Math.floor(coal / 2));
    let bars = ready;
    while (bars < remaining && Math.max(0, bars + 1 - iron) + Math.max(0, 2 * (bars + 1) - coal) <= free) bars++;
    return { ready, bars, ironNeeded: Math.max(0, bars - iron), coalNeeded: Math.max(0, bars * 2 - coal) };
}

export async function finishSteelLoad(s: Session, batchBars: number) {
    const mining = s.sdk.getSkill('Mining')?.baseLevel ?? 0;
    const mineTarget = steelMineTarget(mining, held(s, IRON_ORE) >= batchBars);
    const guildCoal = coalMineTarget(mining);
    if (s.sdk.getInventory().length < 28 && (held(s, IRON_ORE) < batchBars || held(s, COAL) < batchBars * 2))
        await walkNoSpells(s, mineTarget, 'dwarven mine');
    for (const [id, goal] of [[IRON_ORE, batchBars], [COAL, batchBars * 2]] as const) {
        const oreTarget = id === COAL && guildCoal ? guildCoal : mineTarget;
        if (id === COAL && guildCoal && held(s, COAL) < goal && s.sdk.getInventory().length < 28) {
            const p = s.sdk.getState()?.player;
            if (!p || p.worldZ > 9756) await walkNoSpells(s, guildCoal, 'mining guild coal');
        }
        for (let round = 0; round < 4 && held(s, id) < goal && s.sdk.getInventory().length < 28; round++) {
            try {
                await mine(s, [{ id, count: goal - held(s, id), how: 'mine' }]);
            } catch {
                if (s.sdk.getInventory().length >= 28) break;
                if (held(s, id) < goal) await walkNoSpells(s, oreTarget, 'dwarven mine retry');
            }
        }
        if (s.sdk.getInventory().length >= 28) break;
        if (held(s, id) < goal) throw Error(`mined ${held(s, id)} of ${goal} item ${id}`);
    }

    const { ready } = steelOreBatch(batchBars, 0, held(s, IRON_ORE), held(s, COAL));
    if (!ready) throw Error('no complete steel recipe in full pack');
    await walkNoSpells(s, FALADOR_FURNACE_STAND, 'Falador furnace');
    if (await smelt(s, 'steel', COAL, ready, STEEL_BAR) !== ready) throw Error('steel smelt short');
    return ready;
}

export type SteelLeg = { kind: 'smelt'; bars: number } | { kind: 'mine'; coal: number };

/**
 * The next leg of a steel job whose bank holds the iron ore. A bar takes 3 pack slots (1 iron, 2 coal), so ore trips
 * that carry the iron to the mine smelt 8 bars each beside a hammer and the knife and log: 18 bars took 3 trips
 * (8, 8 and 2). A mine leg here carries only the knife and log and fills the rest with coal, and the bank on the way to
 * the furnace adds the iron: 18 bars take 2 mine visits (26 and 10 coal) and 2 smelts of 9. `coal` is the coal held and
 * banked, `packFree` the slots that the pack can empty, `kitSlots` the slots of the mining kit. The mine leg's `coal`
 * is the coal to hold when it ends. Null when the job is done or cannot go on.
 */
export function nextSteelLeg(remaining: number, coal: number, packFree: number, kitSlots: number): SteelLeg | null {
    const bars = Math.min(remaining, Math.floor(packFree / 3));
    if (bars <= 0) return null;
    if (coal >= 2 * bars) return { kind: 'smelt', bars };
    const fill = Math.min(2 * remaining, packFree - kitSlots);
    return fill > coal ? { kind: 'mine', coal: fill } : null;
}

export type GuildSteelLeg =
    | { kind: 'mine'; iron: number; coal: number }
    | { kind: 'smelt'; bars: number };

/**
 * Ore-first Mining Guild steel plan for Mining >= 60 without banked iron. Mines all needed Dwarven Mine iron in one
 * pass before filling the rest of the pack with Mining Guild coal, banking at Falador East Bank (16 tiles from the
 * guild ladder instead of 80 to Falador West Bank), then smelts 9-bar loads (27 slots) into Falador West Bank.
 */
export function nextGuildSteelLeg(
    remaining: number,
    iron: number,
    coal: number,
    packFree: number,
    kitSlots: number,
): GuildSteelLeg | null {
    if (remaining <= 0) return null;
    const ironShort = Math.max(0, remaining - iron);
    const coalShort = Math.max(0, 2 * remaining - coal);
    if (ironShort > 0 || coalShort > 0) {
        const cap = packFree - kitSlots;
        if (cap <= 0) return null;
        const mineIron = Math.min(ironShort, cap);
        const mineCoal = Math.min(coalShort, cap - mineIron);
        return { kind: 'mine', iron: mineIron, coal: mineCoal };
    }
    const bars = Math.min(remaining, Math.floor(28 / 3));
    return bars > 0 ? { kind: 'smelt', bars } : null;
}

const MINING_GUILD_BANK = ORE_AREAS['coal-guild'].bank;

// Ore-first steel legs of nextGuildSteelLeg from an open Falador bank (Mining >= 60). Mines iron once in Dwarven Mine,
// finishes coal via Falador East Bank (16 tiles from the Mining Guild ladder), and smelts 9-bar loads into Falador West
// Bank (leaving it open with all remaining bars held or banked).
async function guildOreFirstSteel(s: Session, needBars: number): Promise<void> {
    const mining = s.sdk.getSkill('Mining')?.baseLevel ?? 0;
    const ironAt = steelMineTarget(mining, false);
    const coalAt = steelMineTarget(mining, true);
    const reopen = async (target: { x: number; z: number; level: number }, what: string) => {
        await walkNoSpells(s, target, what);
        if (!(await ensureBankOpen(s as any, { targetBank: target, boundsRadius: 4 })).ok) throw Error(`${what}: bank did not open`);
    };
    const mineTargetOre = async (id: number, wantTotal: number, target: { x: number; z: number; level: number }, what: string) => {
        for (let round = 0; round < 4 && held(s, id) < wantTotal && s.sdk.getInventory().length < 28; round++) {
            try {
                await mine(s, [{ id, count: wantTotal - held(s, id), how: 'mine' }]);
            } catch {
                if (s.sdk.getInventory().length >= 28) break;
                if (held(s, id) < wantTotal) await walkNoSpells(s, target, `${what} retry`);
            }
        }
    };
    for (let legs = 0; legs < 12; legs++) {
        const remaining = needBars - bankCount(s, STEEL_BAR) - held(s, STEEL_BAR);
        if (remaining <= 0) break;
        const kit = bankCount(s, KNIFE) + held(s, KNIFE) > 0 && bankCount(s, NORMAL_LOG) + held(s, NORMAL_LOG) > 0;
        const canWearPick = wornHas(s, PICKAXES)
            || (!s.sdk.getEquipment().some(e => e.slot === 3) && (s.sdk.getSkill('Attack')?.baseLevel ?? 1) >= 40);
        const leg = nextGuildSteelLeg(
            remaining,
            bankCount(s, IRON_ORE) + held(s, IRON_ORE),
            bankCount(s, COAL) + held(s, COAL),
            canWearPick ? 28 : 27,
            kit ? 2 : 0,
        );
        console.log(`MORYTANIA_PREP_GUILD_STEEL_LEG ${JSON.stringify({ remaining, iron: bankCount(s, IRON_ORE) + held(s, IRON_ORE), coal: bankCount(s, COAL) + held(s, COAL), leg })}`);
        if (!leg) break;
        if (leg.kind === 'mine') {
            await depositPack(s, i => PICKAXES.includes(i.id) || (kit && (i.id === KNIFE || i.id === NORMAL_LOG)));
            const needPick = !wornHas(s, PICKAXES) && !PICKAXES.some(id => held(s, id) > 0);
            const pickRow = needPick ? s.sdk.getState()?.bank?.items.find(i => PICKAXES.includes(i.id)) : undefined;
            const take = [
                ...(pickRow ? [{ id: pickRow.id, amount: 1 }] : []),
                ...(kit && held(s, KNIFE) === 0 ? [{ id: KNIFE, amount: 1 }] : []),
                ...(kit && held(s, NORMAL_LOG) === 0 ? [{ id: NORMAL_LOG, amount: 1 }] : []),
            ];
            if (take.length && !(await withdrawBatchFast(s as any, take, undefined, { requireObservation: true })).ok) {
                throw Error('guild steel mine kit withdrawal unobserved');
            }
            if (!wornHas(s, PICKAXES) && canWearPick) {
                await s.bot.closeBank();
                await waitUntil(s, () => !s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 4 });
                const invPick = s.sdk.getInventory().find(i => PICKAXES.includes(i.id));
                if (invPick) {
                    await s.bot.equipItem(invPick).catch(() => undefined);
                    await waitUntil(s, () => wornHas(s, PICKAXES), { timeoutTicks: 3 });
                }
            }
            if (leg.iron > 0) {
                await walkFromBank(s, () => walkNoSpells(s, ironAt, 'Dwarven Mine iron'));
                await mineTargetOre(IRON_ORE, leg.iron, ironAt, 'Dwarven Mine iron');
            }
            if (leg.coal > 0 && s.sdk.getInventory().length < 28) {
                if (leg.iron > 0) await walkNoSpells(s, coalAt, 'Mining Guild coal');
                else await walkFromBank(s, () => walkNoSpells(s, coalAt, 'Mining Guild coal'));
                await mineTargetOre(COAL, leg.coal, coalAt, 'Mining Guild coal');
            }
            await reopen(MINING_GUILD_BANK, 'Mining Guild bank steel ores');
        } else {
            await depositPack(s);
            const take = [
                { id: IRON_ORE, amount: leg.bars },
                { id: COAL, amount: 2 * leg.bars },
            ];
            if (!(await withdrawBatchFast(s as any, take, undefined, { requireObservation: true })).ok) {
                throw Error('guild steel smelt ore withdrawal unobserved');
            }
            await walkFromBank(s, () => walkNoSpells(s, FALADOR_FURNACE_STAND, 'Falador furnace'));
            if (await smelt(s, 'steel', COAL, leg.bars, STEEL_BAR) !== leg.bars) throw Error('steel smelt short');
            await reopen(FALADOR_WEST_BANK, 'Falador west bank steel bars');
        }
    }
    if (bankCount(s, STEEL_BAR) + held(s, STEEL_BAR) < needBars) {
        throw Error(`guild steel bars short: ${bankCount(s, STEEL_BAR) + held(s, STEEL_BAR)} < ${needBars}`);
    }
}

// The coal-only steel legs of nextSteelLeg from an open bank. Ends at the open Mining Guild bank (Falador east) with
// every bar banked.
async function coalFirstSteel(s: Session, needBars: number): Promise<void> {
    const mineAt = steelMineTarget(s.sdk.getSkill('Mining')?.baseLevel ?? 0, true);
    const pickWorn = wornHas(s, PICKAXES);
    const reopen = async (what: string) => {
        await walkNoSpells(s, MINING_GUILD_BANK, what);
        if (!(await ensureBankOpen(s as any, { targetBank: MINING_GUILD_BANK, boundsRadius: 4 })).ok) throw Error(`${what}: bank did not open`);
    };
    for (let legs = 0; legs < 8; legs++) {
        const kit = bankCount(s, KNIFE) + held(s, KNIFE) > 0 && bankCount(s, NORMAL_LOG) + held(s, NORMAL_LOG) > 0;
        const remaining = needBars - bankCount(s, STEEL_BAR) - held(s, STEEL_BAR);
        const leg = nextSteelLeg(remaining, bankCount(s, COAL) + held(s, COAL), pickWorn ? 28 : 27, kit ? 2 : 0);
        console.log(`MORYTANIA_PREP_STEEL_LEG ${JSON.stringify({ remaining, coal: bankCount(s, COAL) + held(s, COAL), leg })}`);
        if (!leg) break;
        await depositPack(s, i => PICKAXES.includes(i.id) || (leg.kind === 'mine' && [KNIFE, NORMAL_LOG, COAL].includes(i.id)));
        const take = leg.kind === 'smelt'
            ? [{ id: IRON_ORE, amount: leg.bars - held(s, IRON_ORE) }, { id: COAL, amount: 2 * leg.bars - held(s, COAL) }]
            : [{ id: KNIFE, amount: kit ? 1 - held(s, KNIFE) : 0 }, { id: NORMAL_LOG, amount: kit ? 1 - held(s, NORMAL_LOG) : 0 },
                { id: COAL, amount: Math.min(bankCount(s, COAL), leg.coal - held(s, COAL)) }];
        const rows = take.filter(r => r.amount > 0);
        if (rows.length && !(await withdrawBatchFast(s as any, rows, undefined, { requireObservation: true })).ok) {
            throw Error(`steel ${leg.kind} leg withdrawal unobserved`);
        }
        if (leg.kind === 'mine') {
            await walkFromBank(s, () => walkNoSpells(s, mineAt, 'Mining Guild coal'));
            for (let round = 0; round < 4 && held(s, COAL) < leg.coal && s.sdk.getInventory().length < 28; round++) {
                try {
                    await mine(s, [{ id: COAL, count: leg.coal - held(s, COAL), how: 'mine' }]);
                } catch {
                    if (s.sdk.getInventory().length < 28 && held(s, COAL) < leg.coal) await walkNoSpells(s, mineAt, 'Mining Guild coal retry');
                }
            }
            await reopen('Mining Guild bank iron');
        } else {
            await walkFromBank(s, () => walkNoSpells(s, FALADOR_FURNACE_STAND, 'Falador furnace'));
            if (await smelt(s, 'steel', COAL, leg.bars, STEEL_BAR) !== leg.bars) throw Error('steel smelt short');
            await reopen('Mining Guild bank steel bars');
        }
    }
    await depositPack(s, i => PICKAXES.includes(i.id) || i.id === HAMMER);
    if (bankCount(s, STEEL_BAR) < needBars) throw Error(`steel bars short: ${bankCount(s, STEEL_BAR)} < ${needBars}`);
    // The anvil needs the hammer; the mine legs left it in the bank.
    if (held(s, HAMMER) === 0 && !(await withdrawBatchFast(s as any, [{ id: HAMMER, amount: 1 }], undefined, { requireObservation: true })).ok) {
        throw Error('hammer withdrawal unobserved after the steel legs');
    }
}

async function smeltAndSmithAllNails(
    s: Session,
    targetNails: number,
    alsoWarhammer: boolean,
    needVials: number,
    depositBank: { x: number; z: number; level: number } = VARROCK_EAST_BANK,
    keepBankOpen = false,
): Promise<number> {
    await walk(s, FALADOR_WEST_BANK, 'Falador bank nails setup');
    if (!(await ensureBankOpen(s as any, { targetBank: FALADOR_WEST_BANK, boundsRadius: 4 })).ok) {
        throw Error('Falador bank did not open');
    }
    await depositPack(s, i => i.id === STEEL_NAILS || i.id === STEEL_BAR || i.id === KNIFE || i.id === NORMAL_LOG);
    if (held(s, NORMAL_LOG) > 1) {
        const extra = s.sdk.getInventory().find(i => i.id === NORMAL_LOG);
        if (extra) await s.bot.depositItem(extra, held(s, NORMAL_LOG) - 1);
    }
    const bankedNails = bankCount(s, STEEL_NAILS);
    const totalNails = bankedNails + held(s, STEEL_NAILS);
    const needWarhammer = alsoWarhammer && bankCount(s, STEEL_WARHAMMER) === 0 && held(s, STEEL_WARHAMMER) === 0;
    if (totalNails >= targetNails && !needWarhammer && needVials <= 0) {
        await depositPack(s);
        await s.bot.closeBank();
        return totalNails;
    }
    const needNails = Math.max(0, targetNails - bankedNails);
    const nailBars = Math.max(0, Math.ceil((needNails - held(s, STEEL_NAILS)) / 2));
    const needBarsTotal = nailBars + (needWarhammer ? WARHAMMER_RECIPE.bars : 0);
    await ensurePickaxeEquippedOrHeld(s);
    const pickWorn = wornHas(s, PICKAXES);
    const barsLeft = needBarsTotal - bankCount(s, STEEL_BAR) - held(s, STEEL_BAR);
    const miningLevel = s.sdk.getSkill('Mining')?.baseLevel ?? 0;
    const useCoalFirst = barsLeft > 0 && miningLevel >= 60 && bankCount(s, IRON_ORE) + held(s, IRON_ORE) >= barsLeft;
    const singleTripBars = Math.floor(((pickWorn ? 28 : 27) - 2) / 3);
    const useGuildOreFirst = barsLeft > singleTripBars && miningLevel >= 60 && !useCoalFirst;
    // Always keep the 2-slot knife+log 3t mining kit (Bronze pickaxe drops from 8t -> 3t/swing); defer HAMMER during
    // multi-trip mining so two gem slots stay free without adding a bank trip.
    const deferHammer = useGuildOreFirst || (barsLeft > 0 && !useCoalFirst && barsLeft > Math.floor(((pickWorn ? 28 : 27) - 3) / 3));
    const withdrawHammerAtOpenBank = async () => {
        if (held(s, HAMMER) > 0) return;
        const hRow = s.sdk.getState()?.bank?.items.find(i => i.id === HAMMER);
        if (!hRow || !(await s.bot.withdrawItem(hRow, 1)).success) throw Error('no hammer in bank');
        await waitUntil(s, () => held(s, HAMMER) > 0, { timeoutTicks: 4 });
    };
    if (!deferHammer) await withdrawHammerAtOpenBank();
    if (held(s, KNIFE) === 0) {
        const kRow = s.sdk.getState()?.bank?.items.find(i => i.id === KNIFE);
        if (kRow) {
            await s.bot.withdrawItem(kRow, 1);
            await waitUntil(s, () => held(s, KNIFE) > 0, { timeoutTicks: 4 });
        }
    }
    if (held(s, KNIFE) > 0 && held(s, NORMAL_LOG) === 0) {
        const lRow = s.sdk.getState()?.bank?.items.find(i => i.id === NORMAL_LOG);
        if (lRow) {
            await s.bot.withdrawItem(lRow, 1);
            await waitUntil(s, () => held(s, NORMAL_LOG) > 0, { timeoutTicks: 4 });
        }
    }

    const withdrawVialCoinsAtOpenBank = async () => {
        const minCoins = vialCoinsNeeded(needVials);
        if (minCoins <= 0 || held(s, COINS) >= minCoins) return;
        const coinRow = s.sdk.getState()?.bank?.items.find(i => i.id === COINS);
        const needCoins = minCoins - held(s, COINS);
        if (coinRow && coinRow.count >= needCoins && (await s.bot.withdrawItem(coinRow, needCoins)).success) {
            await waitUntil(s, () => held(s, COINS) >= minCoins, { timeoutTicks: 4 });
        }
    };
    const depositTeleLeg: MorytaniaTeleLeg = depositBank === CATHERBY_BANK ? 'camelot' : 'varrock';
    const withdrawDepositTeleAtOpenBank = async () => {
        const magic = s.sdk.getSkill('Magic')?.baseLevel ?? 1;
        const plan = morytaniaTeleRunes(id => bankCount(s, id) + held(s, id), magic, [depositTeleLeg]);
        const need = plan.map(r => ({ id: r.id, amount: Math.max(0, r.amount - held(s, r.id)) })).filter(r => r.amount > 0);
        const newSlots = need.filter(r => held(s, r.id) === 0).length;
        if (need.length === 0 || s.sdk.getInventory().length + newSlots > 28) return;
        await withdrawBatchFast(s as any, need, undefined, { requireObservation: true }).catch(() => undefined);
    };

    if (useCoalFirst) {
        await coalFirstSteel(s, needBarsTotal);
    } else if (useGuildOreFirst) {
        await guildOreFirstSteel(s, needBarsTotal);
    }
    let bankedBars = bankCount(s, STEEL_BAR);
    while (bankedBars + held(s, STEEL_BAR) < needBarsTotal) {
        const stillNeedBars = needBarsTotal - bankedBars - held(s, STEEL_BAR);
        const freeSlots = 28 - s.sdk.getInventory().length;
        const batch = steelOreBatch(stillNeedBars, freeSlots, held(s, IRON_ORE), held(s, COAL));
        const batchBars = batch.bars;
        if (batchBars <= 0) {
            // Deposit currently held bars so the next Dwarven Mine trip has full ore capacity.
            const heldBar = s.sdk.getInventory().find(i => i.id === STEEL_BAR);
            if (!heldBar) throw Error('no space for ores during steel nails prep');
            await s.bot.depositItem(heldBar, held(s, STEEL_BAR));
            await waitTicks(s, 1);
            bankedBars = bankCount(s, STEEL_BAR);
            continue;
        }
        for (const [id, need] of [[IRON_ORE, batch.ironNeeded], [COAL, batch.coalNeeded]] as const) {
            if (!need) continue;
            const row = s.sdk.getState()?.bank?.items.find(i => i.id === id && i.count > 0);
            if (!row) continue;
            const take = Math.min(row.count, need), goal = held(s, id) + take;
            await s.bot.withdrawItem(row, take);
            await waitUntil(s, () => held(s, id) >= goal, { timeoutTicks: 4 });
        }
        await s.bot.closeBank();

        await finishSteelLoad(s, batchBars);

        if (bankedBars + held(s, STEEL_BAR) < needBarsTotal || bankedBars > 0 || held(s, HAMMER) === 0) {
            await walkNoSpells(s, FALADOR_WEST_BANK, 'Falador bank steel bars');
            if (!(await ensureBankOpen(s as any, { targetBank: FALADOR_WEST_BANK, boundsRadius: 4 })).ok) {
                throw Error('Falador bank did not reopen for steel bars');
            }
            bankedBars = bankCount(s, STEEL_BAR);
            if (bankedBars + held(s, STEEL_BAR) >= needBarsTotal) {
                if (bankedBars > 0) {
                    const barRow = s.sdk.getState()?.bank?.items.find(i => i.id === STEEL_BAR)!;
                    await s.bot.withdrawItem(barRow, Math.min(bankedBars, needBarsTotal - held(s, STEEL_BAR)));
                    await waitUntil(s, () => held(s, STEEL_BAR) >= needBarsTotal, { timeoutTicks: 4 });
                }
                await withdrawHammerAtOpenBank();
                await withdrawVialCoinsAtOpenBank();
                await withdrawDepositTeleAtOpenBank();
                await s.bot.closeBank();
                break;
            }
            await depositPack(s, i => [STEEL_NAILS, KNIFE, NORMAL_LOG, ...(deferHammer ? [] : [HAMMER]), IRON_ORE, COAL, ...PICKAXES].includes(i.id));
            bankedBars = bankCount(s, STEEL_BAR);
        } else {
            break;
        }
    }

    if (s.sdk.getState()?.bank?.isOpen) {
        if (bankedBars > 0 && held(s, STEEL_BAR) < needBarsTotal) {
            const barRow = s.sdk.getState()?.bank?.items.find(i => i.id === STEEL_BAR)!;
            await s.bot.withdrawItem(barRow, Math.min(bankedBars, needBarsTotal - held(s, STEEL_BAR)));
            await waitUntil(s, () => held(s, STEEL_BAR) >= needBarsTotal, { timeoutTicks: 4 });
        }
        await withdrawHammerAtOpenBank();
        await withdrawVialCoinsAtOpenBank();
        await withdrawDepositTeleAtOpenBank();
        await leaveBank(s);
    }
    if ((needVials > 0 && held(s, COINS) < vialCoinsNeeded(needVials)) || held(s, HAMMER) === 0) {
        await walk(s, FALADOR_WEST_BANK, 'Falador bank vial coins');
        await bankShut(s);
        if (!(await ensureBankOpen(s as any, { targetBank: FALADOR_WEST_BANK, boundsRadius: 4 })).ok) {
            throw Error('Falador bank did not open for vial coins');
        }
        await withdrawHammerAtOpenBank();
        await withdrawVialCoinsAtOpenBank();
        await withdrawDepositTeleAtOpenBank();
        await leaveBank(s);
    }

    if (held(s, STEEL_BAR) > 0) {
        await walkNoSpells(s, DORIC_ANVIL_STAND, "Doric's anvil");
        await bankShut(s);
        const nailsBarsAvailable = needWarhammer ? Math.max(0, held(s, STEEL_BAR) - WARHAMMER_RECIPE.bars) : held(s, STEEL_BAR);
        if (nailsBarsAvailable > 0 && totalNails < targetNails) {
            await smithAllNails(s, nailsBarsAvailable);
        }
        if (needWarhammer && (s.sdk.getSkill('Smithing')?.baseLevel ?? 1) >= WARHAMMER_RECIPE.level) {
            await smithOneWarhammer(s);
        }
    }
    await bankShut(s);
    if (needVials > 0) {
        await ensureVialsOfWater(s, needVials);
    }

    await castMorytaniaTeleport(s, depositTeleLeg);
    const bankTrip = await walkFar(s, await getWorld(), depositBank);
    if (!bankTrip.ok) throw Error(`bank deposit nails walk: ${bankTrip.detail ?? bankTrip.reason}`);
    if (!(await ensureBankOpen(s as any, { targetBank: depositBank, boundsRadius: 4 })).ok) {
        throw Error(`${depositBank === CATHERBY_BANK ? 'Catherby' : 'Varrock east'} bank did not open after nails`);
    }
    await depositPack(s);
    const finalNails = bankCount(s, STEEL_NAILS);
    if (!keepBankOpen) await s.bot.closeBank();
    if (finalNails < targetNails) throw Error(`steel nails short: ${finalNails} < ${targetNails}`);
    return finalNails;
}

export interface FallbackMealMethod {
    kind: 'shark' | 'lobster' | 'tuna' | 'shrimp';
    rawIds: readonly number[];
    toolId: number;
    toolShopName: RegExp | null;
    toolCost: number;
    spotOp: RegExp;
    useSharkSpot: boolean;
    highMealOnly: boolean;
    targetMeals: number;
    extraCatch: number;
}

/** Fishes `want` sharks until `late`. A shark takes 23 to 52 ticks (route run 51751278048, seeds 7 to 9), so the budget can
 *  end one shark short: the trip then goes on with the sharks in the pack, and the sweep fills a shortfall with other
 *  owned meals (mealPlan). */
export async function catchMealSharks(want: number, held: () => number, late: () => boolean, fish: (count: number, stop: () => boolean) => Promise<unknown>): Promise<void> {
    try {
        await fish(want, late);
    } catch (e) {
        if (!late() || held() === 0) throw e;
    }
}

/** Picks the highest-healing Catherby fish-and-cook fallback meal tier supported by Fishing/Cooking levels and tools. */
export function selectFallbackMealMethod(
    fishingLevel: number,
    cookingLevel: number,
    countOf: (id: number) => number,
): FallbackMealMethod | null {
    if (fishingLevel >= 76 && cookingLevel >= 80) {
        return {
            kind: 'shark',
            rawIds: [RAW_SHARK],
            toolId: HARPOON,
            toolShopName: /^harpoon$/i,
            toolCost: 5,
            spotOp: /^harpoon$/i,
            useSharkSpot: true,
            highMealOnly: true,
            // Fill the fishing trip. Earlier Morytania quests spend part of
            // this supply before the ghost can force another round.
            targetMeals: 22,
            extraCatch: 2,
        };
    }
    if (fishingLevel >= 40 && cookingLevel >= 40) {
        return {
            kind: 'lobster',
            rawIds: [RAW_LOBSTER],
            toolId: LOBSTER_POT,
            toolShopName: /^lobster pot$/i,
            toolCost: 20,
            spotOp: /^cage$/i,
            useSharkSpot: false,
            highMealOnly: true,
            targetMeals: TARGET_SHARKS,
            extraCatch: 6,
        };
    }
    if (fishingLevel >= 35 && cookingLevel >= 30) {
        return {
            kind: 'tuna',
            rawIds: [RAW_TUNA],
            toolId: HARPOON,
            toolShopName: /^harpoon$/i,
            toolCost: 5,
            spotOp: /^harpoon$/i,
            useSharkSpot: false,
            highMealOnly: false,
            targetMeals: TARGET_SHARKS,
            extraCatch: 5,
        };
    }
    if (countOf(SMALL_NET) > 0) {
        return {
            kind: 'shrimp',
            rawIds: [RAW_SHRIMP, RAW_ANCHOVIES],
            toolId: SMALL_NET,
            toolShopName: null,
            toolCost: 0,
            spotOp: /^net$/i,
            useSharkSpot: true,
            highMealOnly: false,
            targetMeals: TARGET_SHARKS,
            extraCatch: 2,
        };
    }
    return null;
}

async function ensureFallbackMeals(s: Session, herbsCovered: boolean, mealTarget?: number): Promise<boolean> {
    // The levels of now: the cold of the ice in Desert Treasure takes them, and catchSharks refuses a drained angler.
    const fishingLevel = s.sdk.getSkill('Fishing')?.level ?? 1;
    const cookingLevel = s.sdk.getSkill('Cooking')?.level ?? 1;
    if (!s.sdk.getState()?.bank?.isOpen) {
        const bankTrip = await walkFar(s, await getWorld(), CATHERBY_BANK);
        if (!bankTrip.ok) throw Error(`Catherby bank meals walk: ${bankTrip.detail ?? bankTrip.reason}`);
        if (!(await ensureBankOpen(s as any, { targetBank: CATHERBY_BANK, boundsRadius: 4 })).ok) {
            throw Error('Catherby bank did not open for meals');
        }
        await depositPack(s);
    }
    const tarrominReady = herbsCovered || await ensureCleanTarrominAtOpenBank(s, CATHERBY_BANK);
    const method = selectFallbackMealMethod(fishingLevel, cookingLevel, id => bankCount(s, id) + held(s, id));
    const plan = method && method.highMealOnly && mealTarget !== undefined ? { ...method, targetMeals: mealTarget } : method;
    if (!plan) {
        await s.bot.closeBank();
        return tarrominReady;
    }

    const usableCount = () => (plan.highMealOnly ? HIGH_MEAL_IDS : PLAIN_FOOD).reduce((n, id) => n + bankCount(s, id), 0);
    const currentMeals = usableCount();
    if (currentMeals >= plan.targetMeals) {
        await s.bot.closeBank();
        return tarrominReady;
    }

    const need = Math.min(26, plan.targetMeals - currentMeals + plan.extraCatch);
    const rawHeld = () => plan.rawIds.reduce((n, id) => n + held(s, id), 0);
    for (const rawId of plan.rawIds) {
        const left = need - rawHeld();
        if (left <= 0) break;
        const rawRow = s.sdk.getState()?.bank?.items.find(i => i.id === rawId && i.count > 0);
        if (rawRow) {
            const before = rawHeld();
            await s.bot.withdrawItem(rawRow, Math.min(rawRow.count, left));
            await waitUntil(s, () => rawHeld() > before, { timeoutTicks: 4 });
        }
    }

    let needToolBuy = false;
    if (rawHeld() < need && held(s, plan.toolId) === 0) {
        const toolRow = s.sdk.getState()?.bank?.items.find(i => i.id === plan.toolId && i.count > 0);
        if (toolRow) {
            if (!(await s.bot.withdrawItem(toolRow, 1)).success) throw Error(`fishing tool ${plan.toolId} withdraw refused`);
            await waitUntil(s, () => held(s, plan.toolId) > 0, { timeoutTicks: 4 });
        } else if (plan.toolShopName) {
            needToolBuy = true;
            const wantCoins = Math.max(50, plan.toolCost * 2);
            if (held(s, COINS) < wantCoins) {
                const coinRow = s.sdk.getState()?.bank?.items.find(i => i.id === COINS && i.count > 0);
                if (coinRow) {
                    const takeCoins = Math.min(coinRow.count, wantCoins - held(s, COINS));
                    if ((await s.bot.withdrawItem(coinRow, takeCoins)).success) {
                        await waitUntil(s, () => held(s, COINS) >= wantCoins || held(s, COINS) > 0, { timeoutTicks: 4 });
                    }
                }
            }
        } else {
            await s.bot.closeBank();
            return tarrominReady;
        }
    }
    if (plan.kind === 'shark' && rawHeld() < need && bankCount(s, KNIFE) && bankCount(s, NORMAL_LOG)) {
        const kit = [KNIFE, NORMAL_LOG].map(id => ({ id, amount: 1 }));
        if (!(await withdrawBatchFast(s, kit, undefined, { requireObservation: true })).ok) {
            throw Error('shark fishing kit withdrawal unobserved');
        }
    }
    await leaveBank(s);

    if (needToolBuy && held(s, plan.toolId) === 0 && plan.toolShopName) {
        await walk(s, HARRY_SHOP, 'Harry fishing shop');
        if (!(await openNearestShop(s, /^harry$/i, 12))) throw Error('Harry shop did not open for fishing tool');
        await buyExact(s, plan.toolShopName, plan.toolId, 1);
        await s.bot.closeShop();
        if (held(s, plan.toolId) === 0) throw Error(`failed to buy fishing tool ${plan.toolId} from Harry`);
    }
    await bankShut(s);

    if (rawHeld() < need) {
        await walk(s, CATHERBY_SHARKS, 'Catherby fishing spots');
        const fishDeadline = s.tick() + 1200;
        if (plan.kind === 'shark') {
            await catchMealSharks(need - rawHeld(), rawHeld, () => s.tick() >= fishDeadline, (n, stop) => catchSharks(s, n, stop));
        }
        let activeSpot: { index: number; x: number; z: number } | null = null;
        const spotMatches = (n: { id: number; name: string; optionsWithIndex: readonly { text: string; opIndex: number }[] }) =>
            plan.useSharkSpot
                ? sharkSpot(n) && n.optionsWithIndex.some(o => plan.spotOp.test(o.text))
                : /^fishing spot$/i.test(n.name) && n.optionsWithIndex.some(o => plan.spotOp.test(o.text));
        while (rawHeld() < need && s.sdk.getInventory().length < 28 && s.tick() < fishDeadline) {
            const dlg = s.sdk.getDialog();
            if (dlg?.isOpen && !dlg.isWaiting) await s.sdk.sendClickDialog(0).catch(() => undefined);
            const npcs = s.sdk.getState()?.nearbyNpcs ?? [];
            const stillSame = activeSpot && npcs.some(n => n.index === activeSpot!.index && n.x === activeSpot!.x && n.z === activeSpot!.z && spotMatches(n));
            if (!stillSame) {
                const spot = npcs.filter(n => spotMatches(n) && n.reachable !== false).sort((a, b) => a.distance - b.distance)[0]
                    ?? npcs.filter(spotMatches).sort((a, b) => a.distance - b.distance)[0];
                if (!spot) { await waitTicks(s, 2); continue; }
                const opt = spot.optionsWithIndex.find(o => plan.spotOp.test(o.text));
                if (!opt) { await waitTicks(s, 2); continue; }
                activeSpot = { index: spot.index, x: spot.x, z: spot.z };
                await s.sdk.sendInteractNpc(spot.index, opt.opIndex);
                await waitTicks(s, 3);
            } else {
                await waitTicks(s, 2);
            }
        }
    }

    if (rawHeld() > 0) {
        await walkNoSpells(s, CATHERBY_RANGE, 'Catherby cooking range');
        let progress = s.tick();
        let last = rawHeld();
        while (rawHeld() > 0 && s.tick() - progress < 40) {
            const st = s.sdk.getState();
            const range = st?.nearbyLocs.find(l => /^(range|cooking range)$/i.test(l.name) && l.x === 2817 && (l.z === 3443 || l.z === 3444))
                ?? st?.nearbyLocs.find(l => /^(range|cooking range)$/i.test(l.name) && Math.max(Math.abs(l.x - 2816), Math.abs(l.z - 3443)) <= 2);
            if (!range) break;
            const raw = s.sdk.getInventory().find(i => plan.rawIds.includes(i.id));
            if (!raw) break;
            await s.sdk.sendUseItemOnLoc(raw.slot, range.x, range.z, range.id);
            await waitUntil(s, () => rawHeld() < last, { timeoutTicks: 10 });
            if (rawHeld() < last) {
                last = rawHeld();
                progress = s.tick();
            }
        }
    }

    await walkNoSpells(s, CATHERBY_BANK, 'Catherby bank deposit meals');
    let bankedMeals = 0;
    let tarrominAfter = tarrominReady;
    if ((await ensureBankOpen(s as any, { targetBank: CATHERBY_BANK, boundsRadius: 4 })).ok) {
        await depositPack(s);
        bankedMeals = usableCount();
        if (!tarrominAfter) tarrominAfter = await ensureCleanTarrominAtOpenBank(s, CATHERBY_BANK);
        await s.bot.closeBank();
    }
    if (bankedMeals === 0) throw Error(`failed to cook ${plan.kind} fallback meals`);
    return tarrominAfter;
}

const SHARK = 385;
/** Owned food that the sweep adds in the free slots when the meals are short: meat pizza, meat pie. */
const TREUS_SPARE_FOOD = [2293, 2327];

/**
 * The sharks to fish so that the Haunted Mine pack survives the worst measured Treus fight without the script's
 * mid-round exit (treusReserve). The sweep stages the preset's meal count and fills a shark shortfall with other
 * owned meals in the order of mealIds (mealPlan). The script eats every meal (resolveQuestFood). Each
 * fished shark replaces one of those meals. Owned cooked food that covers the fight gives 0. The sweep also refuses the
 * mine with fewer meals than its fight plan counts, unless they carry the start reserve (treusMealsShort).
 */
export function treusSharkShortfall(countOf: (id: number) => number, hitpoints: number): number {
    const food = withFightMeals(needs(presetFor('hauntedmine'), true, 'hauntedmine'), 'hauntedmine', hitpoints);
    const slots = [...food.values()].reduce((n, c) => n + c, 0);
    const owned = mealIds().reduce((n, id) => n + countOf(id), 0), counted = fightMeals('hauntedmine', hitpoints);
    const covered = (extra: number) => {
        if (owned + extra < counted) return false;
        const bank = mealIds().map(id => ({ id, count: countOf(id) + (id === SHARK ? extra : 0) }));
        const taken = mealPlan(food, [], bank);
        return treusCovered(hitpoints, [...taken, ...treusTopUp(hitpoints, taken, TREUS_SPARE_FOOD.map(id => ({ id, count: countOf(id) - countById(taken, id) })), slots)]);
    };
    for (let extra = 0; extra < slots; extra++) if (covered(extra)) return extra;
    return slots;
}

/**
 * Whether the owned cooked meals cover the start reserve of the Treus fight. A run at Canifis with only the Haunted Mine
 * open then fights with them: the shark trip to Catherby and back takes about 1,200 ticks. With salmon alone the fight won
 * at 4 of 4 seeds with 2 to 7 meals (extra:sweep-hauntedmine-resume-8-boss).
 */
export function treusMealsCarry(countOf: (id: number) => number, hitpoints: number): boolean {
    const food = withFightMeals(needs(presetFor('hauntedmine'), true, 'hauntedmine'), 'hauntedmine', hitpoints);
    return !treusReserve(hitpoints, mealPlan(food, [], mealIds().map(id => ({ id, count: countOf(id) }))), true).leave;
}

/** A stage of Shades of Mort'ton before the temple stands: one dose for Razmire's store and one for Ulsquire. */
const MORTTON_TEMPLE_STAGE = 55;
/** Whether Shades of Mort'ton has begun and its serums are made, or the account owns the parts of the one brew that the quest
 * makes for a missing dose (sweep-plan.ts morttonBrewKit). Else a restart with one dose fetches logs and a tinderbox for
 * more ashes: 230 ticks. */
export const morttonSerumMade = (countOf: (id: number) => number, started: boolean): boolean =>
    started && (morttonDoses(countOf) >= morttonDosesNeeded(MORTTON_TEMPLE_STAGE)
        || (morttonDoses(countOf) > 0 && morttonBrewKit(MORTTON_TEMPLE_STAGE, countOf, () => 0).length > 0));
const morttonFlag = (s: Session) => questFlags(s.client)?.find(f => f.name === 'Shades of Mortton')?.state;
const morttonStarted = (s: Session): boolean => morttonFlag(s) === 'started';
const morttonUnopened = (s: Session): boolean => morttonFlag(s) === 'not started';

export interface MorytaniaPrepPlan {
    coins: number;
    haveSickle: boolean;
    needSickleMould: boolean;
    sickleHaveBar: boolean;
    sickleHaveOre: boolean;
    needNails: boolean;
    needFireStaff: boolean;
    needChisel: boolean;
    needTinder: number;
    needLongsword: boolean;
    needSwords: number;
    needDagger: boolean;
    needMace: boolean;
    needWarhammer: boolean;
    smithWarhammer: boolean;
    needVials: number;
    needAir: number;
    deathBuyQty: number;
    varrockWithdrawCoins: number;
    roadCoins: number;
    logsToChop: number;
    needFallbackSharks: boolean;
    /** Shades of Mort'ton still needs clean tarromin that the bank does not hold. */
    needTarromin: boolean;
    /** The high meals (HIGH_MEAL_IDS) that the shark trip fills the bank to; undefined keeps the method's own target. */
    fallbackMealTarget?: number;
}

/** The quests whose completion planMorytaniaPrep reads, lower-cased. */
export const MORYTANIA_PREP_QUESTS = ['nature spirit', 'shades of mortton', 'in search of the myreque', 'haunted mine'] as const;

type VarrockNeeds = Pick<MorytaniaPrepPlan, 'needFireStaff' | 'needChisel' | 'needTinder' | 'needLongsword' | 'needSwords' | 'needDagger'>;

/** The goods of the Varrock round beside the runes, with the coins of one unit. */
export const varrockGoods = (p: VarrockNeeds): { id: number; count: number; coins: number }[] => [
    { id: STAFF_OF_FIRE, count: Number(p.needFireStaff), coins: 1500 },
    { id: CHISEL, count: Number(p.needChisel), coins: 5 },
    { id: TINDERBOX, count: p.needTinder, coins: 5 },
    { id: STEEL_LONGSWORD, count: Number(p.needLongsword), coins: 500 },
    { id: STEEL_SWORD, count: p.needSwords, coins: 330 },
    { id: STEEL_DAGGER, count: Number(p.needDagger), coins: 130 },
].filter(g => g.count > 0);

/** The goods of the round that the pack still lacks. */
export const varrockShort = (goods: readonly { id: number; count: number }[], held: (id: number) => number): { id: number; count: number }[] =>
    goods.map(g => ({ id: g.id, count: g.count - held(g.id) })).filter(g => g.count > 0);

/** The air runes that a shelf of `shelf` sells for `coins`, after the coins of the goods that the round still lacks. */
export function varrockAirs(p: VarrockNeeds & Pick<MorytaniaPrepPlan, 'needAir'>, coins: number, shelf: number, held: (id: number) => number): number {
    const goods = varrockGoods(p), price = new Map(goods.map(g => [g.id, g.coins]));
    const keep = varrockShort(goods, held).reduce((n, g) => n + g.count * price.get(g.id)!, 0);
    return unitsWithin(coins - keep, p.needAir, shelf, auburyRunePrice);
}

/** Computes Varrock/Falador shopping, coin reserve, log chop, and fallback shark requirements from bank counts. */
export function planMorytaniaPrep(
    countOf: (id: number) => number,
    magicLevel: number,
    smithingLevel = 39,
    done?: ReadonlySet<string>,
    canSupplySharks = false,
    hitpoints = 99,
    morttonStarted = false,
    morttonUnopened = false,
): MorytaniaPrepPlan {
    const natureDone = done?.has('nature spirit') ?? false;
    const morttonDone = done?.has('shades of mortton') ?? false;
    const myrequeDone = done?.has('in search of the myreque') ?? false;
    const hauntedDone = done?.has('haunted mine') ?? false;

    const coins = countOf(COINS);
    // A death can take the blessed sickle. The grotto blesses a second silver one (quest_druidspirit.rs2:367-386).
    const haveSickle = natureDone && myrequeDone || countOf(SILVER_SICKLE) > 0 || natureDone && countOf(BLESSED_SICKLE) > 0;
    const needSickleMould = !haveSickle && countOf(SICKLE_MOULD) === 0;
    const sickleHaveBar = countOf(SILVER_BAR) > 0;
    const sickleHaveOre = countOf(SILVER_ORE) > 0;
    const needNails = !myrequeDone && countOf(STEEL_NAILS) < TARGET_NAILS;

    const needFireStaff = !hauntedDone && countOf(STAFF_OF_FIRE) === 0;
    const needChisel = !hauntedDone && countOf(CHISEL) === 0;
    // The serums use up the tarromin, the vials and the ashes: a restart after them needs only the pyre's log and tinderbox.
    const serumMade = morttonSerumMade(countOf, morttonStarted);
    const ashesReady = serumMade || countOf(592) >= 2;
    const wantTinder = morttonDone ? (hauntedDone ? 0 : 1) : (ashesReady ? 1 : 2);
    const needTinder = Math.max(0, wantTinder - countOf(TINDERBOX));
    const needLongsword = !myrequeDone && countOf(STEEL_LONGSWORD) === 0;
    const needSwords = myrequeDone ? 0 : Math.max(0, 2 - countOf(STEEL_SWORD));
    const needDagger = !myrequeDone && countOf(STEEL_DAGGER) === 0;
    const needMace = !myrequeDone && countOf(STEEL_MACE) === 0;
    const needWarhammer = !myrequeDone && countOf(STEEL_WARHAMMER) === 0;
    const smithWarhammer = needWarhammer && smithingLevel >= 36;
    // Jatix is on the smithing loop. Without that trip use the two vials beside the diary.
    const needVials = morttonDone || serumMade || !(needNails || smithWarhammer) ? 0 : Math.max(0, TARGET_VIALS - countOf(VIAL_WATER));
    const needAir = hauntedDone ? 0 : Math.max(0, TARGET_AIR_RUNES - countOf(AIR_RUNE));
    const haveDeath = countOf(DEATH_RUNE);
    const needDeath = !hauntedDone && magicLevel >= 59 ? Math.max(0, TARGET_DEATH_RUNES - haveDeath) : 0;

    // Reserve coins for Mort'ton temple sets (4,000), optional Rellekka Steel warhammer + boat (~1,000), and Haunted Mine.
    const postVarrockReserve = (morttonDone ? 0 : 4000)
        + (hauntedDone ? 0 : 800)
        + (needWarhammer && !smithWarhammer ? 1000 : 0)
        + (needMace ? 250 : 0)
        + (needSickleMould ? 50 : 0);
    const fixedVarrockCost = needAir * 6
        + varrockGoods({ needFireStaff, needChisel, needTinder, needLongsword, needSwords, needDagger }).reduce((n, g) => n + g.count * g.coins, 0);
    const spareForDeath = Math.max(0, coins - postVarrockReserve - fixedVarrockCost);
    const rawDeathQty = Math.min(needDeath, Math.floor(spareForDeath / 200));
    const deathBuyQty = haveDeath + rawDeathQty >= MIN_DEATH_RESERVE ? rawDeathQty : 0;
    // An air rune costs 24 coins on a shelf that lacks 500 of its 2,000, so the round carries every coin above the reserve for them.
    const varrockWithdrawCoins = Math.min(coins, Math.max(fixedVarrockCost + deathBuyQty * 200 + 300, needAir > 0 ? coins - postVarrockReserve : 0));
    const roadCoins = (needSickleMould ? 50 : 0) + (needMace ? 300 : 0) + vialCoinsNeeded(needVials);

    const bankLogs = countOf(NORMAL_LOG);
    const extraMorttonLogs = morttonDone ? 0 : (ashesReady ? Math.max(0, 1 - bankLogs) : Math.max(0, 3 - bankLogs));
    const needKnifeLog = (needNails && countOf(KNIFE) > 0 && bankLogs === 0) ? 1 : 0;
    const logsToChop = needKnifeLog + extraMorttonLogs;

    // The spare meals of an account that fishes sharks are every meal that the sweep stages, trout and cakes too.
    const decentMeals = (canSupplySharks ? mealIds() : QUEST_MEAL_IDS).reduce((n, id) => n + countOf(id), 0);
    const highMeals = HIGH_MEAL_IDS.reduce((n, id) => n + countOf(id), 0);
    const plainFood = PLAIN_FOOD.reduce((n, id) => n + countOf(id), 0);
    const needTarromin = !morttonDone && !serumMade && !morttonTableAvailable(done, morttonUnopened) && countOf(CLEAN_TARROMIN) + countOf(GRIMY_TARROMIN) < TARGET_TARROMIN;
    // Treus can force several rounds without a bank, and the boss pack holds a fixed meal count. Owned cooked food
    // goes first: the trip fishes only the sharks that the worst measured fight still lacks, plus the meals of the
    // chain's earlier scripted fight (Priest in Peril), because the sweep stages sharks before salmon.
    const treusShort = !hauntedDone && canSupplySharks ? treusSharkShortfall(countOf, hitpoints) : 0;
    // The sweep does not start Priest in Peril with fewer meals than this (fightMealsShort).
    const priestMeals = done?.has('priest in peril') ? 0 : fightMeals('priestperil', hitpoints);
    const bossSharks = treusShort > 0 ? treusShort + TREUS_SPARE_SHARKS + priestMeals : 0;
    const ordinaryShort = (!hauntedDone || !morttonDone || !myrequeDone)
        && decentMeals < (canSupplySharks ? Math.max(SPARE_MEALS, priestMeals) : TARGET_DECENT_MEALS)
        && highMeals < TARGET_SHARKS;
    const needFallbackSharks = bossSharks > 0 || ordinaryShort
        || (needTarromin && plainFood < EDGEVILLE_MIN_PLAIN_FOOD);
    const fallbackMealTarget = bossSharks > 0 && !ordinaryShort ? highMeals + bossSharks : undefined;

    return {
        coins, haveSickle, needSickleMould, sickleHaveBar, sickleHaveOre, needNails,
        needFireStaff, needChisel, needTinder, needLongsword, needSwords, needDagger, needMace,
        needWarhammer, smithWarhammer, needVials,
        needAir, deathBuyQty, varrockWithdrawCoins, roadCoins, logsToChop, needFallbackSharks, needTarromin, fallbackMealTarget,
    };
}

/**
 * The prep work that pays for the Paterdomus round trip from Morytania: kit, steel, logs, tarromin and meals. A rune
 * top-up alone does not: the Haunted Mine sweep stocks its own cast runes (sweep.ts hauntedMineCastRunes) and air runes
 * (sweep-needs.ts), and the Aubury death shelf can read 0 (IronKilt: 3 visits, 0 death runes bought).
 */
export function morytaniaPrepTrip(plan: MorytaniaPrepPlan): string[] {
    const work: [string, boolean][] = [
        ['sickle', !plan.haveSickle], ['nails', plan.needNails], ['fire staff', plan.needFireStaff], ['chisel', plan.needChisel],
        ['tinderbox', plan.needTinder > 0],
        ['steel weapons', plan.needLongsword || plan.needSwords > 0 || plan.needDagger || plan.needMace || plan.needWarhammer],
        ['vials', plan.needVials > 0], ['logs', plan.logsToChop > 0], ['tarromin', plan.needTarromin], ['meals', plan.needFallbackSharks],
    ];
    return work.filter(([, need]) => need).map(([name]) => name);
}

const CANIFIS_BANK = { x: 3512, z: 3480, level: 0 };

export type VarrockBankSide = 'west' | 'east';
export type VarrockShopStop = 'aubury' | 'general' | 'sword' | 'zaff';

/** Classifies a prepCheckBank coordinate inside Varrock West or Varrock East Bank so prep reuses the open bank. */
export function varrockBankSide(bank: { x: number; z: number; level: number }): VarrockBankSide | null {
    if (bank.level !== 0) return null;
    if (bank.x >= 3180 && bank.x <= 3192 && bank.z >= 3432 && bank.z <= 3448) return 'west';
    if (bank.x >= 3248 && bank.x <= 3259 && bank.z >= 3416 && bank.z <= 3426) return 'east';
    return null;
}

/** Single-pass Varrock shop sweep order ending at Varrock East Bank for the Al Kharid road south. */
export function varrockShopOrder(startSide: VarrockBankSide): readonly VarrockShopStop[] {
    return startSide === 'west'
        ? ['zaff', 'sword', 'general', 'aubury']
        : ['aubury', 'general', 'sword', 'zaff'];
}

/**
 * The bank where a prep reads its stock before it plans: Canifis on the Morytania surface (the bank list of the
 * walker has no Morytania bank), else the nearest bank. The cellar, the grotto and the Haunted Mine have none: the prep
 * walks from the mine to Canifis (a way out by Paterdomus and back costs the whole Mort Myre twice) and leaves Morytania
 * from the other two.
 */
export function prepCheckBank(p: { worldX: number; worldZ: number; level: number }): { x: number; z: number; level: number } | null {
    if (onMorytaniaSurface(p)) return CANIFIS_BANK;
    if (inMorytania(p)) return null;
    const bank = nearestBanks({ x: p.worldX, z: p.worldZ, level: p.level })[0];
    return bank ? { x: bank.x, z: bank.z, level: bank.level } : null;
}

/**
 * Every prep start (a row restart from any place) first reads the nearest bank (prepCheckBank). The prep stays and
 * returns the receipt when the held kit and meals cover the open quests (morytaniaPrepTrip): the quest sweeps stage
 * their own runes. Otherwise it returns null, out of Morytania by Paterdomus, the way the account came: the walker has
 * no link west of the Salve (the trapdoors are scripted steps), so a walk to Varrock from Morytania finds no route.
 */
type SilverMode = 'fenk' | 'fenk-bar' | 'silver-bar' | 'mortton' | undefined;

/** The quests that a prep makes nothing for: the done ones, and in mode `mortton` the three that a later row plays. */
export function prepDone(done: ReadonlySet<string>, mode: SilverMode): ReadonlySet<string> {
    return mode === 'mortton' ? new Set([...done, 'nature spirit', 'in search of the myreque', 'haunted mine']) : done;
}

type PrepCheckOutcome =
    | { craftedSickle: boolean; nails: number; stayed: true; ticks: number }
    | { stayed: false; openVarrockBank?: { x: number; z: number; level: number }; varrockSide?: VarrockBankSide; mealsOnly?: { target?: number } };

async function prepStays(s: Session, start: number, mode: SilverMode): Promise<PrepCheckOutcome> {
    const here = () => s.sdk.getState()?.player;
    let p = here();
    if (p && inMorytania(p) && !onMorytaniaSurface(p)) {
        const left = inHauntedMineGrid(p) ? await reachCanifisBank(s) : await leaveMorytania(s);
        if (!left.ok) throw Error(left.detail ?? 'the way out of Morytania failed');
        p = here();
    } else if (p && inGrottoIsland(p)) {
        // The island is under the open sky, but the walker has no way over its bridge.
        const left = await exitMorytaniaPocketsToSurface(s);
        if (!left.ok) throw Error(left.detail ?? 'the way off the grotto island failed');
        p = here();
    }
    const bank = p ? prepCheckBank(p) : null;
    if (!bank) return { stayed: false };
    await walk(s, bank, 'prep check bank');
    if (!(await ensureBankOpen(s as any, { targetBank: bank, boundsRadius: 4 })).ok) throw Error(`prep check bank at ${bank.x},${bank.z} did not open`);
    const journal = await waitForCompleteQuests(s, s.name);
    if (!journal) throw Error('morytania-prep: quest journal unknown (no live flags and no status row)');
    const countOf = (id: number) => bankCount(s, id) + held(s, id);
    const plan = planMorytaniaPrep(
        bankAndWorn(countOf, s.sdk.getEquipment()),
        s.sdk.getSkill('Magic')?.baseLevel ?? 1,
        s.sdk.getSkill('Smithing')?.baseLevel ?? 1,
        prepDone(journal.names, mode),
        (s.sdk.getSkill('Fishing')?.baseLevel ?? 1) >= 76 && (s.sdk.getSkill('Cooking')?.baseLevel ?? 1) >= 80,
        s.sdk.getSkill('Hitpoints')?.baseLevel ?? 10,
        morttonStarted(s),
        morttonUnopened(s),
    );
    let work = mode === 'fenk-bar' || mode === 'silver-bar' ? [] : morytaniaPrepTrip(plan);
    if (bank === CANIFIS_BANK && work.length === 1 && work[0] === 'meals' && MORYTANIA_PREP_QUESTS.slice(0, 3).every(q => journal.names.has(q))
        && treusMealsCarry(countOf, s.sdk.getSkill('Hitpoints')?.baseLevel ?? 10)) work = [];
    if (mode && mode !== 'mortton' && (mode === 'silver-bar' || !journal.names.has('creature of fenkenstrain')) && !countOf(SILVER_BAR)) work.push('conductor bar');
    const nails = countOf(STEEL_NAILS);
    console.log(`MORYTANIA_PREP_CHECK ${JSON.stringify({ bank, work, skippedRunes: { death: plan.deathBuyQty, air: plan.needAir } })}`);
    if (work.length === 0) {
        await s.bot.closeBank();
        return { craftedSickle: false, nails, stayed: true, ticks: s.tick() - start };
    }
    const side = varrockBankSide(bank);
    if (side) {
        // Already at an open Varrock bank: keep it open and sweep shops west-to-east (or east-to-east) without closing.
        return { stayed: false, openVarrockBank: bank, varrockSide: side };
    }
    await s.bot.closeBank();
    p = here();
    if (p && inMorytania(p)) {
        const left = await leaveMorytania(s);
        if (!left.ok) throw Error(left.detail ?? 'leaveMorytania failed');
    }
    return { stayed: false, ...(work.length === 1 && work[0] === 'meals' ? { mealsOnly: { target: plan.fallbackMealTarget } } : {}) };
}

export async function morytaniaPrep(s: Session, mode?: SilverMode) {
    const start = s.tick();
    const check = await prepStays(s, start, mode);
    if (check.stayed) return check;
    if (check.mealsOnly) {
        // The sharks come from Catherby alone: no Varrock stop first.
        await ensureFallbackMeals(s, true, check.mealsOnly.target);
        console.log(`MORYTANIA_PREP_MEALS ${JSON.stringify({ fished: true, target: check.mealsOnly.target ?? null, only: true })}`);
        return { craftedSickle: false, nails: 0, ticks: s.tick() - start };
    }
    const activeBank = check.openVarrockBank ?? VARROCK_EAST_BANK;
    const shopSide: VarrockBankSide = check.varrockSide ?? 'east';
    if (!check.openVarrockBank || !s.sdk.getState()?.bank?.isOpen) {
        await walk(s, activeBank, 'Varrock east bank entry');
        if (!(await ensureBankOpen(s as any, { targetBank: activeBank, boundsRadius: 4 })).ok) {
            throw Error('Varrock east bank did not open');
        }
    }
    await depositPack(s);
    // A journal that has not loaded reads as no complete quests; a plan from it rebuilds the kit of finished quests.
    const journal = await waitForCompleteQuests(s, s.name);
    if (!journal) throw Error('morytania-prep: quest journal unknown (no live flags and no status row)');
    const done = prepDone(journal.names, mode);
    const conductor = mode === 'silver-bar' || !!mode && mode !== 'mortton' && !done.has('creature of fenkenstrain');
    if (mode === 'fenk-bar' || mode === 'silver-bar') {
        const silver = silverTrip(id => bankCount(s, id), false, conductor);
        if (silver.rows.length && !(await withdrawBatchFast(s as any, silver.rows, undefined, { requireObservation: true })).ok) {
            throw Error('conductor ore withdrawal unobserved');
        }
        if (silver.mine) await ensurePickaxeEquippedOrHeld(s);
        await s.bot.closeBank();
        if (silver.smelts) await prepareSilver(s, { needMould: false, sickle: false, smelts: silver.smelts });
        return { craftedSickle: false, smelted: silver.smelts, ticks: s.tick() - start };
    }
    console.log(`MORYTANIA_PREP_DONE ${JSON.stringify({ source: journal.source, done: MORYTANIA_PREP_QUESTS.filter(q => done.has(q)) })}`);
    let tarrominReady = done.has('shades of mortton') || morttonTableAvailable(done, morttonUnopened(s))
        || morttonSerumMade(id => bankCount(s, id), morttonStarted(s))
        || await ensureCleanTarrominAtOpenBank(s, activeBank);

    const plan = planMorytaniaPrep(
        bankAndWorn(id => bankCount(s, id), s.sdk.getEquipment()),
        s.sdk.getSkill('Magic')?.baseLevel ?? 1,
        s.sdk.getSkill('Smithing')?.baseLevel ?? 1,
        done,
        (s.sdk.getSkill('Fishing')?.baseLevel ?? 1) >= 76 && (s.sdk.getSkill('Cooking')?.baseLevel ?? 1) >= 80,
        s.sdk.getSkill('Hitpoints')?.baseLevel ?? 10,
        morttonStarted(s),
        morttonUnopened(s),
    );
    const {
        haveSickle, needSickleMould, needNails,
        needFireStaff, needChisel, needTinder, needLongsword, needSwords, needDagger, needMace,
        smithWarhammer, needVials,
        needAir, deathBuyQty, varrockWithdrawCoins, roadCoins, logsToChop, needFallbackSharks,
    } = plan;

    const anyVarrockShops = deathBuyQty > 0 || needAir > 0 || needChisel || needTinder > 0
        || needLongsword || needSwords > 0 || needDagger || needFireStaff;
    let short: { id: number; count: number }[] = [];
    if (anyVarrockShops) {
        if (varrockWithdrawCoins > 0) {
            const cRow = s.sdk.getState()?.bank?.items.find(i => i.id === COINS);
            if (cRow && (await s.bot.withdrawItem(cRow, varrockWithdrawCoins)).success) {
                await waitUntil(s, () => held(s, COINS) > 0, { timeoutTicks: 4 });
            }
        }
        await leaveBank(s);

        // 1. Single-pass Varrock shop sweep (west-to-east from Varrock West Bank, or east-loop from Varrock East Bank).
        for (const stop of varrockShopOrder(shopSide)) {
            if (stop === 'aubury' && (deathBuyQty > 0 || needAir > 0)) {
                await walk(s, AUBURY_SHOP, 'Aubury rune shop');
                if (await openNearestShop(s, /^aubury$/i, 12)) {
                    if (deathBuyQty > 0) await buyExact(s, /^death rune$/i, DEATH_RUNE, deathBuyQty);
                    const shelf = s.sdk.getState()?.shop?.shopItems.find(i => i.id === AIR_RUNE)?.count ?? 0;
                    const airs = varrockAirs(plan, held(s, COINS), shelf, id => held(s, id));
                    if (airs > 0) await buyExact(s, /^air rune$/i, AIR_RUNE, airs);
                    await s.bot.closeShop();
                }
            } else if (stop === 'general' && (needChisel || needTinder > 0)) {
                await walk(s, VARROCK_GENERAL_STORE, 'Varrock general store');
                if (await openNearestShop(s, /^shop\s*(?:keeper|assistant)$/i, 10, n => n.z >= 3408)) {
                    if (needChisel) await buyExact(s, /^chisel$/i, CHISEL, 1);
                    if (needTinder > 0) await buyExact(s, /^tinderbox$/i, TINDERBOX, needTinder);
                    await s.bot.closeShop();
                }
            } else if (stop === 'sword' && (needLongsword || needSwords > 0 || needDagger)) {
                await walk(s, VARROCK_SWORDSHOP, 'Varrock sword shop');
                if (await openNearestShop(s, /^shop\s*(?:keeper|assistant)$/i, 10, n => n.z <= 3406)) {
                    if (needLongsword) await buyExact(s, /^steel longsword$/i, STEEL_LONGSWORD, 1);
                    if (needSwords > 0) await buyExact(s, /^steel sword$/i, STEEL_SWORD, needSwords);
                    if (needDagger) await buyExact(s, /^steel dagger$/i, STEEL_DAGGER, 1);
                    await s.bot.closeShop();
                }
            } else if (stop === 'zaff' && needFireStaff) {
                await walk(s, ZAFF_SHOP, 'Zaff staff shop');
                if (await openNearestShop(s, /^zaff$/i, 12)) {
                    await buyExact(s, /^staff of fire$/i, STAFF_OF_FIRE, 1);
                    await s.bot.closeShop();
                }
            }
            await bankShut(s);
        }

        short = varrockShort([...varrockGoods(plan), { id: AIR_RUNE, count: needAir }], id => held(s, id));
        if (short.length) console.log(`MORYTANIA_PREP_SHORT ${JSON.stringify({ short, coins: held(s, COINS) })}`);
        // Return to Varrock East Bank, deposit bought sweep items, and prepare the Al Kharid -> Falador loop.
        await walk(s, VARROCK_EAST_BANK, 'Varrock east bank deposit buys');
        if (!(await ensureBankOpen(s as any, { targetBank: VARROCK_EAST_BANK, boundsRadius: 4 })).ok) {
            throw Error('Varrock east bank did not reopen');
        }
        await depositPack(s);
    } else if (shopSide !== 'east') {
        await walkFromBank(s, () => walk(s, VARROCK_EAST_BANK, 'Varrock east bank entry'));
        if (!(await ensureBankOpen(s as any, { targetBank: VARROCK_EAST_BANK, boundsRadius: 4 })).ok) {
            throw Error('Varrock east bank did not reopen');
        }
        await depositPack(s);
    }

    if (roadCoins > 0) {
        const cRow = s.sdk.getState()?.bank?.items.find(i => i.id === COINS);
        if (cRow && cRow.count >= roadCoins && (await s.bot.withdrawItem(cRow, roadCoins)).success) {
            await waitUntil(s, () => held(s, COINS) > 0, { timeoutTicks: 4 });
        }
    }
    if (!haveSickle) {
        if (!needSickleMould) {
            const mRow = s.sdk.getState()?.bank?.items.find(i => i.id === SICKLE_MOULD);
            if (mRow && !(await s.bot.withdrawItem(mRow, 1)).success) throw Error('mould withdraw refused');
        }
    }
    const silver = silverTrip(id => bankCount(s, id), !haveSickle, conductor);
    if (silver.rows.length && !(await withdrawBatchFast(s as any, silver.rows, undefined, { requireObservation: true })).ok) {
        throw Error('silver withdrawal unobserved');
    }
    const axeId = logsToChop > 0 ? AXES.find(id => bankCount(s, id) > 0) : undefined;
    if (axeId !== undefined) {
        const axeRow = s.sdk.getState()?.bank?.items.find(i => i.id === axeId)!;
        if (!(await s.bot.withdrawItem(axeRow, 1)).success || !await waitUntil(s, () => held(s, axeId) > 0, { timeoutTicks: 4 })) {
            throw Error('Draynor axe withdrawal unobserved');
        }
    }
    const needFaladorTele = (!haveSickle || silver.smelts > 0) && (needMace || needNails || smithWarhammer || (axeId !== undefined && logsToChop > 0));
    const silverFalador = silverByFalador(needSickleMould, needFaladorTele);
    const fallyTeleRows = needFaladorTele ? morytaniaTeleRunes(id => bankCount(s, id), s.sdk.getSkill('Magic')?.baseLevel ?? 1, ['falador'], mode === 'fenk' ? LAST_ROW_KEEP_LAWS : undefined) : [];
    if (fallyTeleRows.length) {
        await withdrawBatchFast(s as any, fallyTeleRows, undefined, { requireObservation: true }).catch(() => undefined);
    }
    // Equipping the pickaxe can close the bank. Collect the woodcutting kit and teleport runes first.
    if (silver.mine || needNails || smithWarhammer) await ensurePickaxeEquippedOrHeld(s);
    await s.bot.closeBank();

    // 2. Silver sickle: the rocks beside Varrock and the Falador furnace, or the mine on the road south -> Dommik -> the
    //    Al Kharid furnace -> Falador Tele when the mould is not owned.
    if (!haveSickle || silver.smelts) {
        await prepareSilver(s, { needMould: needSickleMould, sickle: !haveSickle, smelts: silver.smelts, falador: silverFalador });
    }

    const jumpedFalador = silverFalador || (needFaladorTele && await castMorytaniaTeleport(s, 'falador'));
    if (jumpedFalador) {
        // 3a. From Falador Square: Flynn's Steel mace (15 tiles) -> Falador West normal trees (17 tiles from bank).
        if (needMace && held(s, COINS) >= STEEL_MACE_COINS) {
            await walk(s, FLYNN_SHOP, 'Flynn mace shop');
            if (await openNearestShop(s, /^flynn$/i, 12)) {
                await buyExact(s, /^steel mace$/i, STEEL_MACE, 1);
                await s.bot.closeShop();
            }
        }
        if (axeId !== undefined && logsToChop > 0 && held(s, NORMAL_LOG) < logsToChop) {
            await walk(s, FALADOR_WEST_TREES, 'Falador west normal tree');
            await chopNormalLogsNearby(s, logsToChop);
        }
    } else {
        // 3b. Foot fallback: Draynor normal trees -> Flynn's Steel mace in Falador.
        if (axeId !== undefined && logsToChop > 0 && held(s, NORMAL_LOG) < logsToChop) {
            await walk(s, !haveSickle ? TREE_STAND : DRAYNOR_BANK, 'Draynor normal tree');
            await chopNormalLogsNearby(s, logsToChop);
        }
        if (needMace && held(s, COINS) >= STEEL_MACE_COINS) {
            await walk(s, FLYNN_SHOP, 'Flynn mace shop');
            if (await openNearestShop(s, /^flynn$/i, 12)) {
                await buyExact(s, /^steel mace$/i, STEEL_MACE, 1);
                await s.bot.closeShop();
            }
        }
    }

    // 5. Steel nails + Steel warhammer in Falador -> Doric's anvil -> Jatix vials + Taverley fountain -> Tele -> Bank.
    let nails = 0;
    if (needNails || smithWarhammer) {
        nails = await smeltAndSmithAllNails(s, TARGET_NAILS, smithWarhammer, needVials, needFallbackSharks ? CATHERBY_BANK : VARROCK_EAST_BANK, needFallbackSharks);
    } else if (!needFallbackSharks) {
        await walk(s, VARROCK_EAST_BANK, 'Varrock east bank deposit sickle');
        if ((await ensureBankOpen(s as any, { targetBank: VARROCK_EAST_BANK, boundsRadius: 4 })).ok) {
            await depositPack(s);
            nails = bankCount(s, STEEL_NAILS);
            await s.bot.closeBank();
        }
    }

    if (needFallbackSharks) tarrominReady = await ensureFallbackMeals(s, tarrominReady, plan.fallbackMealTarget);
    console.log(`MORYTANIA_PREP_MEALS ${JSON.stringify({ fished: needFallbackSharks, target: plan.fallbackMealTarget ?? null })}`);
    await ensureTarromin(s, tarrominReady);
    return { craftedSickle: !haveSickle, nails, ...(short.length ? { short } : {}), ticks: s.tick() - start };
}

/** Prep goods whose shop stands beside the end of a quest of an earlier row: Skulgrimen beside the Rellekka dock (Throne of
 *  Miscellania), Dommik beside the end of Prince Ali Rescue. The prep makes or buys what is still missing. */
export const PASSING_BUYS = {
    warhammer: { npc: /^skulgrimen$/i, at: { x: 2663, z: 3694, level: 0 }, item: /^steel warhammer$/i, id: STEEL_WARHAMMER, coins: STEEL_WARHAMMER_COINS },
    mould: { npc: /^dommik$/i, at: { x: 3322, z: 3194, level: 0 }, item: /^sickle mould$/i, id: SICKLE_MOULD, coins: 20 },
} as const;
export type PassingBuy = keyof typeof PASSING_BUYS;
/** The farthest start of a passing visit. From farther away the prep's own way is as short. */
const PASSING_TILES = 80;

/** Why a passing visit does not pay now, or null. */
export function passingBuySkip(what: PassingBuy, at: { x: number; z: number; level: number } | null, coins: number, owned: number): string | null {
    const buy = PASSING_BUYS[what];
    if (owned > 0) return 'owned';
    if (!at || at.level !== buy.at.level || Math.max(Math.abs(at.x - buy.at.x), Math.abs(at.z - buy.at.z)) > PASSING_TILES) return 'far';
    return coins < buy.coins ? 'coins' : null;
}

/** One visit with the coins of the pack. A visit that buys nothing is no failure: the prep still makes the item. */
export async function buyInPassing(s: Session, what: PassingBuy) {
    const start = s.tick(), buy = PASSING_BUYS[what], p = s.sdk.getState()?.player;
    const skip = passingBuySkip(what, p ? { x: p.worldX, z: p.worldZ, level: p.level } : null, held(s, COINS), held(s, buy.id));
    if (skip) return { what, bought: 0, skip, ticks: 0 };
    await walk(s, buy.at, `${what} shop`);
    if (await openNearestShop(s, buy.npc, 12)) {
        await buyExact(s, buy.item, buy.id, 1);
        await s.bot.closeShop();
    }
    // The dock is far from each bank: the exit runes of Throne of Miscellania (quest-misc.ts) take the account away.
    if (what === 'warhammer') await castMorytaniaTeleport(s, 'camelot');
    return { what, bought: held(s, buy.id), ticks: s.tick() - start };
}

/** The sharks that the Slayer row takes when the quests before it ate every meal: one Slayer pack (slayer-training.ts). */
export const SLAYER_MEALS = 6;

/** The owned meals after the bank window shut: the open-bank rows are then gone, so the last seen bank counts. */
export const mealsOwned = (s: Pick<Session, 'bankView'> & { sdk: Pick<Session['sdk'], 'getInventory'> }): number =>
    countById(s.bankView?.() ?? [], PLAIN_FOOD) + countById(s.sdk.getInventory(), PLAIN_FOOD);

/** Fishes and cooks the meals of the Slayer row at Catherby (plan-stages.ts SLAYER_MEALS_STEP). */
export async function stockSlayerMeals(s: Session, count = SLAYER_MEALS) {
    const start = s.tick();
    await ensureFallbackMeals(s, true, count);
    const meals = mealsOwned(s);
    if (meals === 0) throw Error('no meal after the Catherby trip');
    return { meals, ticks: s.tick() - start };
}

export async function morytaniaExit(s: Session) {
    const start = s.tick();
    const tele = await castMorytaniaTeleport(s, 'varrock');
    if (!tele) {
        const left = await leaveMorytania(s);
        if (!left.ok) throw Error(left.detail ?? 'leaveMorytania failed');
    }
    await walk(s, VARROCK_EAST_BANK, 'Varrock east bank');
    if (!(await ensureBankOpen(s as any, { targetBank: VARROCK_EAST_BANK, boundsRadius: 4 })).ok) {
        throw Error('Varrock east bank did not open');
    }
    await depositPack(s);
    await s.bot.closeBank();
    return { exited: true, tele, ticks: s.tick() - start };
}

if (import.meta.main) {
    const [name, mode, count] = process.argv.slice(2);
    if (!name || (count !== undefined && !(mode === 'meals' && /^[1-9]\d?$/.test(count)))) {
        console.error('RESULT fail morytania-prep usage: morytania-prep <account> [exit|fenk|fenk-bar|silver-bar|mortton|warhammer|mould|meals [count]]');
        process.exit(1);
    }
    const s = await openBot(name);
    try {
        const receipt = mode === 'exit' ? await morytaniaExit(s)
            : mode === 'warhammer' || mode === 'mould' ? await buyInPassing(s, mode)
            : mode === 'meals' ? await stockSlayerMeals(s, count === undefined ? undefined : Number(count))
            : await morytaniaPrep(s, mode === 'fenk' || mode === 'fenk-bar' || mode === 'silver-bar' || mode === 'mortton' ? mode : undefined);
        const label = mode === 'exit' ? 'morytania-exit' : 'morytania-prep';
        const ok = await settle([s], true, `${label} ${JSON.stringify(receipt)}`);
        console.log(`RESULT ${ok ? 'ok' : 'fail'} ${label} ${JSON.stringify(receipt)}`);
        if (!ok) process.exitCode = 1;
    } catch (err) {
        await settle([s], false, String(err));
        console.error(`RESULT fail ${mode === 'exit' ? 'morytania-exit' : 'morytania-prep'} ${String(err)}`);
        process.exitCode = 1;
    }
}

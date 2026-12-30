// Strict Hero's Quest preparation (Black Arm account): ensures all required quest items, coins,
// Black armour, Harralander potion (unf), fishing rod/bait, tinderbox, logs, bronze pickaxe, and food
// are stocked and staged at Achietties (2904,3510) with zero Entrana-restricted gear worn.
// Usage: bun scripts/route/hero-prep.ts <account>
import type { Session } from '../../packages/core/src/inprocess';
import { mealsToTake, plainMealIds } from '../../packages/core/src/meals';
import { componentId } from '../../packages/core/src/logout';
import { waitOfflineText } from '../../packages/core/src/wait-offline';
import { shopUnitPrice } from '../../packages/workers/src/market/shop-price';
import { FALADOR_WATERPUMP, brewHarralander, huntHarralander } from '../../packages/workers/src/quest/hero-herb';
import { castable } from '../../packages/workers/src/quest/teleport-runes';
import {
    bankCounts,
    buyFromNpcShop,
    closeBankChecked,
    fromBank,
    depositAllExcept,
    prepMeleeTier,
    openBankChecked,
    unequipAll,
    withdrawIdsChecked,
    type QuestPrepHandle,
} from '../../packages/workers/src/quest/prep-utils';
import { openQuest } from '../generated/quest-lib';
import { readQuestJournalStage } from '../../packages/core/src/quest-journal';
import { questFlags } from '../../packages/core/src/quest-status';
import { envReserveCounts } from '../../packages/core/src/walk-leg';
import { HERO_ARMOUR, HERO_BLACKARM, HERO_COIN_RESERVE, HERO_DEFER_GERRANT_MIN_COINS, HERO_JOURNAL_TITLE, HERO_POST_ARMOUR_COINS, HERO_PRICE_MARGIN, HERO_QUEST_GOODS, HERO_VIALS, heroBlackArmStage, heroHerbDeferred, heroIceWeaponId, heroNeedsArmour, heroResumeKitHeld, heroTeleportBill } from '../../packages/workers/src/quest/hero-resume';

export const HERO_PREP_ITEMS = {
    coins: 995,
    harralanderUnf: 97,
    harralander: 255,
    grimyHarralander: 205,
    vialWater: 227,
    vialEmpty: 229,
    rod: 307,
    bait: 313,
    pickaxe: 1265,
    tinderbox: 590,
    logs: 1511,
    blackHelm: 1165,
    blackBody: 1125,
    blackLegs: 1077,
    dustyKey: 1590,
    lawRune: 563,
    airRune: 556,
    waterRune: 555,
    fireRune: 554,
} as const;

const VARROCK_WEST_BANK = { x: 3185, z: 3436, level: 0 } as const;
const VARROCK_TELE_LAND = { x: 3212, z: 3424 } as const;
const FALADOR_TELE_LAND = { x: 2965, z: 3378 } as const;
const VARROCK_GEN_STORE = { x: 3217, z: 3415, level: 0 } as const;
const AUBURY_RUNE_SHOP = { x: 3253, z: 3401, level: 0 } as const;
const PORT_SARIM_GERRANT = { x: 3013, z: 3225, level: 0 } as const;
const FALADOR_WEST_BANK = { x: 2946, z: 3368, level: 0 } as const;
const ACHIETTIES_SPOT = { x: 2904, z: 3510, level: 0 } as const;
const AXES = [1359, 1357, 1355, 1353, 1351] as const;

export function buildHeroPrepPackRequests(
    bank: Record<number, number>,
    opts?: { attackLevel?: number; herbVial?: number; stage?: number },
): Array<{ id: number; amount: number }> {
    // The laws of a later row stay in the bank (WALK_RESERVE_COUNTS).
    const laws = (bank[HERO_PREP_ITEMS.lawRune] ?? 0) - (envReserveCounts()?.lawrune ?? 0);
    const packRequests: Array<{ id: number; amount: number }> = [
        { id: HERO_PREP_ITEMS.coins, amount: Math.min(bank[HERO_PREP_ITEMS.coins] ?? 0, 500) },
        { id: opts?.herbVial ?? HERO_PREP_ITEMS.harralanderUnf, amount: 1 },
        ...((bank[HERO_PREP_ITEMS.rod] ?? 0) > 0 ? [{ id: HERO_PREP_ITEMS.rod, amount: 1 }] : []),
        ...((bank[HERO_PREP_ITEMS.bait] ?? 0) > 0 ? [{ id: HERO_PREP_ITEMS.bait, amount: Math.min(bank[HERO_PREP_ITEMS.bait] ?? 0, 50) }] : []),
        { id: HERO_PREP_ITEMS.pickaxe, amount: 1 },
        { id: HERO_PREP_ITEMS.logs, amount: 1 },
        { id: HERO_PREP_ITEMS.tinderbox, amount: 1 },
        ...(heroNeedsArmour(opts?.stage ?? HERO_BLACKARM.notStarted) ? HERO_ARMOUR.map(a => ({ id: a.id, amount: 1 })) : []),
        ...HERO_QUEST_GOODS.flatMap(g => (bank[g.id] ?? 0) > 0 ? [{ id: g.id, amount: Math.min(bank[g.id]!, g.amount) }] : []),
    ];
    const iceWeapon = opts?.attackLevel !== undefined ? heroIceWeaponId(id => bank[id] ?? 0, opts.attackLevel) : undefined;
    if (iceWeapon !== undefined) {
        packRequests.push({ id: iceWeapon, amount: 1 });
    }
    if ((bank[HERO_PREP_ITEMS.dustyKey] ?? 0) > 0) {
        packRequests.push({ id: HERO_PREP_ITEMS.dustyKey, amount: 1 });
    }
    if (laws > 0) packRequests.push({ id: HERO_PREP_ITEMS.lawRune, amount: Math.min(laws, 10) });
    if ((bank[HERO_PREP_ITEMS.airRune] ?? 0) > 0) {
        packRequests.push({ id: HERO_PREP_ITEMS.airRune, amount: Math.min(bank[HERO_PREP_ITEMS.airRune] ?? 0, 60) });
    }
    if ((bank[HERO_PREP_ITEMS.waterRune] ?? 0) > 0) {
        packRequests.push({ id: HERO_PREP_ITEMS.waterRune, amount: Math.min(bank[HERO_PREP_ITEMS.waterRune] ?? 0, 20) });
    }
    if ((bank[HERO_PREP_ITEMS.fireRune] ?? 0) > 0) {
        packRequests.push({ id: HERO_PREP_ITEMS.fireRune, amount: Math.min(bank[HERO_PREP_ITEMS.fireRune] ?? 0, 20) });
    }
    // Keep >=5 free slots so Trobert papers + Grip misc key/keys + 2 candlesticks fit without juggling.
    packRequests.push(...mealsToTake(bank, Infinity, iceWeapon !== undefined ? 7 : 8));
    return packRequests;
}

/** The vial that quest-hero.ts fills and brews on its eel trip, when the potion waits for it (heroHerbDeferred). */
export function heroHerbVial(owned: Readonly<Record<number, number>>): number | undefined {
    if (!heroHerbDeferred(id => owned[id] ?? 0)) return undefined;
    return HERO_VIALS.find(id => (owned[id] ?? 0) > 0);
}

/**
 * The whole quest kit out of the start bank, with every coin for the armour shops: the prep then goes from Valaine to
 * Achietties with no second bank visit. Undefined when the bank lacks a part that no armour shop sells.
 */
export function heroDirectKit(bank: Record<number, number>, attackLevel: number, stage = 0): Array<{ id: number; amount: number }> | undefined {
    const has = (id: number) => (bank[id] ?? 0) > 0;
    const herbVial = heroHerbVial(bank);
    if (!has(HERO_PREP_ITEMS.harralanderUnf) && herbVial === undefined) return undefined;
    if (![HERO_PREP_ITEMS.pickaxe, HERO_PREP_ITEMS.logs, HERO_PREP_ITEMS.tinderbox].every(has)) return undefined;
    return buildHeroPrepPackRequests(bank, { attackLevel, herbVial, stage })
        .map(r => r.id === HERO_PREP_ITEMS.coins ? { id: r.id, amount: Math.min(bank[r.id] ?? 0, 10_000) } : r)
        .filter(r => has(r.id));
}
// Shop base costs (knowledge/items.json `cost`); the observed sell prices ran about 6.5% above base (seed 9 spent 5,557
// coins on body + helm + 80 runes, base 5,216), so the budget carries a 12% margin.
const ARMOUR_BASE_COST: Readonly<Record<number, number>> = Object.fromEntries(HERO_ARMOUR.map(a => [a.id, a.cost]));
const TINDERBOX_COST = 1;
const TELE_RUNE_COST = 4 * (50 + 15 + 15);
const ARMOUR_PRICE_MARGIN = HERO_PRICE_MARGIN;
// Coins that must stay after the armour: Gerrant's rod and bait, a Jatix vial, and quest-hero's two 30-coin ships
// (Captain Barnaby to Brimhaven, the Brimhaven customs officer back to Ardougne). Seed 7 (hosted run 48219508467)
// left 62 coins after the armour, ran short at Gerrant ("You don't have enough coins.") and failed at Barnaby.
export { HERO_COIN_RESERVE };
// Armour Horvik stocks, so he buys it back (SHOP_SEEN horviks-armour-shop). A conservative coin yield per piece sizes
// the withdrawal; the sale loop stops on live coins.
export const HORVIK_SELLABLE = [1115, 1101, 1067, 1119, 1105, 1117, 1103] as const;
const SELL_YIELD_ESTIMATE = 150;
// Pack slots kept free for the buys (coins, body, tinderbox, 3 rune stacks, helm, legs) plus one spare.
const ARMOUR_BUY_SLOTS = 9;

export interface HeroArmourCoinPlan {
    estimatedCost: number;
    shortfall: number;
    buyTeleRunes: boolean;
    sell: Array<{ id: number; amount: number }>;
}

// Valaine sells at shop_sell_multiplier=1300 (champions_guild.npc:27): black full helm 1,372 + black platelegs 2,496.
const armourPrice = (id: number) => HERO_ARMOUR.find(a => a.id === id)!.price;
// Aubury's rune shelves (varrock.inv runeshop: 2,000 of each element; aubury sell 1000, delta 10; runes.obj cost 4).
const AUBURY_RUNE_COST = 4, AUBURY_RUNE_BASE = 2000, AUBURY_SELL = 1000, AUBURY_DELTA = 10;
export const auburyRunePrice = (shelf: number): number => shopUnitPrice(AUBURY_RUNE_COST, AUBURY_SELL, AUBURY_DELTA, shelf, AUBURY_RUNE_BASE);

/** The coins that Aubury must leave: Valaine's pieces at her full-shelf price, then Gerrant and the ships. */
export function heroAuburyKeep(lawRunes: number, need: { helm: boolean; legs: boolean }): number {
    return (need.helm ? armourPrice(HERO_PREP_ITEMS.blackHelm) : 0) + (need.legs ? armourPrice(HERO_PREP_ITEMS.blackLegs) : 0) + HERO_POST_ARMOUR_COINS + (lawRunes < 3 ? 30 : 0);
}

const AUBURY_RUNES = [
    { id: HERO_PREP_ITEMS.airRune, pattern: /^air rune$/i, float: 45 },
    { id: HERO_PREP_ITEMS.fireRune, pattern: /^fire rune$/i, float: 10 },
    { id: HERO_PREP_ITEMS.waterRune, pattern: /^water rune$/i, float: 10 },
] as const;

/**
 * The runes to buy at Aubury for the quest's teleports (heroTeleportBill), then a float for the rows after it. `have` is
 * the bank and the pack together, `pack` the pack alone. None when the bill is held: the shop is a detour. The air
 * runes come first: other players empty the water shelf, and at 8 waters a unit costs 24 coins against 4 (live
 * NotHaggis spent its coins on those 8, had 12 airs and walked three teleports).
 */
export function heroAuburyRuneBuy(
    have: Readonly<Record<number, number>>,
    pack: Readonly<Record<number, number>>,
    bill: Readonly<Record<number, number>> = heroTeleportBill(),
): Array<{ id: number; pattern: RegExp; wantTotal: number }> {
    if ((have[HERO_PREP_ITEMS.lawRune] ?? 0) < 1) return [];
    const short = (want: (r: typeof AUBURY_RUNES[number]) => number) => AUBURY_RUNES
        .map(r => ({ id: r.id, pattern: r.pattern, wantTotal: (pack[r.id] ?? 0) + Math.max(0, want(r) - (have[r.id] ?? 0)) }))
        .filter(r => r.wantTotal > (pack[r.id] ?? 0));
    const billed = short(r => bill[r.id] ?? 0);
    return billed.length ? [...billed, ...short(r => r.float)] : [];
}

/** Teleport runes to carry out of the start bank for Varrock Tele (into Horvik) and Falador Tele (out of Valaine). */
export function heroStartTeleRunes(
    bank: Readonly<Record<number, number>>,
    magicLvl: number,
    nearVarrock: boolean,
    willBuyWater: boolean,
    sellSlots: number,
): { varrock: boolean; falador: boolean; withdraw: Array<{ id: number; amount: number }> } {
    if (sellSlots > 28 - ARMOUR_BUY_SLOTS - 4) return { varrock: false, falador: false, withdraw: [] };
    const laws = bank[HERO_PREP_ITEMS.lawRune] ?? 0;
    const airs = bank[HERO_PREP_ITEMS.airRune] ?? 0;
    const fires = bank[HERO_PREP_ITEMS.fireRune] ?? 0;
    const waters = bank[HERO_PREP_ITEMS.waterRune] ?? 0;
    const varrock = !nearVarrock && magicLvl >= 25 && laws >= 1 && airs >= 3 && fires >= 1;
    const falador = magicLvl >= 37
        && laws >= (varrock ? 2 : 1)
        && airs >= (varrock ? 6 : 3)
        && (waters >= 1 || willBuyWater);
    const withdraw: Array<{ id: number; amount: number }> = [];
    const needLaw = (varrock ? 1 : 0) + (falador ? 1 : 0);
    const needAir = (varrock ? 3 : 0) + (falador ? 3 : 0);
    if (needLaw > 0) withdraw.push({ id: HERO_PREP_ITEMS.lawRune, amount: needLaw });
    if (needAir > 0) withdraw.push({ id: HERO_PREP_ITEMS.airRune, amount: needAir });
    if (varrock) withdraw.push({ id: HERO_PREP_ITEMS.fireRune, amount: 1 });
    if (falador && waters >= 1) withdraw.push({ id: HERO_PREP_ITEMS.waterRune, amount: 1 });
    return { varrock, falador, withdraw };
}

/** Minimum coins required to skip hero-prep's Falador <-> Port Sarim Gerrant round trip and buy rod+bait during quest-hero's Gerrant visit. */
export function heroDeferGerrantMinCoins(lawRunes: number): number {
    return HERO_DEFER_GERRANT_MIN_COINS + (lawRunes < 3 ? 30 : 0);
}

/** True when hero-prep can skip the Port Sarim Gerrant detour because quest-hero already visits Gerrant and banked coins cover rod+bait+fares. */
export function canDeferGerrantSupplies(
    bank: Readonly<Record<number, number>>,
    needs: { rod: boolean; bait: boolean; pick: boolean; tinder: boolean; logs: boolean },
): boolean {
    if ((!needs.rod && !needs.bait) || needs.pick || needs.tinder || needs.logs) return false;
    return (bank[HERO_PREP_ITEMS.coins] ?? 0) >= heroDeferGerrantMinCoins(bank[HERO_PREP_ITEMS.lawRune] ?? 0);
}

/** Withdraw plan for Taverley Chaos Druids: melee weapon + 5 plain food (skips redundant initial bank trip) + Falador Teleport + vial for inline unf brew. */
export function buildDruidPrepWithdraw(
    bank: Readonly<Record<number, number>>,
    wep: number | undefined,
    magicLvl: number,
): { requests: Array<{ id: number; amount: number }>; canFallyTele: boolean } {
    const requests: Array<{ id: number; amount: number }> = [];
    if (wep && (bank[wep] ?? 0) > 0) requests.push({ id: wep, amount: 1 });
    let foodLeft = 5;
    for (const fid of plainMealIds()) {
        if (foodLeft <= 0) break;
        const avail = bank[fid] ?? 0;
        if (avail > 0) {
            const take = Math.min(avail, foodLeft);
            requests.push({ id: fid, amount: take });
            foodLeft -= take;
        }
    }
    const canFallyTele = magicLvl >= 37
        && (bank[HERO_PREP_ITEMS.lawRune] ?? 0) >= 1
        && (bank[HERO_PREP_ITEMS.airRune] ?? 0) >= 3
        && (bank[HERO_PREP_ITEMS.waterRune] ?? 0) >= 1;
    if (canFallyTele) {
        requests.push(
            { id: HERO_PREP_ITEMS.lawRune, amount: 1 },
            { id: HERO_PREP_ITEMS.airRune, amount: 3 },
            { id: HERO_PREP_ITEMS.waterRune, amount: 1 },
        );
    }
    const vialId = (bank[HERO_PREP_ITEMS.vialWater] ?? 0) > 0
        ? HERO_PREP_ITEMS.vialWater
        : (bank[HERO_PREP_ITEMS.vialEmpty] ?? 0) > 0
            ? HERO_PREP_ITEMS.vialEmpty
            : 0;
    if (vialId) requests.push({ id: vialId, amount: 1 });
    return { requests, canFallyTele };
}

async function castHeroTeleport(
    q: QuestPrepHandle,
    comp: 'magic:varrock_teleport' | 'magic:falador_teleport',
    dest: { x: number; z: number },
): Promise<boolean> {
    if (q.lvl() === 0 && q.cheb(dest.x, dest.z) <= 25) return true;
    const magicLvl = q.s.sdk.getSkill('Magic')?.level ?? 1;
    const worn = (q.st()?.equipment ?? []).map((e: any) => e?.id).filter((id: unknown): id is number => typeof id === 'number');
    if (!castable(comp, id => q.cnt(id), worn, magicLvl)) return false;
    await q.s.direct({ type: 'clickComponent', componentId: componentId(comp), reason: `hero-prep ${comp}` });
    return q.waitUntil(() => q.lvl() === 0 && q.cheb(dest.x, dest.z) <= 20, 10);
}

/** Budgets the Black armour, tinderbox and optional teleport runes against banked coins; plans Horvik sales for a shortfall. */
export function planHeroArmourCoins(
    bank: Record<number, number>,
    need: { body: boolean; helm: boolean; legs: boolean; tinder: boolean; teleRunes: boolean },
): HeroArmourCoinPlan {
    const coins = bank[HERO_PREP_ITEMS.coins] ?? 0;
    const armour = (need.body ? ARMOUR_BASE_COST[HERO_PREP_ITEMS.blackBody]! : 0)
        + (need.helm ? ARMOUR_BASE_COST[HERO_PREP_ITEMS.blackHelm]! : 0)
        + (need.legs ? ARMOUR_BASE_COST[HERO_PREP_ITEMS.blackLegs]! : 0)
        + (need.tinder ? TINDERBOX_COST : 0);
    const required = Math.ceil(armour * ARMOUR_PRICE_MARGIN) + HERO_COIN_RESERVE;
    const withRunes = Math.ceil((armour + (need.teleRunes ? TELE_RUNE_COST : 0)) * ARMOUR_PRICE_MARGIN) + HERO_COIN_RESERVE;
    // Teleport runes are optional: drop them before selling armour to pay for them.
    const buyTeleRunes = need.teleRunes && coins >= withRunes;
    const estimatedCost = buyTeleRunes ? withRunes : required;
    const shortfall = Math.max(0, estimatedCost - coins);
    const sell: Array<{ id: number; amount: number }> = [];
    let pieces = Math.ceil(shortfall / SELL_YIELD_ESTIMATE);
    let slots = 28 - ARMOUR_BUY_SLOTS;
    for (const id of HORVIK_SELLABLE) {
        if (pieces <= 0 || slots <= 0) break;
        const take = Math.min(pieces, slots, bank[id] ?? 0);
        if (take > 0) {
            sell.push({ id, amount: take });
            pieces -= take;
            slots -= take;
        }
    }
    return { estimatedCost, shortfall, buyTeleRunes, sell };
}

async function sellArmourToHorvik(q: QuestPrepHandle, targetCoins: number): Promise<void> {
    const sellable = () => q.inv().filter((i: any) => (HORVIK_SELLABLE as readonly number[]).includes(i.id));
    if (q.cnt(HERO_PREP_ITEMS.coins) >= targetCoins || !sellable().length) return;
    for (let attempt = 0; attempt < 4 && !q.st()?.shop?.isOpen; attempt++) {
        await q.guard('open horvik to sell');
        await q.s.bot.openShop(/^horvik$/i).catch(() => undefined);
        await q.waitUntil(() => Boolean(q.st()?.shop?.isOpen), 8);
    }
    if (!q.st()?.shop?.isOpen) await q.fail('failed opening Horvik to sell armour for coins');
    let sold = 0;
    for (let k = 0; k < 28 && q.cnt(HERO_PREP_ITEMS.coins) < targetCoins; k++) {
        const item = sellable()[0];
        if (!item) break;
        const before = q.cnt(HERO_PREP_ITEMS.coins);
        const exactName = new RegExp(`^${String(item.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
        const res = await q.s.bot.sellToShop(exactName, 1).catch(() => ({ success: false }));
        await q.waitUntil(() => q.cnt(HERO_PREP_ITEMS.coins) > before, 4);
        if (!res?.success && q.cnt(HERO_PREP_ITEMS.coins) <= before) break;
        sold++;
    }
    console.log(`HERO_PREP_SELL ${JSON.stringify({ sold, coins: q.cnt(HERO_PREP_ITEMS.coins), target: targetCoins })}`);
}

async function closeAnyDialog(q: QuestPrepHandle): Promise<void> {
    for (let i = 0; i < 6 && q.dialogOpen(); i++) {
        await q.s.direct({ type: 'closeModal', reason: 'hero-prep close dialog' });
        await q.waitTicks(1);
    }
}

async function buyValaineBlackArmour(q: QuestPrepHandle, needHelm: boolean, needLegs: boolean): Promise<void> {
    if (!needHelm && !needLegs) return;
    await q.travel('outside champions guild', { x: 3191, z: 3364, tol: 1 });
    for (let k = 0; k < 6 && (q.pos()?.worldZ ?? 999) > 3362; k++) {
        await q.guard('enter champions guild');
        await closeAnyDialog(q);
        const door = q.findLoc((l: any) => l.x === 3191 && l.z === 3363 && /door/i.test(l.name ?? ''));
        if (door) await q.opLoc(door, 1);
        await q.waitUntil(() => (q.pos()?.worldZ ?? 999) <= 3362 || q.dialogOpen(), 8);
        await closeAnyDialog(q);
    }
    if ((q.pos()?.worldZ ?? 999) > 3362) await q.fail('could not enter Champions Guild for Valaine');

    for (let k = 0; k < 5 && q.lvl() === 0; k++) {
        await q.guard('climb champions guild stairs');
        const stairs = q.findLoc((l: any) => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text)));
        if (stairs) await q.opLoc(stairs, q.opIndex(stairs, /climb-up/i));
        await q.waitUntil(() => q.lvl() === 1, 10);
    }
    if (q.lvl() !== 1) await q.fail('could not climb to Valaine upstairs');

    await q.walk('to valaine', [{ x: 3193, z: 3361, tol: 2 }]);
    await buyFromNpcShop(q, /^valaine$/i, [
        ...(needHelm ? [{ id: HERO_PREP_ITEMS.blackHelm, pattern: /^black full helm$/i, wantTotal: 1 }] : []),
        ...(needLegs ? [{ id: HERO_PREP_ITEMS.blackLegs, pattern: /^black platelegs$/i, wantTotal: 1 }] : []),
    ]);

    for (let k = 0; k < 5 && q.lvl() === 1; k++) {
        await q.guard('climb down champions guild stairs');
        const stairs = q.findLoc((l: any) => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text)));
        if (stairs) await q.opLoc(stairs, q.opIndex(stairs, /climb-down/i));
        await q.waitUntil(() => q.lvl() === 0, 10);
    }
    await q.walk('to champions exit door', [{ x: 3191, z: 3362, tol: 1 }]);
    for (let k = 0; k < 6 && (q.pos()?.worldZ ?? 0) < 3363; k++) {
        await q.guard('exit champions guild');
        await closeAnyDialog(q);
        const door = q.findLoc((l: any) => l.x === 3191 && l.z === 3363 && /door/i.test(l.name ?? ''));
        if (door) await q.opLoc(door, 1);
        await q.waitUntil(() => (q.pos()?.worldZ ?? 0) >= 3363 || q.dialogOpen(), 8);
        await closeAnyDialog(q);
    }
}

// Gerrant's prices with a shop margin over the obj cost (fishing.obj: fishing_rod 5, fishing_bait 3).
const GERRANT_ROD_COINS = 7, GERRANT_BAIT_COINS = 4, HERO_BAIT_MIN = 15, HERO_BAIT_WANT = 25;
// The Gerrant buy on a start near Port Sarim, sized to the pack coins: the rod when missing and bait up to
// HERO_BAIT_WANT. Undefined when the coins buy fewer than HERO_BAIT_MIN bait (the bank pass buys later then).
export function gerrantEarlyBuy(coins: number, hasRod: boolean, bait: number): { rod: boolean; baitTotal: number } | undefined {
    const left = coins - (hasRod ? 0 : GERRANT_ROD_COINS);
    if (left < 0) return undefined;
    const baitTotal = Math.min(HERO_BAIT_WANT, Math.max(bait, bait + Math.floor(left / GERRANT_BAIT_COINS)));
    return baitTotal >= HERO_BAIT_MIN ? { rod: !hasRod, baitTotal } : undefined;
}

/** `stage` is the %heroquest value of the journal: from HERO_BLACKARM.mansion the kit holds no black armour. */
export async function ensureHeroPrep(q: QuestPrepHandle, stage: number = HERO_BLACKARM.notStarted): Promise<void> {
    const armour = heroNeedsArmour(stage);
    const startPos = q.pos();
    const startsKaramja = !!startPos && startPos.level === 0 && startPos.worldX >= 2740 && startPos.worldX <= 2970 && startPos.worldZ >= 2870 && startPos.worldZ <= 3240;
    const nearPortSarim = !!startPos && startPos.level === 0 && q.cheb(PORT_SARIM_GERRANT.x, PORT_SARIM_GERRANT.z) <= 60;
    const early = (startsKaramja || nearPortSarim) && (!q.has(HERO_PREP_ITEMS.rod) || q.cnt(HERO_PREP_ITEMS.bait) < 15)
        ? gerrantEarlyBuy(q.cnt(HERO_PREP_ITEMS.coins), q.has(HERO_PREP_ITEMS.rod), q.cnt(HERO_PREP_ITEMS.bait))
        : undefined;
    if (early) {
        await q.travel('to port sarim gerrant', { x: PORT_SARIM_GERRANT.x, z: PORT_SARIM_GERRANT.z, tol: 2 });
        await buyFromNpcShop(q, /^gerrant$/i, [
            ...(early.rod ? [{ id: HERO_PREP_ITEMS.rod, pattern: /^fishing rod$/i, wantTotal: 1 }] : []),
            ...(early.baitTotal > q.cnt(HERO_PREP_ITEMS.bait) ? [{ id: HERO_PREP_ITEMS.bait, pattern: /^fishing bait$/i, wantTotal: early.baitTotal }] : []),
        ]);
    }

    let bank = await openBankChecked(q, 'hero prep start bank');
    await unequipAll(q);
    await depositAllExcept(q, new Set());
    bank = bankCounts(q.s);

    const magicLvl = q.s.sdk.getSkill('Magic')?.level ?? 1;
    const needBody = armour && (bank[HERO_PREP_ITEMS.blackBody] ?? 0) === 0;
    const needHelm = armour && (bank[HERO_PREP_ITEMS.blackHelm] ?? 0) === 0;
    const needLegs = armour && (bank[HERO_PREP_ITEMS.blackLegs] ?? 0) === 0;
    let needTinder = (bank[HERO_PREP_ITEMS.tinderbox] ?? 0) === 0;
    const attackLevel = q.s.sdk.getSkill('Attack')?.baseLevel ?? 1;
    const wantTeleRunes = heroAuburyRuneBuy(bank, {}).length > 0;
    const coinPlan = planHeroArmourCoins(bank, { body: needBody, helm: needHelm, legs: needLegs, tinder: needTinder, teleRunes: wantTeleRunes });
    // The row prices a started quest without the armour, so the coin farm gets the sum from here (coinRepairStep).
    if (stage > HERO_BLACKARM.notStarted && coinPlan.shortfall > 0) {
        await q.fail(`hero-prep armour missing ${HERO_PREP_ITEMS.coins}:${coinPlan.estimatedCost}`);
    }
    const estimatedAfterHorvik = (bank[HERO_PREP_ITEMS.coins] ?? 0) - (needBody ? (ARMOUR_BASE_COST[HERO_PREP_ITEMS.blackBody] ?? 0) : 0);
    const keepOf = (laws: number) => heroAuburyKeep(laws, { helm: needHelm, legs: needLegs });
    const mayBuyAubury = wantTeleRunes && estimatedAfterHorvik - keepOf(bank[HERO_PREP_ITEMS.lawRune] ?? 0) >= AUBURY_RUNE_COST;
    const directKit = coinPlan.sell.length ? undefined : heroDirectKit(bank, attackLevel, stage);
    let staged = false;
    if (needBody || needHelm || needLegs || needTinder || mayBuyAubury) {
        console.log(`HERO_PREP_COINS ${JSON.stringify({ coins: bank[HERO_PREP_ITEMS.coins] ?? 0, ...coinPlan, mayBuyAubury, direct: directKit !== undefined })}`);
        const nearVarrock = q.lvl() === 0 && q.cheb(VARROCK_TELE_LAND.x, VARROCK_TELE_LAND.z) <= 80;
        const sellSlots = coinPlan.sell.reduce((n, s) => n + s.amount, 0);
        const startTele = heroStartTeleRunes(bank, magicLvl, nearVarrock, mayBuyAubury, sellSlots);
        await withdrawIdsChecked(q, directKit ?? [
            { id: HERO_PREP_ITEMS.coins, amount: Math.min(bank[HERO_PREP_ITEMS.coins] ?? 0, 10_000) },
            ...coinPlan.sell,
            ...startTele.withdraw,
        ]);
        if (startTele.varrock) {
            await closeBankChecked(q);
            await castHeroTeleport(q, 'magic:varrock_teleport', VARROCK_TELE_LAND);
        }
        if (needBody || coinPlan.sell.length) {
            await fromBank(q, () => q.travel('to horvik', { x: 3229, z: 3438, tol: 2 }));
            await sellArmourToHorvik(q, coinPlan.estimatedCost);
            if (needBody) await buyFromNpcShop(q, /^horvik$/i, [{ id: HERO_PREP_ITEMS.blackBody, pattern: /^black platebody$/i, wantTotal: 1 }]);
        }
        if (needTinder) {
            await fromBank(q, () => q.travel('to varrock general store', { x: VARROCK_GEN_STORE.x, z: VARROCK_GEN_STORE.z, tol: 2 }));
            await buyFromNpcShop(q, /shop keeper|shop assistant/i, [{ id: HERO_PREP_ITEMS.tinderbox, pattern: /^tinderbox$/i, wantTotal: 1 }]);
            needTinder = false;
        }
        const postStartHave: Record<number, number> = {
            ...bank,
            [HERO_PREP_ITEMS.lawRune]: Math.max(0, (bank[HERO_PREP_ITEMS.lawRune] ?? 0) - (startTele.varrock ? 1 : 0)),
            [HERO_PREP_ITEMS.airRune]: Math.max(0, (bank[HERO_PREP_ITEMS.airRune] ?? 0) - (startTele.varrock ? 3 : 0)),
            [HERO_PREP_ITEMS.fireRune]: Math.max(0, (bank[HERO_PREP_ITEMS.fireRune] ?? 0) - (startTele.varrock ? 1 : 0)),
        };
        const packRunes: Record<number, number> = {
            [HERO_PREP_ITEMS.waterRune]: q.cnt(HERO_PREP_ITEMS.waterRune),
            [HERO_PREP_ITEMS.fireRune]: q.cnt(HERO_PREP_ITEMS.fireRune),
            [HERO_PREP_ITEMS.airRune]: q.cnt(HERO_PREP_ITEMS.airRune),
        };
        const auburyBuy = heroAuburyRuneBuy(postStartHave, packRunes);
        const keep = keepOf(postStartHave[HERO_PREP_ITEMS.lawRune] ?? 0);
        if (auburyBuy.length > 0 && q.cnt(HERO_PREP_ITEMS.coins) - keep >= AUBURY_RUNE_COST) {
            await fromBank(q, () => q.travel('to aubury runes', { x: AUBURY_RUNE_SHOP.x, z: AUBURY_RUNE_SHOP.z, tol: 2 }));
            await buyFromNpcShop(q, /^aubury$/i, auburyBuy, { coins: { keep, price: (_id, shelf) => auburyRunePrice(shelf) } });
        }
        await closeBankChecked(q);
        if (needHelm || needLegs) {
            await buyValaineBlackArmour(q, needHelm, needLegs);
        }
        if (!q.has(HERO_PREP_ITEMS.blackLegs) && needLegs) {
            await q.travel('to louie legs', { x: 3316, z: 3175, tol: 2 });
            await buyFromNpcShop(q, /^louie legs$/i, [{ id: HERO_PREP_ITEMS.blackLegs, pattern: /^black platelegs$/i, wantTotal: 1 }]);
        }
        const fallyTeleOk = await castHeroTeleport(q, 'magic:falador_teleport', FALADOR_TELE_LAND);
        staged = directKit !== undefined && heroKitStaged(q, armour);
        if (!staged) {
            bank = await openBankChecked(q, 'post black armour bank', fallyTeleOk ? FALADOR_WEST_BANK : VARROCK_WEST_BANK);
            await depositAllExcept(q, new Set());
            bank = bankCounts(q.s);
        }
    }
    if (!staged) await stageHeroKitFromBank(q, bank, magicLvl, attackLevel, stage);

    if (!heroKitStaged(q, armour)) await q.fail(`hero-prep kit short: ${JSON.stringify(q.inv().map(i => [i.id, i.count]))}`);
    if ((q.s.sdk.getEquipment?.() ?? []).length > 0) {
        await q.fail('hero-prep finished with equipped gear');
    }

    await q.walk('to achietties', [{ ...ACHIETTIES_SPOT, tol: 2 }]);
    q.milestone('hero-prep staged');
}

/** True when the pack holds the quest kit, with coins for Gerrant's rod and bait when those are not held. */
function heroKitStaged(q: QuestPrepHandle, armour: boolean): boolean {
    const herb = q.has(HERO_PREP_ITEMS.harralanderUnf) || HERO_VIALS.some(id => q.has(id));
    const fishing = (q.has(HERO_PREP_ITEMS.rod) && q.cnt(HERO_PREP_ITEMS.bait) >= 15)
        || q.cnt(HERO_PREP_ITEMS.coins) >= heroDeferGerrantMinCoins(q.cnt(HERO_PREP_ITEMS.lawRune));
    return herb && fishing && [
        HERO_PREP_ITEMS.pickaxe, HERO_PREP_ITEMS.logs, HERO_PREP_ITEMS.tinderbox,
        ...(armour ? HERO_ARMOUR.map(a => a.id) : []),
    ].every(id => q.has(id));
}

/** The kit by bank visits: the herb before the quest when no vial is owned, the missing supplies, then the pack. */
async function stageHeroKitFromBank(q: QuestPrepHandle, startBank: Record<number, number>, magicLvl: number, attackLevel: number, stage: number): Promise<void> {
    let bank = startBank;
    let needTinder: boolean;
    const herbVial = heroHerbVial(bank);

    const needDruidsForHerb =
        (bank[HERO_PREP_ITEMS.harralanderUnf] ?? 0) === 0 &&
        (bank[HERO_PREP_ITEMS.harralander] ?? 0) === 0 &&
        (bank[HERO_PREP_ITEMS.grimyHarralander] ?? 0) === 0;
    const needVialFill =
        (bank[HERO_PREP_ITEMS.harralanderUnf] ?? 0) === 0 &&
        (bank[HERO_PREP_ITEMS.vialWater] ?? 0) === 0;

    if ((bank[HERO_PREP_ITEMS.harralanderUnf] ?? 0) === 0 && herbVial === undefined) {
        if (needDruidsForHerb) {
            if (q.lvl() !== 0 || q.cheb(FALADOR_WEST_BANK.x, FALADOR_WEST_BANK.z) > 10) {
                if (magicLvl >= 37 && (bank[HERO_PREP_ITEMS.lawRune] ?? 0) >= 5 && (bank[HERO_PREP_ITEMS.airRune] ?? 0) >= 3 && (bank[HERO_PREP_ITEMS.waterRune] ?? 0) >= 1) {
                    await withdrawIdsChecked(q, [
                        { id: HERO_PREP_ITEMS.lawRune, amount: 1 },
                        { id: HERO_PREP_ITEMS.airRune, amount: 3 },
                        { id: HERO_PREP_ITEMS.waterRune, amount: 1 },
                    ]);
                    await closeBankChecked(q);
                    await castHeroTeleport(q, 'magic:falador_teleport', FALADOR_TELE_LAND);
                }
                bank = await openBankChecked(q, 'falador druid prep bank', FALADOR_WEST_BANK);
                await depositAllExcept(q, new Set());
                bank = bankCounts(q.s);
            }
            const melee = prepMeleeTier(q, bank);
            const wep = melee.find(id => (bank[id] ?? 0) > 0);
            for (let round = 0; round < 5; round++) {
                const druidPlan = buildDruidPrepWithdraw(bank, wep, magicLvl);
                if (druidPlan.requests.length > 0) {
                    await withdrawIdsChecked(q, druidPlan.requests);
                }
                await closeBankChecked(q);
                await huntHarralander(q, { finalBank: !druidPlan.canFallyTele });
                if (druidPlan.canFallyTele) {
                    await castHeroTeleport(q, 'magic:falador_teleport', FALADOR_TELE_LAND);
                }
                // The brew at the pump beside the landing opens the bank once instead of twice.
                await brewHarralander(q, FALADOR_WATERPUMP);
                bank = await openBankChecked(q, 'post druid harralander check', FALADOR_WEST_BANK);
                await unequipAll(q);
                await depositAllExcept(q, new Set());
                bank = bankCounts(q.s);
                if ((bank[HERO_PREP_ITEMS.harralanderUnf] ?? 0) > 0 || (bank[HERO_PREP_ITEMS.harralander] ?? 0) > 0 || (bank[HERO_PREP_ITEMS.grimyHarralander] ?? 0) > 0) break;
            }
        }

        if ((bank[HERO_PREP_ITEMS.harralanderUnf] ?? 0) === 0) {
        const takeHerbId = (bank[HERO_PREP_ITEMS.harralander] ?? 0) > 0
            ? HERO_PREP_ITEMS.harralander
            : (bank[HERO_PREP_ITEMS.grimyHarralander] ?? 0) > 0
                ? HERO_PREP_ITEMS.grimyHarralander
                : 0;
        if (!takeHerbId) await q.fail('no harralander or grimy harralander available');

        const takeVialId = (bank[HERO_PREP_ITEMS.vialWater] ?? 0) > 0
            ? HERO_PREP_ITEMS.vialWater
            : (bank[HERO_PREP_ITEMS.vialEmpty] ?? 0) > 0
                ? HERO_PREP_ITEMS.vialEmpty
                : 0;
        await withdrawIdsChecked(q, [
            { id: takeHerbId, amount: 1 },
            ...(takeVialId ? [{ id: takeVialId, amount: 1 }] : [{ id: HERO_PREP_ITEMS.coins, amount: Math.min(bank[HERO_PREP_ITEMS.coins] ?? 0, 120) }]),
        ]);

        if (!q.has(HERO_PREP_ITEMS.vialWater)) {
            if (!q.has(HERO_PREP_ITEMS.vialEmpty)) {
                await fromBank(q, () => q.travel('to jatix for vial', { x: 2899, z: 3427, tol: 2 }));
                await buyFromNpcShop(q, /^jatix$/i, [{ id: HERO_PREP_ITEMS.vialEmpty, pattern: /^vial$/i, wantTotal: 1 }]);
                if (!q.has(HERO_PREP_ITEMS.vialEmpty)) {
                    await q.travel('to aemad for vial of water', { x: 2613, z: 3294, tol: 2 });
                    await buyFromNpcShop(q, /^(aemad|kortan)$/i, [{ id: HERO_PREP_ITEMS.vialWater, pattern: /^vial of water$/i, wantTotal: 1 }]);
                }
                if (!q.has(HERO_PREP_ITEMS.vialEmpty) && !q.has(HERO_PREP_ITEMS.vialWater)) {
                    await q.travel('to jiminua for vial', { x: 2767, z: 3122, tol: 3 });
                    await buyFromNpcShop(q, /^jiminua$/i, [{ id: HERO_PREP_ITEMS.vialWater, pattern: /^vial of water$/i, wantTotal: 1 }]);
                    if (!q.has(HERO_PREP_ITEMS.vialWater)) {
                        await buyFromNpcShop(q, /^jiminua$/i, [{ id: HERO_PREP_ITEMS.vialEmpty, pattern: /^vial$/i, wantTotal: 1 }]);
                    }
                }
                if (!q.has(HERO_PREP_ITEMS.vialEmpty) && !q.has(HERO_PREP_ITEMS.vialWater)) {
                    await q.fail(`failed to buy vial from Jatix, Aemad, or Jiminua ${waitOfflineText(60)}`);
                }
            }
        }
        await closeBankChecked(q);
        if (!(await brewHarralander(q, FALADOR_WATERPUMP))) await q.fail('failed to brew harralander potion (unf)');

        bank = await openBankChecked(
            q,
            'post harralander unf bank',
            needVialFill || needDruidsForHerb || (q.lvl() === 0 && q.cheb(FALADOR_WEST_BANK.x, FALADOR_WEST_BANK.z) <= 30)
                ? FALADOR_WEST_BANK
                : undefined,
        );
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
        }
    }

    const needRod = (bank[HERO_PREP_ITEMS.rod] ?? 0) === 0;
    const needBait = (bank[HERO_PREP_ITEMS.bait] ?? 0) < 15;
    const needPick = (bank[HERO_PREP_ITEMS.pickaxe] ?? 0) === 0;
    needTinder = (bank[HERO_PREP_ITEMS.tinderbox] ?? 0) === 0;
    const needLogs = (bank[HERO_PREP_ITEMS.logs] ?? 0) === 0;
    const deferGerrant = canDeferGerrantSupplies(bank, { rod: needRod, bait: needBait, pick: needPick, tinder: needTinder, logs: needLogs });
    if (deferGerrant) {
        console.log(`HERO_PREP_DEFER_GERRANT ${JSON.stringify({ coins: bank[HERO_PREP_ITEMS.coins] ?? 0, needRod, needBait })}`);
    }
    if (!deferGerrant && (needRod || needBait || needPick || needTinder || needLogs)) {
        const axe = needLogs ? AXES.find(id => (bank[id] ?? 0) > 0) : undefined;
        const canTeleBackFromSupplies = (needRod || needBait || needPick)
            && magicLvl >= 37
            && (bank[HERO_PREP_ITEMS.lawRune] ?? 0) >= 1
            && (bank[HERO_PREP_ITEMS.airRune] ?? 0) >= 3
            && (bank[HERO_PREP_ITEMS.waterRune] ?? 0) >= 1;
        await withdrawIdsChecked(q, [
            { id: HERO_PREP_ITEMS.coins, amount: Math.min(bank[HERO_PREP_ITEMS.coins] ?? 0, 500) },
            ...(axe ? [{ id: axe, amount: 1 }] : []),
            ...(canTeleBackFromSupplies
                ? [
                    { id: HERO_PREP_ITEMS.lawRune, amount: 1 },
                    { id: HERO_PREP_ITEMS.airRune, amount: 3 },
                    { id: HERO_PREP_ITEMS.waterRune, amount: 1 },
                ]
                : []),
        ]);
        if (needPick) {
            await fromBank(q, () => q.travel('to bob pickaxe', { x: 3230, z: 3203, tol: 2 }));
            await buyFromNpcShop(q, /^bob$/i, [{ id: HERO_PREP_ITEMS.pickaxe, pattern: /^bronze pickaxe$/i, wantTotal: 1 }]);
        }
        if (needRod || needBait) {
            await fromBank(q, () => q.travel('to gerrant', { x: 3013, z: 3225, tol: 2 }));
            await buyFromNpcShop(q, /^gerrant$/i, [
                ...(needRod ? [{ id: HERO_PREP_ITEMS.rod, pattern: /^fishing rod$/i, wantTotal: 1 }] : []),
                ...(needBait ? [{ id: HERO_PREP_ITEMS.bait, pattern: /^fishing bait$/i, wantTotal: 25 }] : []),
            ]);
        }
        if (canTeleBackFromSupplies && q.cheb(FALADOR_WEST_BANK.x, FALADOR_WEST_BANK.z) > 60) {
            await closeBankChecked(q);
            await castHeroTeleport(q, 'magic:falador_teleport', FALADOR_TELE_LAND);
        }
        if (needTinder) {
            await fromBank(q, () => q.travel('to falador general store', { x: 2958, z: 3388, tol: 2 }));
            await buyFromNpcShop(q, /shop keeper|shop assistant/i, [{ id: HERO_PREP_ITEMS.tinderbox, pattern: /^tinderbox$/i, wantTotal: 1 }]);
        }
        if (needLogs) {
            await fromBank(q, () => q.travel('to falador trees', { x: 2963, z: 3399, tol: 3 }));
            for (let k = 0; k < 6 && !q.has(HERO_PREP_ITEMS.logs); k++) {
                await q.guard('chop logs');
                const tree = q.findLoc((l: any) => /^tree$/i.test(l.name ?? '') && l.reachable !== false);
                if (tree) await q.opLoc(tree, 1);
                await q.waitUntil(() => q.has(HERO_PREP_ITEMS.logs), 16);
            }
        }
        await closeBankChecked(q);
        bank = await openBankChecked(q, 'post supplies bank', FALADOR_WEST_BANK);
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
    }

    if (q.lvl() !== 0 || q.cheb(FALADOR_WEST_BANK.x, FALADOR_WEST_BANK.z) > 10) {
        bank = await openBankChecked(q, 'hero final staging bank', FALADOR_WEST_BANK);
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
    }

    await withdrawIdsChecked(q, buildHeroPrepPackRequests(bank, { attackLevel, herbVial, stage }));
    await closeBankChecked(q);
}

// The count of an item in the pack and worn.
function heldCount(q: { inv(): any[]; st(): any }, id: number): number {
    return [...q.inv(), ...(q.st()?.equipment ?? [])].reduce((n: number, it: any) => n + (it?.id === id ? (it.count ?? 1) : 0), 0);
}

export async function runHeroPrep(account?: string, existingSession?: Session): Promise<void> {
    const q = await openQuest({
        cap: 4500,
        eatAt: 50,
        ...(account ? { name: account } : {}),
        ...(existingSession ? { session: existingSession } : {}),
    });
    try {
        const handle: QuestPrepHandle = {
            ...q,
            near: (x, z, tol = 2) => q.near(x, z, tol),
            opLoc: (loc, op = 1) => q.opLoc(loc, op),
            waitTicks: (ticks = 1) => q.waitTicks(ticks),
            waitUntil: (pred, ticks = 10) => q.waitUntil(pred, ticks),
        };
        // A rerun of the row after quest-hero.ts stopped part way: the kit for the rest is held, and the bank pass would
        // deposit Grip's keys and the worn ice gloves (plan-39-heroes-quest stopped in Scarface Pete's mansion).
        const state = questFlags((q.s as { client?: unknown }).client)?.find(f => /^hero(?:'s|es) quest$/i.test(f.name))?.state;
        const resume = state === 'started' && heroResumeKitHeld(id => heldCount(q, id));
        if (resume) console.log(`HERO_PREP_RESUME ${JSON.stringify({ state, at: [q.pos()?.worldX, q.pos()?.worldZ, q.lvl()] })}`);
        else {
            // A journal that names no stage counts as a started quest that needs the whole kit.
            const stage = state === 'started'
                ? Math.max(HERO_BLACKARM.started, await readQuestJournalStage(q, 'hero', HERO_JOURNAL_TITLE, heroBlackArmStage).catch(() => HERO_BLACKARM.started))
                : HERO_BLACKARM.notStarted;
            if (stage) console.log(`HERO_PREP_STAGE ${JSON.stringify({ stage, armour: heroNeedsArmour(stage) })}`);
            await ensureHeroPrep(handle, stage);
        }
        if (existingSession) return;
        await q.end(true, resume ? 'hero-prep resume: quest started, kit held' : 'hero-prep');
    } catch (e) {
        if (existingSession) throw e;
        await q.fail(String(e));
    }
}

if (import.meta.main) {
    const [account] = process.argv.slice(2);
    if (!account) {
        console.error('RESULT fail usage: bun scripts/route/hero-prep.ts <account>');
        process.exit(2);
    }
    await runHeroPrep(account);
}

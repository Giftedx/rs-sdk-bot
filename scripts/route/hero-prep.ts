// Strict Hero's Quest preparation (Black Arm account): ensures all required quest items, coins,
// Black armour, Harralander potion (unf), fishing rod/bait, tinderbox, logs, bronze pickaxe, and food
// are stocked and staged at Achietties (2904,3510) with zero Entrana-restricted gear worn.
// Usage: bun scripts/route/hero-prep.ts <account>
import type { Session } from '../../packages/core/src/inprocess';
import { waitOfflineText } from '../../packages/core/src/wait-offline';
import { runGenericCombatSession } from '../../packages/workers/src/combat/melee-gather';
import {
    bankCounts,
    buyFromNpcShop,
    closeBankChecked,
    fromBank,
    depositAllExcept,
    equipFirstOwned,
    openBankChecked,
    unequipAll,
    withdrawIdsChecked,
    type QuestPrepHandle,
} from '../../packages/workers/src/quest/prep-utils';
import { openQuest } from '../generated/quest-lib';
import { questFlags } from '../../packages/core/src/quest-status';
import { heroResumeKitHeld } from '../../packages/workers/src/quest/hero-resume';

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
const VARROCK_GEN_STORE = { x: 3217, z: 3415, level: 0 } as const;
const AUBURY_RUNE_SHOP = { x: 3253, z: 3401, level: 0 } as const;
const PORT_SARIM_GERRANT = { x: 3013, z: 3225, level: 0 } as const;
const FALADOR_WEST_BANK = { x: 2946, z: 3368, level: 0 } as const;
const FALADOR_WATERPUMP = { x: 2949, z: 3381, level: 0 } as const;
const ACHIETTIES_SPOT = { x: 2904, z: 3510, level: 0 } as const;
const FOOD_TIERS = [385, 373, 379, 329, 361, 333, 1891, 1901] as const;
const MELEE_WEPS = [4587, 1305, 1434, 1377, 1333, 1303, 1289, 1329, 35, 2402] as const;
const AXES = [1359, 1357, 1355, 1353, 1351] as const;

export function buildHeroPrepPackRequests(bank: Record<number, number>): Array<{ id: number; amount: number }> {
    const packRequests: Array<{ id: number; amount: number }> = [
        { id: HERO_PREP_ITEMS.coins, amount: Math.min(bank[HERO_PREP_ITEMS.coins] ?? 0, 500) },
        { id: HERO_PREP_ITEMS.harralanderUnf, amount: 1 },
        { id: HERO_PREP_ITEMS.rod, amount: 1 },
        { id: HERO_PREP_ITEMS.bait, amount: Math.min(bank[HERO_PREP_ITEMS.bait] ?? 0, 50) },
        { id: HERO_PREP_ITEMS.pickaxe, amount: 1 },
        { id: HERO_PREP_ITEMS.logs, amount: 1 },
        { id: HERO_PREP_ITEMS.tinderbox, amount: 1 },
        { id: HERO_PREP_ITEMS.blackHelm, amount: 1 },
        { id: HERO_PREP_ITEMS.blackBody, amount: 1 },
        { id: HERO_PREP_ITEMS.blackLegs, amount: 1 },
    ];
    if ((bank[HERO_PREP_ITEMS.dustyKey] ?? 0) > 0) {
        packRequests.push({ id: HERO_PREP_ITEMS.dustyKey, amount: 1 });
    }
    if ((bank[HERO_PREP_ITEMS.lawRune] ?? 0) > 0) {
        packRequests.push({ id: HERO_PREP_ITEMS.lawRune, amount: Math.min(bank[HERO_PREP_ITEMS.lawRune] ?? 0, 10) });
    }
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
    let foodLeft = 8;
    for (const fid of FOOD_TIERS) {
        if (foodLeft <= 0) break;
        const avail = bank[fid] ?? 0;
        if (avail > 0) {
            const take = Math.min(avail, foodLeft);
            packRequests.push({ id: fid, amount: take });
            foodLeft -= take;
        }
    }
    return packRequests;
}
// Shop base costs (knowledge/items.json `cost`); the observed sell prices ran about 6.5% above base (seed 9 spent 5,557
// coins on body + helm + 80 runes, base 5,216), so the budget carries a 12% margin.
const ARMOUR_BASE_COST: Readonly<Record<number, number>> = {
    [HERO_PREP_ITEMS.blackBody]: 3840,
    [HERO_PREP_ITEMS.blackHelm]: 1056,
    [HERO_PREP_ITEMS.blackLegs]: 1920,
};
const TINDERBOX_COST = 1;
const TELE_RUNE_COST = 4 * (50 + 15 + 15);
const ARMOUR_PRICE_MARGIN = 1.12;
// Coins that must stay after the armour: Gerrant's rod and bait, a Jatix vial, and quest-hero's two 30-coin ships
// (Captain Barnaby to Brimhaven, the Brimhaven customs officer back to Ardougne). Seed 7 (hosted run 48219508467)
// left 62 coins after the armour, ran short at Gerrant ("You don't have enough coins.") and failed at Barnaby.
export const HERO_COIN_RESERVE = 300;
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

const DRUID_IGNORE_NON_HARRA_IDS = [
    199, 201, 209, 211, 213, 215, 217, 219, // ignore low/unneeded non-harralander herbs (keep 203 tarromin & 207 ranarr)
    231, 1617, 1619, 1621, 1623, 985, 987, // snape grass, uncuts, key halves
] as const;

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

async function fillVialAtFountain(q: QuestPrepHandle, fountainSpot: { x: number; z: number; level: number }): Promise<void> {
    await q.travel('to fountain for vial', { x: fountainSpot.x, z: fountainSpot.z, tol: 2 });
    for (let k = 0; k < 5 && !q.has(HERO_PREP_ITEMS.vialWater); k++) {
        await q.guard('fill vial');
        const water = (q.st()?.nearbyLocs ?? [])
            .filter((l: any) => l.id === 879 || l.id === 874 || /fountain|sink|pump|well/i.test(l.name ?? ''))
            .sort((a: any, b: any) => (a.distance ?? 999) - (b.distance ?? 999))[0];
        if (water) await q.useOnLoc(HERO_PREP_ITEMS.vialEmpty, water);
        await q.waitUntil(() => q.has(HERO_PREP_ITEMS.vialWater), 8);
    }
    if (!q.has(HERO_PREP_ITEMS.vialWater)) await q.fail('failed to fill vial of water');
    await q.waitTicks(2);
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

export async function ensureHeroPrep(q: QuestPrepHandle): Promise<void> {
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

    let bank = await openBankChecked(q, 'hero prep varrock bank', VARROCK_WEST_BANK);
    await unequipAll(q);
    await depositAllExcept(q, new Set());
    bank = bankCounts(q.s);

    const needBody = (bank[HERO_PREP_ITEMS.blackBody] ?? 0) === 0;
    const needHelm = (bank[HERO_PREP_ITEMS.blackHelm] ?? 0) === 0;
    const needLegs = (bank[HERO_PREP_ITEMS.blackLegs] ?? 0) === 0;
    let needTinder = (bank[HERO_PREP_ITEMS.tinderbox] ?? 0) === 0;
    const needAirRunes = (bank[HERO_PREP_ITEMS.airRune] ?? 0) < 40;
    const needWaterRunes = (bank[HERO_PREP_ITEMS.waterRune] ?? 0) < 15;
    const needFireRunes = (bank[HERO_PREP_ITEMS.fireRune] ?? 0) < 15;
    const wantTeleRunes = (bank[HERO_PREP_ITEMS.lawRune] ?? 0) > 0 && (needAirRunes || needWaterRunes || needFireRunes);
    const coinPlan = planHeroArmourCoins(bank, { body: needBody, helm: needHelm, legs: needLegs, tinder: needTinder, teleRunes: wantTeleRunes });
    const needTeleRunes = coinPlan.buyTeleRunes;
    if (needBody || needHelm || needLegs || needTinder || needTeleRunes) {
        console.log(`HERO_PREP_COINS ${JSON.stringify({ coins: bank[HERO_PREP_ITEMS.coins] ?? 0, ...coinPlan })}`);
        await withdrawIdsChecked(q, [
            { id: HERO_PREP_ITEMS.coins, amount: Math.min(bank[HERO_PREP_ITEMS.coins] ?? 0, 10_000) },
            ...coinPlan.sell,
        ]);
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
        if (needTeleRunes) {
            await fromBank(q, () => q.travel('to aubury runes', { x: AUBURY_RUNE_SHOP.x, z: AUBURY_RUNE_SHOP.z, tol: 2 }));
            await buyFromNpcShop(q, /^aubury$/i, [
                ...(needAirRunes ? [{ id: HERO_PREP_ITEMS.airRune, pattern: /^air rune$/i, wantTotal: 50 }] : []),
                ...(needWaterRunes ? [{ id: HERO_PREP_ITEMS.waterRune, pattern: /^water rune$/i, wantTotal: 15 }] : []),
                ...(needFireRunes ? [{ id: HERO_PREP_ITEMS.fireRune, pattern: /^fire rune$/i, wantTotal: 15 }] : []),
            ]);
        }
        await closeBankChecked(q);
        if (needHelm || needLegs) {
            await buyValaineBlackArmour(q, needHelm, needLegs);
        }
        if (!q.has(HERO_PREP_ITEMS.blackLegs) && needLegs) {
            await q.travel('to louie legs', { x: 3316, z: 3175, tol: 2 });
            await buyFromNpcShop(q, /^louie legs$/i, [{ id: HERO_PREP_ITEMS.blackLegs, pattern: /^black platelegs$/i, wantTotal: 1 }]);
        }
        bank = await openBankChecked(q, 'post black armour bank', VARROCK_WEST_BANK);
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
    }

    const needDruidsForHerb =
        (bank[HERO_PREP_ITEMS.harralanderUnf] ?? 0) === 0 &&
        (bank[HERO_PREP_ITEMS.harralander] ?? 0) === 0 &&
        (bank[HERO_PREP_ITEMS.grimyHarralander] ?? 0) === 0;
    const needVialFill =
        (bank[HERO_PREP_ITEMS.harralanderUnf] ?? 0) === 0 &&
        (bank[HERO_PREP_ITEMS.vialWater] ?? 0) === 0;

    if ((bank[HERO_PREP_ITEMS.harralanderUnf] ?? 0) === 0) {
        if (needDruidsForHerb) {
            const magicLvl = q.s.sdk.getSkill('Magic')?.level ?? 1;
            if (magicLvl >= 37 && (bank[HERO_PREP_ITEMS.lawRune] ?? 0) >= 5 && (bank[HERO_PREP_ITEMS.airRune] ?? 0) >= 3 && (bank[HERO_PREP_ITEMS.waterRune] ?? 0) >= 1) {
                await withdrawIdsChecked(q, [
                    { id: HERO_PREP_ITEMS.lawRune, amount: 1 },
                    { id: HERO_PREP_ITEMS.airRune, amount: 3 },
                    { id: HERO_PREP_ITEMS.waterRune, amount: 1 },
                ]);
                await closeBankChecked(q);
            }
            bank = await openBankChecked(q, 'falador druid prep bank', FALADOR_WEST_BANK);
            await depositAllExcept(q, new Set());
            bank = bankCounts(q.s);
            const wep = MELEE_WEPS.find(id => (bank[id] ?? 0) > 0);
            const hasVialWater = (bank[HERO_PREP_ITEMS.vialWater] ?? 0) > 0;
            const ignoreIds = hasVialWater
                ? [...DRUID_IGNORE_NON_HARRA_IDS, HERO_PREP_ITEMS.vialWater]
                : DRUID_IGNORE_NON_HARRA_IDS;
            for (let round = 0; round < 5; round++) {
                if (wep && (bank[wep] ?? 0) > 0) {
                    await withdrawIdsChecked(q, [{ id: wep, amount: 1 }]);
                    await closeBankChecked(q);
                    await equipFirstOwned(q, MELEE_WEPS);
                } else {
                    await closeBankChecked(q);
                }
                await runGenericCombatSession(q.s as any, {
                    target: 'taverley_druid',
                    cap: 1800,
                    maximum: 150,
                    includeGlobalLoot: false,
                    ignoreLootIds: ignoreIds,
                    stop: () => q.has(HERO_PREP_ITEMS.harralander) || q.has(HERO_PREP_ITEMS.grimyHarralander),
                    env: { BANK_PACK: '1' },
                });
                bank = await openBankChecked(q, 'post druid harralander check', FALADOR_WEST_BANK);
                await unequipAll(q);
                await depositAllExcept(q, new Set());
                bank = bankCounts(q.s);
                if ((bank[HERO_PREP_ITEMS.harralander] ?? 0) > 0 || (bank[HERO_PREP_ITEMS.grimyHarralander] ?? 0) > 0) break;
            }
        }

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
        await closeBankChecked(q);

        if (!q.has(HERO_PREP_ITEMS.harralander) && q.has(HERO_PREP_ITEMS.grimyHarralander)) {
            const herbSlot = q.slot(HERO_PREP_ITEMS.grimyHarralander);
            if (herbSlot !== undefined) {
                await q.s.direct({ type: 'useInventoryItem', slot: herbSlot, optionIndex: 1, reason: 'identify harralander' });
                await q.waitUntil(() => q.has(HERO_PREP_ITEMS.harralander), 6);
            }
        }
        if (!q.has(HERO_PREP_ITEMS.harralander)) await q.fail('could not clean harralander');

        if (!q.has(HERO_PREP_ITEMS.vialWater)) {
            if (!q.has(HERO_PREP_ITEMS.vialEmpty)) {
                await q.travel('to jatix for vial', { x: 2899, z: 3427, tol: 2 });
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
            if (!q.has(HERO_PREP_ITEMS.vialWater)) {
                await fillVialAtFountain(q, FALADOR_WATERPUMP);
            }
        }

        for (let k = 0; k < 3 && !q.has(HERO_PREP_ITEMS.harralanderUnf); k++) {
            await q.useOnItem(HERO_PREP_ITEMS.harralander, HERO_PREP_ITEMS.vialWater);
            await q.waitUntil(() => q.has(HERO_PREP_ITEMS.harralanderUnf), 6);
        }
        if (!q.has(HERO_PREP_ITEMS.harralanderUnf)) await q.fail('failed to brew harralander potion (unf)');

        bank = await openBankChecked(q, 'post harralander unf bank', needVialFill || needDruidsForHerb ? FALADOR_WEST_BANK : VARROCK_WEST_BANK);
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
    }

    const needRod = (bank[HERO_PREP_ITEMS.rod] ?? 0) === 0;
    const needBait = (bank[HERO_PREP_ITEMS.bait] ?? 0) < 15;
    const needPick = (bank[HERO_PREP_ITEMS.pickaxe] ?? 0) === 0;
    needTinder = (bank[HERO_PREP_ITEMS.tinderbox] ?? 0) === 0;
    const needLogs = (bank[HERO_PREP_ITEMS.logs] ?? 0) === 0;
    if (needRod || needBait || needPick || needTinder || needLogs) {
        const axe = needLogs ? AXES.find(id => (bank[id] ?? 0) > 0) : undefined;
        await withdrawIdsChecked(q, [
            { id: HERO_PREP_ITEMS.coins, amount: Math.min(bank[HERO_PREP_ITEMS.coins] ?? 0, 500) },
            ...(axe ? [{ id: axe, amount: 1 }] : []),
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

    const packRequests = buildHeroPrepPackRequests(bank);
    await withdrawIdsChecked(q, packRequests);
    await closeBankChecked(q);

    for (const reqId of [
        HERO_PREP_ITEMS.harralanderUnf,
        HERO_PREP_ITEMS.rod,
        HERO_PREP_ITEMS.bait,
        HERO_PREP_ITEMS.pickaxe,
        HERO_PREP_ITEMS.logs,
        HERO_PREP_ITEMS.tinderbox,
        HERO_PREP_ITEMS.blackHelm,
        HERO_PREP_ITEMS.blackBody,
        HERO_PREP_ITEMS.blackLegs,
    ]) {
        if (!q.has(reqId)) await q.fail(`hero-prep missing staged item ${reqId}`);
    }
    if ((q.s.sdk.getEquipment?.() ?? []).length > 0) {
        await q.fail('hero-prep finished with equipped gear');
    }

    await q.walk('to achietties', [{ ...ACHIETTIES_SPOT, tol: 2 }]);
    q.milestone('hero-prep staged');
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
        else await ensureHeroPrep(handle);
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

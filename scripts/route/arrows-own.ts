// Strict worker step for planner row arrows-own:
// Owns >= 1,578 iron arrows. It makes the arrows its owned tips, headless arrows, feathers and shafts give, and buys the
// rest from Lowe in Varrock (3 to 18 coins an arrow). Only the arrows that Lowe's shelf or the coins leave short are made
// from scratch: own iron bars -> arrowtips at the Varrock west anvil, Gerrant or Lumbridge chicken feathers, and
// normal-log shafts with the 3-tick knife reset, Make-X shafts, 5/t bursting and walk-weaving.
// Usage: bun scripts/route/arrows-own.ts <account> [targetArrows=1578] [needArrows=targetArrows] (or ARROWS_NEED=)
//        bun scripts/route/arrows-own.ts <account> camp   (buys at Lowe what the blue dragon camp needs, with the coins held; makes none)
//        CAMP_BONES=0: a camp that ends at Ranged 99 buys no arrows for the dragon bones of Prayer 99.
import { ensureBankOpen } from '../../packages/core/src/bank-trip';
import { accountOf, getWorld, openBot, settle } from '../../packages/core/src/bot';
import { depositPack } from '../../packages/core/src/deposit';
import type { Session } from '../../packages/core/src/inprocess';
import { ledgerPhaseOf, setLedgerPhase } from '../../packages/core/src/ledger';
import { componentId } from '../../packages/core/src/logout';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { knownBanks } from '../../packages/core/src/trip';
import { goTo, sessionWalker, walkPath } from '../../packages/core/src/walk';
import {
    burstUseItemOnItem,
    depositItemsBatchFast,
    ensureFreshBankOpen,
    hasDirectChannel,
    reserveUserEvents,
    withdrawItemsBatchFast,
} from '../../packages/workers/src/bank-artisan/burst';
import { canSendCountNow, clearCountFlag, sendCountNow } from '../../packages/workers/src/bank-artisan/crafting-production';
import { fletchLogMenuOption } from '../../packages/workers/src/bank-artisan/fletching';
import { HAMMER, runSmithBatch } from '../../packages/workers/src/bank-artisan/smithing';
import { runFeathers } from '../../packages/workers/src/gather/foraging';
import { nextWait, waitOfflineText } from '../../packages/core/src/wait-offline';
import { CAMP_START_ARROWS, COINS_AFTER_ARROWS, IRON_ARROW_TOP_PRICE, LOWE_SPOT, LOWE_WAITS, arrowsToBuy, campArrowGoal, coinsKeptFromLowe, loweArrowCost, loweWaitTicks, ownedArrowYield, type IronArrowStock } from '../../packages/workers/src/market/iron-arrow-supply';
import { bowsForCoins, sellBowNotes, spareBows } from '../../packages/workers/src/market/stock-staff';
import { parseLateQuests } from '../../packages/workers/src/market/lundail-shelf';
import { armourVisitArrows } from '../../packages/workers/src/combat/ranged-dragons';
import { runShopBuy } from '../../packages/workers/src/market/shop-buy';
import { KNIFE, NORMAL_LOGS, USER_EVENT_CAP, hasKnifeAndLogs, runWcKnifeCycle } from '../../packages/workers/src/gather/knife-reset';
import { ensureKnife } from './ensure-knife';
import { pendingQuestPrayerXp, prayerBonesTarget, BIG_BONES, DRAGON_BONES } from '../../packages/core/src/prayer-bones';
import { questFlags } from '../../packages/core/src/quest-status';
import { countById } from '../../packages/core/src/inventory-count';

export const IRON_ARROW = 884;
export const IRON_TIP = 40;
export const HEADLESS = 53;
export const FEATHER = 314;
export const SHAFT = 52;
export const IRON_BAR = 2351;
export const DEFAULT_ARROWS_TARGET = 1578;
// Rev 289 arrows.rs2 consumes up to 15 feathers and shafts per action.
// The iron arrow recipe uses the same size for headless arrows and tips.
export function arrowAssemblyClicks(pairs: number, cap = USER_EVENT_CAP) {
    return Math.min(cap, Math.ceil(pairs / 15));
}
export const VARROCK_WEST_BANK = { x: 3185, z: 3436, level: 0 } as const;
export const VARROCK_EAST_BANK = { x: 3253, z: 3420, level: 0 } as const;
export const VARROCK_SW_TREES = { x: 3143, z: 3400, level: 0 } as const;
export const LUMBRIDGE_CHICKENS = { x: 3229, z: 3298, level: 0 } as const;
const COINS = 995, WILLOW_LONGBOW = 847;
export const DRAYNOR_BANK = { x: 3092, z: 3243, level: 0 } as const;
export const DRAYNOR_JAIL_GUARD = { x: 3109, z: 3237, r: 12 } as const;
export const DRAYNOR_BOX = { x0: 3060, x1: 3110, z0: 3224, z1: 3288 } as const;
export const AXES_DESC = [1359, 1357, 1355, 1353, 1361, 1349, 1351] as const;
const STEEL_CLAWS = 3097;
const WOLFBANE = 2952;
const FAST_MELEE_DESC = [STEEL_CLAWS, WOLFBANE] as const;
const AXE_ATTACK_REQ: Readonly<Record<number, number>> = {
    1359: 40,
    1357: 30,
    1355: 20,
    1353: 5,
    1361: 5,
    1349: 1,
    1351: 1,
};

export interface ArrowsOwnStock {
    targetArrows?: number;
    ironArrows: number;
    ironTips: number;
    headlessArrows: number;
    feathers: number;
    arrowShafts: number;
    normalLogs: number;
    /** The iron bars that this row may smith (freeIronBars). Without it the plan names every bar that the arrows need. */
    freeBars?: number;
}

/** The iron bars that no later row takes. `keep` comes from the plan (plan-stages.ts laterIronBars): no shop sells a bar. */
export const freeIronBars = (owned: number, keep: number): number => Math.max(0, owned - keep);

export interface ArrowsOwnPlan {
    targetArrows: number;
    targetTotalArrows: number;
    barsToSmith: number;
    headlessTargetTotal: number;
    feathersTotalTarget: number;
    needsFeatherSupplies: boolean;
    shaftsTotalTarget: number;
    logsToCut: number;
}

export function planArrowsOwn(stock: ArrowsOwnStock): ArrowsOwnPlan {
    const targetArrows = stock.targetArrows ?? DEFAULT_ARROWS_TARGET;
    const needArrows = Math.max(0, targetArrows - stock.ironArrows);
    if (needArrows === 0) {
        return {
            targetArrows,
            targetTotalArrows: stock.ironArrows,
            barsToSmith: 0,
            headlessTargetTotal: 0,
            feathersTotalTarget: 0,
            needsFeatherSupplies: false,
            shaftsTotalTarget: 0,
            logsToCut: 0,
        };
    }
    const tipShort = Math.max(0, needArrows - stock.ironTips);
    const barsToSmith = Math.min(Math.ceil(tipShort / 15), stock.freeBars ?? Infinity);
    const usableTips = stock.ironTips + barsToSmith * 15;
    // arrows.rs2 accepts a partial last batch. Round only when more supplies must be gathered.
    const yieldFromParts = ownedArrowYield({
        arrows: stock.ironArrows, tips: stock.ironTips, headless: stock.headlessArrows,
        feathers: stock.feathers, shafts: stock.arrowShafts,
    });
    const arrowsBatch = yieldFromParts >= targetArrows ? needArrows : Math.min(usableTips, Math.ceil(needArrows / 15) * 15);
    const headlessNeeded = Math.max(0, arrowsBatch - stock.headlessArrows);
    const feathersTotalTarget = Math.max(stock.feathers, headlessNeeded);
    const shaftsTotalTarget = Math.max(stock.arrowShafts, headlessNeeded);
    const logsToCut = Math.max(0, Math.ceil((shaftsTotalTarget - stock.arrowShafts) / 15));
    return {
        targetArrows,
        targetTotalArrows: stock.ironArrows + arrowsBatch,
        barsToSmith,
        headlessTargetTotal: headlessNeeded,
        feathersTotalTarget,
        needsFeatherSupplies: feathersTotalTarget > stock.feathers,
        shaftsTotalTarget,
        logsToCut,
    };
}

/**
 * Normal logs still to chop for the arrow shafts the target needs, from the held arrows, headless arrows and shafts.
 * Feathers do not count: the Varrock-first route chops before it gathers them.
 */
export function shaftLogsStillNeeded(held: { targetTotalArrows: number; ironArrows: number; headless: number; shafts: number }): number {
    const covered = held.ironArrows + Math.min(held.targetTotalArrows - held.ironArrows, held.headless + held.shafts);
    return Math.max(0, Math.ceil((held.targetTotalArrows - covered) / 15));
}

export function isSafeDraynorTree(loc: { x: number; z: number; name?: string; reachable?: boolean; optionsWithIndex?: readonly { text: string }[] }): boolean {
    if (!/^tree$/i.test(loc.name ?? '') || loc.reachable === false) return false;
    if (!loc.optionsWithIndex?.some(o => /^chop down$/i.test(o.text))) return false;
    if (loc.x < DRAYNOR_BOX.x0 || loc.x > DRAYNOR_BOX.x1 || loc.z < DRAYNOR_BOX.z0 || loc.z > DRAYNOR_BOX.z1) return false;
    return Math.max(Math.abs(loc.x - DRAYNOR_JAIL_GUARD.x), Math.abs(loc.z - DRAYNOR_JAIL_GUARD.z)) > DRAYNOR_JAIL_GUARD.r;
}

// The three-tick reset can interrupt an approach longer than two running steps.
// Start a distant chop with OpLoc so the server selects a reachable side of the tree.
export function shaftChopMode(distance: number, knifeReady: boolean) {
    return distance <= 4 && knifeReady ? 'reset' : 'chop';
}

/** Bank to open after shopping at Lowe (3234,3426): Varrock East Bank (19 tiles east) instead of returning to a distant start bank (e.g. Ardougne). */
export function postLoweBank(
    inspectBank: { x: number; z: number; level: number },
    shoppedAtLowe: boolean,
): { x: number; z: number; level: number } {
    if (!shoppedAtLowe) return inspectBank;
    return Math.max(Math.abs(inspectBank.x - LOWE_SPOT.x), Math.abs(inspectBank.z - LOWE_SPOT.z)) <= 60
        ? inspectBank
        : VARROCK_EAST_BANK;
}

/** Final bank for depositing finished arrows: stay at activeBank when assembling owned parts in place with no smith/chop/feather trip. */
export function arrowsOwnFinalBank(
    activeBank: { x: number; z: number; level: number },
    plan: Pick<ArrowsOwnPlan, 'barsToSmith' | 'logsToCut' | 'needsFeatherSupplies'>,
): { x: number; z: number; level: number } {
    return plan.barsToSmith === 0 && plan.logsToCut === 0 && !plan.needsFeatherSupplies
        ? activeBank
        : VARROCK_WEST_BANK;
}

export async function makeArrowsOwn(
    s: Session,
    opts: { targetArrows?: number; needArrows?: number; cap?: number; stop?: () => boolean; shopOnly?: boolean; keepBars?: number; bonesArrows?: (bank: (id: number) => number) => number; atArmourVisit?: () => number } = {},
) {
    const cap = opts.cap ?? Number(process.env.CAP ?? 12000);
    let goalArrows = opts.targetArrows ?? DEFAULT_ARROWS_TARGET;
    // Lowe's arrows go to the goal; arrows made from scratch stop at the need (plan-stages.ts IRON_ARROW_NEED).
    let needArrows = Math.min(goalArrows, opts.needArrows ?? Number(process.env.ARROWS_NEED ?? goalArrows));
    if (!Number.isSafeInteger(cap) || cap < 1 || !Number.isSafeInteger(goalArrows) || goalArrows < 1 || !Number.isSafeInteger(needArrows) || needArrows < 1) {
        throw Error('invalid arrows-own bounds');
    }
    const keepBars = opts.keepBars ?? Number(process.env.KEEP_IRON_BARS ?? 0);
    if (!Number.isSafeInteger(keepBars) || keepBars < 0) throw Error(`KEEP_IRON_BARS=${process.env.KEEP_IRON_BARS}: expected a count`);
    let targetArrows = goalArrows;
    const start = s.tick();
    const xp0 = s.sdk.getSkillXp('Fletching') ?? 0;
    const inv = () => s.sdk.getInventory() ?? [];
    const eq = () => s.sdk.getEquipment?.() ?? [];
    const held = (id: number) => countById(inv(), id);
    const owns = (id: number) => held(id) > 0 || eq().some(e => e.id === id);
    const left = () => Math.max(1, cap - (s.tick() - start));
    const over = () => !!opts.stop?.() || s.tick() - start >= cap;
    const near = (t: { x: number; z: number; level: number }, tol = 4) => {
        const p = s.sdk.getState()?.player;
        return !!p && p.level === t.level && Math.max(Math.abs(p.worldX - t.x), Math.abs(p.worldZ - t.z)) <= tol;
    };
    const closeUi = async () => {
        const st = s.sdk.getState();
        if ((st?.dialog?.isOpen || st?.interface?.isOpen || (st as any)?.modalOpen) && typeof s.direct === 'function') {
            await s.direct({ type: 'closeModal', reason: 'SDK' });
            await waitUntil(s, () => !s.sdk.getState()?.dialog?.isOpen && !s.sdk.getState()?.interface?.isOpen, { timeoutTicks: 3 });
        }
    };
    const walkTo = async (to: { x: number; z: number; level: number }, label: string) => {
        if (near(to, 2)) return;
        const prevPhase = ledgerPhaseOf(s);
        setLedgerPhase(s, 'route-plan');
        try {
            const r = await goTo(s, await getWorld(), to, accountOf(s), { legTimeoutTicks: Math.min(200, left()) });
            if (!r.ok && !near(to, 4)) throw Error(`arrows-own ${label} walk failed: ${r.detail ?? r.reason}`);
        } finally {
            setLedgerPhase(s, prevPhase);
        }
    };
    const openTargetBank = async (bank: { x: number; z: number; level: number }) => {
        await closeUi();
        if (!s.sdk.getState()?.bank?.isOpen) {
            // Assemble the held feathers, shafts, headless arrows and tips on the way.
            if (!near(bank, 4)) await (assemblyPair() ? walkWeaveTo(bank, 4) : walkTo(bank, 'bank'));
            const opened = hasDirectChannel(s)
                ? await ensureFreshBankOpen(s, { waitObservation: true, timeoutTicks: 15, stop: over })
                : await ensureBankOpen(s as any, { targetBank: bank, boundsRadius: 4, requireObservation: true, timeoutTicks: 15, stop: over });
            if (!opened.ok) {
                const retry = await ensureBankOpen(s as any, { targetBank: bank, boundsRadius: 4, requireObservation: true, timeoutTicks: 15, stop: over });
                if (!retry.ok) throw Error(`arrows-own bank ${bank.x},${bank.z} did not open: ${retry.message ?? 'unknown'}`);
            }
        }
    };
    const assemblyPair = () => (held(SHAFT) > 0 && held(FEATHER) > 0) || (held(HEADLESS) > 0 && held(IRON_TIP) > 0);
    const burstAssemble = async (maxTicks = 400) => {
        for (let pass = 0; pass < maxTicks && !over(); pass++) {
            const sSlot = inv().find(i => i.id === SHAFT)?.slot;
            const fSlot = inv().find(i => i.id === FEATHER)?.slot;
            const headlessCount = Math.min(held(SHAFT), held(FEATHER));
            if (sSlot !== undefined && fSlot !== undefined && headlessCount > 0) {
                const n = arrowAssemblyClicks(headlessCount);
                if (hasDirectChannel(s)) {
                    await burstUseItemOnItem(s, Array.from({ length: n }, () => ({ sourceSlot: fSlot, targetSlot: sSlot })), n);
                } else {
                    await s.sdk.sendUseItemOnItem(fSlot, sSlot);
                    await waitTicks(s, 1);
                }
                continue;
            }
            const hSlot = inv().find(i => i.id === HEADLESS)?.slot;
            const tSlot = inv().find(i => i.id === IRON_TIP)?.slot;
            const tipCount = Math.min(held(HEADLESS), held(IRON_TIP));
            if (hSlot !== undefined && tSlot !== undefined && tipCount > 0) {
                const n = arrowAssemblyClicks(tipCount);
                if (hasDirectChannel(s)) {
                    await burstUseItemOnItem(s, Array.from({ length: n }, () => ({ sourceSlot: tSlot, targetSlot: hSlot })), n);
                } else {
                    await s.sdk.sendUseItemOnItem(tSlot, hSlot);
                    await waitTicks(s, 1);
                }
                continue;
            }
            break;
        }
    };
    const walkWeaveTo = async (to: { x: number; z: number; level: number }, tol = 2) => {
        if (near(to, tol)) {
            await burstAssemble();
            return;
        }
        const baseWalker = await sessionWalker(s);
        let doorTick = -10;
        const wrappedWalker = {
            ...baseWalker,
            interactLoc: async (loc: any, op: number) => {
                doorTick = s.tick();
                return baseWalker.interactLoc(loc, op);
            },
        };
        let lastBurstTick = -1;
        let weavingChain = Promise.resolve();
        const off = hasDirectChannel(s)
            ? s.onTick(() => {
                  const now = s.tick();
                  // walkPath resolves on this same arrival tick. Let burstAssemble
                  // own its five actions instead of queuing four more on stale stock.
                  if (now === lastBurstTick || now - doorTick <= 2 || over() || near(to, tol)) return;
                  const sSlot = inv().find(i => i.id === SHAFT)?.slot;
                  const fSlot = inv().find(i => i.id === FEATHER)?.slot;
                  const hSlot = inv().find(i => i.id === HEADLESS)?.slot;
                  const tSlot = inv().find(i => i.id === IRON_TIP)?.slot;
                  let pair: { sourceSlot: number; targetSlot: number } | undefined;
                  let countAvail = 0;
                  if (sSlot !== undefined && fSlot !== undefined && held(SHAFT) > 0 && held(FEATHER) > 0) {
                      pair = { sourceSlot: fSlot, targetSlot: sSlot };
                      countAvail = Math.min(held(SHAFT), held(FEATHER));
                  } else if (hSlot !== undefined && tSlot !== undefined && held(HEADLESS) > 0 && held(IRON_TIP) > 0) {
                      pair = { sourceSlot: tSlot, targetSlot: hSlot };
                      countAvail = Math.min(held(HEADLESS), held(IRON_TIP));
                  }
                  if (!pair || countAvail < 1) return;
                  lastBurstTick = now;
                  const n = arrowAssemblyClicks(countAvail, 4);
                  weavingChain = weavingChain.then(async () => {
                      await Promise.all(
                          Array.from({ length: n }, () =>
                              s.direct({ type: 'useItemOnItem', sourceSlot: pair!.sourceSlot, targetSlot: pair!.targetSlot, reason: 'SDK' }).catch(() => undefined),
                          ),
                      );
                  });
              })
            : undefined;
        try {
            const res = await walkPath(wrappedWalker, [{ x: to.x, z: to.z, tol }], { maxTicks: Math.min(180, left()), stop: over });
            await weavingChain;
            if (!res.ok && !near(to, tol + 2)) await walkTo(to, 'weave destination');
        } finally {
            off?.();
        }
        await burstAssemble();
    };

    // Step 1: Inspect bank (nearest bank within 60 tiles so Port Sarim uses Draynor bank, else Varrock West bank).
    const p0 = s.sdk.getState()?.player;
    const nearestBank = p0
        ? knownBanks()
              .filter(b => b.level === p0.level)
              .sort((a, b) => Math.max(Math.abs(a.x - p0.worldX), Math.abs(a.z - p0.worldZ)) - Math.max(Math.abs(b.x - p0.worldX), Math.abs(b.z - p0.worldZ)))[0]
        : undefined;
    const inspectBank = nearestBank && p0 && Math.max(Math.abs(nearestBank.x - p0.worldX), Math.abs(nearestBank.z - p0.worldZ)) <= 60
        ? nearestBank
        : VARROCK_WEST_BANK;
    await openTargetBank(inspectBank);
    const bankItems = () => s.sdk.getState()?.bank?.items ?? [];
    const bankItemsSnap = () => s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items ?? [];
    const bankCount = (id: number) => countById(bankItemsSnap(), id);
    const total = (id: number) => held(id) + bankCount(id);
    const initialArrows = total(IRON_ARROW);
    if (opts.bonesArrows) targetArrows = goalArrows = needArrows = Math.max(1, opts.bonesArrows(total));
    const planNow = () => planArrowsOwn({
        targetArrows,
        ironArrows: total(IRON_ARROW),
        ironTips: total(IRON_TIP),
        headlessArrows: total(HEADLESS),
        feathers: total(FEATHER),
        arrowShafts: total(SHAFT),
        normalLogs: total(NORMAL_LOGS),
        freeBars: freeIronBars(total(IRON_BAR), keepBars),
    });
    let plan = planNow();
    // The camp's own armour visit stands beside Dargaud: when it buys the arrows of the whole camp, Lowe is an extra trip.
    const visitArrows = opts.atArmourVisit?.() ?? 0;
    if (visitArrows > 0) {
        console.log(`ARROW_AT_ARMOUR_VISIT ${JSON.stringify({ arrows: visitArrows, coins: total(COINS), bows: total(WILLOW_LONGBOW) })}`);
        await s.bot.closeBank().catch(() => undefined);
        return { ok: true, ironArrows: total(IRON_ARROW), made: 0, xpGain: 0, ticks: s.tick() - start };
    }
    if (held(IRON_ARROW) + bankCount(IRON_ARROW) >= needArrows) {
        await s.bot.closeBank().catch(() => undefined);
        return { ok: true, ironArrows: total(IRON_ARROW), made: 0, xpGain: 0, ticks: s.tick() - start };
    }

    // A made arrow costs about 2 ticks (shafts, feathers, assembly; extra:arrows-own 4,120-4,276t for 1,590) and the
    // bought feathers; Lowe's arrow costs 3 to 18 coins. Buy every arrow the owned parts do not make, with every coin
    // (live HaggisIron plan-46 killed chickens for 1,300 feathers at about 3.3 ticks a feather). The maker below runs
    // only for the arrows that Lowe's shelf or the coins leave short.
    const stockNow = (): IronArrowStock => ({
        arrows: total(IRON_ARROW), tips: total(IRON_TIP), headless: total(HEADLESS), feathers: total(FEATHER), shafts: total(SHAFT),
    });
    const toBuy = opts.shopOnly ? Math.max(0, goalArrows - total(IRON_ARROW)) : arrowsToBuy(goalArrows, stockNow());
    let activeBank: { x: number; z: number; level: number } = inspectBank;
    let shoppedAtLowe = false, shelfEmpty = false;
    // The store beside Lowe buys the spare longbows, so the row farms fewer coins (plan-row-live.ts purchaseCost).
    const flags = process.env.KEEP_ALCH_BOWS === '1' ? questFlags(s.client) : undefined;
    const spare = spareBows(bankCount(WILLOW_LONGBOW), flags === undefined ? undefined : {
        late: parseLateQuests(process.env.LATE_QUESTS),
        magicXp: s.sdk.getSkillXp('Magic') ?? 0, plates: bankCount(1115),
        done: name => !flags || flags.some(f => f.name === name && f.state === 'complete'),
    });
    const bows = bowsForCoins((opts.shopOnly ? toBuy * IRON_ARROW_TOP_PRICE : loweArrowCost(toBuy)) + COINS_AFTER_ARROWS - total(COINS), spare);
    const needToBuy = opts.shopOnly ? CAMP_START_ARROWS : arrowsToBuy(needArrows, stockNow());
    let bought = 0;
    if (toBuy > 0 && total(COINS) + bows > 0 && process.env.ARROW_SHOP !== '0' && !over()) {
        // Lowe's buyer goes straight to the shop when the pack holds only coins (runShopBuy preFundedStackable).
        await depositPack(s, i => i.id === COINS);
        const coinRow = bankItems().find(i => i.id === COINS && i.count > 0);
        if (coinRow && hasDirectChannel(s)) await withdrawItemsBatchFast(s, [{ id: COINS, amount: coinRow.count, name: coinRow.name }], { stop: over, timeoutTicks: 6 });
        if (bows > 0) await withdrawItemsBatchFast(s, [{ id: WILLOW_LONGBOW, amount: bows, asNote: true }], { stop: over, timeoutTicks: 6 });
        await s.bot.closeBank().catch(() => undefined);
        if (bows > 0) console.log(`ARROW_BOWS ${JSON.stringify(await sellBowNotes(s, over))}`);
        const coins = held(COINS);
        if (coins > 0 && !over()) {
            await walkTo(LOWE_SPOT, 'Lowe');
            shoppedAtLowe = true;
            // Arrows stack: no bank trip each 100 (bankAt 0). The buyer counts the banked arrows in the stock target. The bank
            // reads empty after the bow sale, so the count is the one of the open bank.
            const res = await runShopBuy(s, {
                mode: 'shop-buy',
                profile: 'lowe',
                items: '^Iron arrow$',
                bankAt: 0,
                stockTarget: toBuy + initialArrows,
                maxItems: toBuy,
                stopAtTarget: true,
                coinReserve: 0,
                maxSpend: coins - coinsKeptFromLowe(coins, needToBuy),
                float: coins,
                noBuyTicks: 2,
                cap: left(),
            }, over);
            bought = res.boughtTotal;
            shelfEmpty = res.stop === 'stock-wait';
            console.log(`ARROW_SHOP ${JSON.stringify({ want: toBuy, bought: res.boughtTotal, spent: res.spentTotal, stop: res.stop, ticks: res.ticks })}`);
        }
        // The camp's own bank visit in Falador takes the arrows: no walk to a bank of Varrock on the way.
        if (!opts.shopOnly) {
            activeBank = postLoweBank(inspectBank, shoppedAtLowe);
            await openTargetBank(activeBank);
        }
    }
    // Another player emptied the shelf: it fills while the account is logged out, and that takes no tick of a board.
    const needShort = arrowsToBuy(needArrows, stockNow());
    const wait = shelfEmpty && !opts.shopOnly && !over()
        ? loweWaitTicks({ needShort, goalShort: arrowsToBuy(goalArrows, stockNow()), coins: total(COINS) - coinsKeptFromLowe(total(COINS), needShort) }) : 0;
    if (wait > 0 && nextWait(`${accountOf(s)}:lowe-iron-arrows`, LOWE_WAITS) > 0) {
        throw Error(`arrows-own ${needShort} iron arrows short, Lowe's shelf is empty ${waitOfflineText(wait)}`);
    }
    // The maker gathers only for the arrows short of the need: Lowe's arrows past it are a margin, not worth the chickens.
    // The owned parts still make their arrows up to the goal.
    targetArrows = Math.max(needArrows, Math.min(goalArrows, ownedArrowYield(stockNow())));
    plan = planNow();
    // The shelf and the coins are used up here. The camp tops its arrows up itself (CAMP_ARROW_STEP), and a quest cannot
    // go on without its bar: the row ends with fewer arrows.
    if (!opts.shopOnly && plan.targetTotalArrows < targetArrows && total(IRON_ARROW) < targetArrows) {
        console.log(`ARROWS_KEEP_BARS ${JSON.stringify({ want: targetArrows, makes: plan.targetTotalArrows, bars: total(IRON_BAR), keepBars })}`);
        if (plan.targetTotalArrows < CAMP_START_ARROWS) throw Error(`arrows-own has ${plan.targetTotalArrows} iron arrows and no iron bar to spare (${total(IRON_BAR)} owned, ${keepBars} kept)`);
        targetArrows = plan.targetTotalArrows;
        plan = planNow();
    }
    if (opts.shopOnly || held(IRON_ARROW) + bankCount(IRON_ARROW) >= targetArrows) {
        const finalArrows = opts.shopOnly ? initialArrows + bought : held(IRON_ARROW) + bankCount(IRON_ARROW);
        // Bank the bought arrows where the bank was read: no walk to the maker's bank.
        if (!opts.shopOnly) await depositPack(s, i => i.id === COINS);
        await s.bot.closeBank().catch(() => undefined);
        return {
            ok: !over(),
            ironArrows: finalArrows,
            made: Math.max(0, finalArrows - initialArrows),
            xpGain: (s.sdk.getSkillXp('Fletching') ?? 0) - xp0,
            ticks: s.tick() - start,
        };
    }

    const varrockFirst =
        (activeBank.x === VARROCK_WEST_BANK.x && activeBank.z === VARROCK_WEST_BANK.z)
        || (activeBank.x === VARROCK_EAST_BANK.x && activeBank.z === VARROCK_EAST_BANK.z);
    const smithArrowtips = async () => {
        if (plan.barsToSmith <= 0 || over()) return;
        const res = await runSmithBatch(s, {
            product: IRON_TIP,
            cap: left(),
            maximum: plan.barsToSmith,
            reserve: 0,
            stop: over,
        });
        if (!res.ok || res.made < plan.barsToSmith) {
            throw Error(`arrows-own arrowtips smith failed: ${res.made}/${plan.barsToSmith} (${res.failure})`);
        }
    };

    // Deposit unrelated pack clutter (e.g. Entrana buckets/pipe) immediately so smithing gets full 27 bar slots.
    await depositPack(s, i => [IRON_ARROW, IRON_TIP, HEADLESS, FEATHER, SHAFT, KNIFE, ...AXES_DESC, ...FAST_MELEE_DESC].includes(i.id));
    if (varrockFirst && plan.barsToSmith > 0) {
        await s.bot.closeBank().catch(() => undefined);
        await smithArrowtips();
        await openTargetBank(VARROCK_WEST_BANK);
        await depositPack(s, i => [IRON_ARROW, IRON_TIP, HEADLESS, FEATHER, SHAFT, KNIFE, ...AXES_DESC].includes(i.id));
        if (held(HAMMER) > 0) {
            if (hasDirectChannel(s)) {
                await depositItemsBatchFast(s, [{ id: HAMMER, amount: -1 }], { stop: over, timeoutTicks: 6 });
            } else {
                const h = inv().find(i => i.id === HAMMER);
                if (h) await s.bot.depositItem(h, -1);
            }
        }
    }

    const batchWithdraws: { id: number; amount: number; name?: string }[] = [];
    for (const id of [IRON_ARROW, IRON_TIP, HEADLESS, FEATHER, SHAFT]) {
        const bRow = bankItems().find(i => i.id === id);
        if (bRow && bRow.count > 0) batchWithdraws.push({ id, amount: bRow.count, name: bRow.name });
    }
    let needShopKnife = false;
    if (plan.logsToCut > 0) {
        if (held(KNIFE) === 0) {
            const kRow = bankItems().find(i => i.id === KNIFE);
            if (kRow && kRow.count > 0) batchWithdraws.push({ id: KNIFE, amount: 1, name: kRow.name });
            else needShopKnife = true;
        }
        if (!AXES_DESC.some(owns)) {
            const aRow = AXES_DESC.map(id => bankItems().find(i => i.id === id)).find(Boolean);
            if (!aRow) throw Error('arrows-own: no woodcutting axe in pack, worn, or bank');
            batchWithdraws.push({ id: aRow.id, amount: 1, name: aRow.name });
        }
    }
    let fastMeleeId: number | undefined;
    if (plan.needsFeatherSupplies) {
        const featherCoinReserve = Number(process.env.FEATHER_COIN_RESERVE ?? 1000);
        const cRow = bankItems().find(i => i.id === COINS);
        const spare = (cRow?.count ?? 0) - (Number.isSafeInteger(featherCoinReserve) ? featherCoinReserve : 1000);
        if (cRow && spare > 0) batchWithdraws.push({ id: COINS, amount: spare, name: cRow.name });
        const wRow = FAST_MELEE_DESC.map(id => bankItems().find(i => i.id === id && i.count > 0)).find(Boolean);
        if (wRow) {
            batchWithdraws.push({ id: wRow.id, amount: 1, name: wRow.name });
            fastMeleeId = wRow.id;
        }
    }
    if (batchWithdraws.length) {
        if (hasDirectChannel(s)) {
            await withdrawItemsBatchFast(s, batchWithdraws, { stop: over, timeoutTicks: 6 });
        } else {
            for (const w of batchWithdraws) await s.bot.withdrawItem(w.name ?? String(w.id), w.amount);
        }
    }
    if (needShopKnife && held(KNIFE) === 0) {
        await ensureKnife(s, { stop: over, cap: left(), bankFinal: false });
        await openTargetBank(activeBank);
    }
    await s.bot.closeBank().catch(() => undefined);

    const gatherFeathers = async () => {
        await burstAssemble();
        if (fastMeleeId) {
            const wItem = inv().find(i => i.id === fastMeleeId);
            if (wItem) {
                if (hasDirectChannel(s)) await s.direct({ type: 'useInventoryItem', slot: wItem.slot, optionIndex: 2, reason: 'SDK' }).catch(() => undefined);
                else await s.bot.equipItem(wItem);
            }
        }
        const stillNeedHeadless = Math.max(0, plan.targetTotalArrows - held(IRON_ARROW) - held(HEADLESS));
        const featherGoal = Math.max(held(FEATHER), stillNeedHeadless);
        // A bought feather costs at most 12 gp, about one knight tick; a chicken feather costs about 2 ticks of melee XP
        // that moves no open board. runFeathers with no pen buys Gerrant's shelf with the held coins when its shop
        // memory says the shelf is worth the detour; the pen run then gathers the rest.
        if (held(FEATHER) < featherGoal && held(COINS) > 0 && !over()) {
            const before = held(FEATHER);
            const shopRes = await runFeathers(s, { target: featherGoal, ticks: left(), stop: over });
            console.log(`FEATHER_SHOP ${JSON.stringify({ bought: held(FEATHER) - before, kills: shopRes.kills, coins: held(COINS), ticks: shopRes.ticks })}`);
        }
        if (held(FEATHER) < featherGoal && !over()) {
            await walkTo(LUMBRIDGE_CHICKENS, 'Lumbridge chicken pen');
            const fRes = await runFeathers(s, {
                pen: `${LUMBRIDGE_CHICKENS.x},${LUMBRIDGE_CHICKENS.z}`,
                target: featherGoal,
                ticks: left(),
                stop: over,
            });
            if (!fRes.ok || held(FEATHER) < featherGoal) {
                throw Error(`arrows-own feathers failed: ${held(FEATHER)}/${featherGoal} (${fRes.ticks}t)`);
            }
        }
    };

    const chopAndCutShafts = async (walkWhileFletchDest?: { x: number; z: number; level: number }, destLabel?: string) => {
        if (held(IRON_ARROW) >= plan.targetTotalArrows || over()) return;
        // The held shafts cover the arrows left (a batch short after Lowe's arrows): no walk to the trees.
        if (shaftLogsStillNeeded({ targetTotalArrows: plan.targetTotalArrows, ironArrows: held(IRON_ARROW), headless: held(HEADLESS), shafts: held(SHAFT) }) === 0) return;
        const atk = s.sdk.getSkill('Attack')?.baseLevel ?? 1;
        for (const axeId of AXES_DESC) {
            if (held(axeId) > 0 && atk >= (AXE_ATTACK_REQ[axeId] ?? 99)) {
                const axeItem = inv().find(i => i.id === axeId);
                if (axeItem) {
                    if (hasDirectChannel(s)) await s.direct({ type: 'useInventoryItem', slot: axeItem.slot, optionIndex: 2, reason: 'SDK' }).catch(() => undefined);
                    else await s.bot.equipItem(axeItem);
                }
                break;
            }
        }
        if (!near(VARROCK_SW_TREES, 12)) {
            await walkWeaveTo(VARROCK_SW_TREES, 3);
        }
        const make1 = componentId('skill_multi3:make1_a');
        const normalHeld = () => inv().filter(i => i.id === NORMAL_LOGS).length;
        const logsStillNeeded = () => shaftLogsStillNeeded({
            targetTotalArrows: plan.targetTotalArrows,
            ironArrows: held(IRON_ARROW),
            headless: held(HEADLESS),
            shafts: held(SHAFT),
        });

        const startFletchShafts = async (want: number) => {
            if (want <= 0) return false;
            const knifeRow = inv().find(i => i.id === KNIFE);
            const logRow = inv().find(i => i.id === NORMAL_LOGS);
            if (!knifeRow || !logRow) return false;
            const opt = fletchLogMenuOption('skill_multi3', 'a', want, normalHeld());
            const fast = hasDirectChannel(s) && (want === 1 || canSendCountNow(s.client));
            if (fast) {
                await reserveUserEvents(s, opt.makeX ? 3 : 2);
                await s.direct({ type: 'useItemOnItem', sourceSlot: knifeRow.slot, targetSlot: logRow.slot, reason: 'SDK' });
                await s.direct({ type: 'clickComponent', componentId: componentId(opt.component), reason: 'SDK' });
                if (opt.makeX) sendCountNow(s.client, opt.count);
                clearCountFlag(s.client);
            } else {
                await closeUi();
                const hadDlg = Boolean(s.sdk.getDialog()?.isOpen);
                const openTick = s.tick();
                await s.sdk.sendUseItemOnItem(knifeRow.slot, logRow.slot);
                await waitUntil(
                    s,
                    () => over() || Boolean((s.sdk.getDialog()?.isOpen && (!hadDlg || s.tick() > openTick)) || s.sdk.getState()?.interface?.isOpen),
                    { timeoutTicks: 5 },
                );
                await s.direct({ type: 'clickComponent', componentId: componentId(opt.component), reason: 'SDK' });
                if (opt.makeX) {
                    const c = s.client as { isChatBackInputOpen?: () => boolean } | undefined;
                    if (typeof c?.isChatBackInputOpen === 'function') {
                        await waitUntil(s, () => over() || Boolean(c.isChatBackInputOpen?.()), { timeoutTicks: 4 });
                    }
                    if (typeof s.sdk.sendCountDialog === 'function') await s.sdk.sendCountDialog(opt.count);
                    else await s.direct({ type: 'submitCountDialog', value: opt.count, reason: 'SDK' });
                }
            }
            return true;
        };
        const cutAllShafts = async (keepOneKnifeLog: boolean) => {
            const keep = keepOneKnifeLog ? 1 : 0;
            for (let pass = 0; pass < 8 && normalHeld() > keep && !over(); pass++) {
                const want = normalHeld() - keep;
                if (!(await startFletchShafts(want))) break;
                let prev = normalHeld();
                let idle = 0;
                while (normalHeld() > keep && idle < 4 && !over()) {
                    await waitTicks(s, 1);
                    const cur = normalHeld();
                    if (cur < prev) {
                        prev = cur;
                        idle = 0;
                    } else {
                        idle++;
                    }
                    if (s.sdk.getDialog()?.isOpen) break;
                }
            }
        };

        let lastLvl = s.sdk.getSkill('Woodcutting')?.baseLevel ?? 1;
        let moved = false;
        while (logsStillNeeded() > 0 && !over()) {
            const needLogs = logsStillNeeded();
            const invFree = 28 - inv().length;
            const heldNormal = normalHeld();
            if (invFree === 0 || heldNormal >= needLogs) {
                const keepKnife = heldNormal < needLogs;
                const beforeN = normalHeld();
                await cutAllShafts(keepKnife);
                if (logsStillNeeded() === 0) break;
                if (normalHeld() >= beforeN) await waitTicks(s, 1);
                continue;
            }
            const locs = s.sdk.getState()?.nearbyLocs ?? [];
            const tree = locs
                .filter(
                    l =>
                        /^tree$/i.test(l.name ?? '')
                        && l.reachable !== false
                        && l.optionsWithIndex?.some(o => /^chop down$/i.test(o.text))
                        && Math.max(Math.abs(l.x - VARROCK_SW_TREES.x), Math.abs(l.z - VARROCK_SW_TREES.z)) <= 22,
                )
                .sort((a, b) => a.distance - b.distance)[0];
            if (!tree) {
                if (!near(VARROCK_SW_TREES, 4)) {
                    await walkTo(VARROCK_SW_TREES, 'Varrock SW trees');
                    moved = true;
                } else if (normalHeld() > 1) {
                    await cutAllShafts(true);
                } else {
                    await waitTicks(s, 1);
                }
                continue;
            }
            if (tree.distance > 1) moved = true;
            const op = tree.optionsWithIndex.find(o => /^chop down$/i.test(o.text))!.opIndex;
            const curLvl = s.sdk.getSkill('Woodcutting')?.baseLevel ?? lastLvl;
            const levelled = curLvl > lastLvl;
            lastLvl = curLvl;
            if (shaftChopMode(tree.distance, hasDirectChannel(s) && hasKnifeAndLogs(inv())) === 'reset') {
                await runWcKnifeCycle({
                    inventory: inv(),
                    tree: { x: tree.x, z: tree.z, locId: tree.id, optionIndex: op },
                    make1,
                    levelled,
                    moved,
                    isDialogOpen: () => Boolean(s.sdk.getDialog()?.isOpen || s.sdk.getState()?.modalOpen),
                    send: async actions => {
                        await Promise.all(actions.map(a => s.direct({ ...a, reason: 'SDK' })));
                    },
                    waitTicks: ticks => waitTicks(s, ticks),
                });
                moved = false;
            } else {
                await closeUi();
                const logBefore = normalHeld();
                const hadDlg = Boolean(s.sdk.getDialog()?.isOpen);
                const sentTick = s.tick();
                await s.sdk.sendInteractLoc(tree.x, tree.z, tree.id, op);
                await waitUntil(
                    s,
                    st =>
                        over()
                        || normalHeld() > logBefore
                        || !(st.nearbyLocs ?? []).some((l: { x: number; z: number; id: number }) => l.x === tree.x && l.z === tree.z && l.id === tree.id)
                        || (Boolean(st.dialog?.isOpen) && (!hadDlg || s.tick() > sentTick)),
                    { timeoutTicks: 30 },
                );
                moved = false;
            }
        }
        if (normalHeld() > 0 && logsStillNeeded() > 0) {
            await cutAllShafts(false);
        }
    };

    if (varrockFirst) {
        // Started at Varrock West Bank: arrowtips already smithed; chop SW of Varrock -> Chickens -> walk-weave back to Varrock West Bank.
        await chopAndCutShafts();
        await gatherFeathers();
    } else {
        // Started near Port Sarim / Draynor: gather feathers -> chop SW of Varrock -> walk-weave headless into Varrock West Bank -> smith tips -> assemble.
        await gatherFeathers();
        await chopAndCutShafts();
        if (plan.barsToSmith > 0 && !over()) {
            await walkWeaveTo(VARROCK_WEST_BANK);
            await openTargetBank(VARROCK_WEST_BANK);
            await depositPack(s);
            await s.bot.closeBank().catch(() => undefined);
            await smithArrowtips();
            await openTargetBank(VARROCK_WEST_BANK);
            const bankNow = () => s.sdk.getState()?.bank?.items ?? [];
            const withdrawFinal: { id: number; amount: number; name?: string }[] = [];
            for (const id of [IRON_ARROW, IRON_TIP, HEADLESS, FEATHER, SHAFT]) {
                const row = bankNow().find(i => i.id === id && i.count > 0);
                if (row) withdrawFinal.push({ id, amount: row.count, name: row.name });
            }
            if (withdrawFinal.length) {
                if (hasDirectChannel(s)) {
                    await withdrawItemsBatchFast(s, withdrawFinal, { stop: over, timeoutTicks: 6 });
                } else {
                    for (const w of withdrawFinal) await s.bot.withdrawItem(w.name ?? String(w.id), w.amount);
                }
            }
            await s.bot.closeBank().catch(() => undefined);
        }
    }

    const finalBank = arrowsOwnFinalBank(activeBank, plan);
    if (!near(finalBank, 4)) await walkWeaveTo(finalBank);
    await burstAssemble();
    await openTargetBank(finalBank);
    const genBeforeDep = s.bankObservation?.()?.generation ?? 0;
    // Deposit pack clutter while banking iron arrows cleanly so STAGE_STATE sees >= targetArrows.
    if (hasDirectChannel(s)) {
        const toDep = [...new Set(inv().map(i => i.id))];
        if (toDep.length) {
            await depositItemsBatchFast(s, toDep.map(id => ({ id, amount: -1 })), { stop: over, timeoutTicks: 8 });
            await waitUntil(s, () => over() || (s.bankObservation?.()?.generation ?? 0) > genBeforeDep, { timeoutTicks: 4 });
        }
    } else {
        await depositPack(s);
    }
    const finalArrows = held(IRON_ARROW) + bankCount(IRON_ARROW);
    await s.bot.closeBank().catch(() => undefined);

    const ok = finalArrows >= targetArrows && !over();
    if (!ok) {
        throw Error(`arrows-own incomplete: ${finalArrows}/${targetArrows} iron arrows`);
    }
    return {
        ok,
        ironArrows: finalArrows,
        made: Math.max(0, finalArrows - initialArrows),
        xpGain: (s.sdk.getSkillXp('Fletching') ?? 0) - xp0,
        ticks: s.tick() - start,
    };
}

const ownedCount = (s: Session, id: number): number =>
    countById(s.sdk.getInventory(), id) + countById(s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items ?? [], id);

if (import.meta.main) {
    const [account, targetArg, needArg] = process.argv.slice(2);
    if (!account) {
        console.log('RESULT fail usage: bun scripts/route/arrows-own.ts <account> [targetArrows=1578] [needArrows=targetArrows]');
        process.exit(2);
    }
    const camp = targetArg === 'camp';
    const targetArrows = camp ? 1 : Number(targetArg ?? process.env.ARROWS_TARGET ?? DEFAULT_ARROWS_TARGET);
    let stopped = false;
    const s = await openBot(account, { onStop: async () => { stopped = true; } });
    try {
        const bonesArrows = (owned: (id: number) => number) => campArrowGoal(s.sdk.getSkillXp('Ranged') ?? 0, process.env.CAMP_BONES === '0' ? 0 : Math.max(0, prayerBonesTarget({
            prayerXp: s.sdk.getSkillXp('Prayer') ?? 0, pendingXp: pendingQuestPrayerXp(questFlags(s.client)), bigBones: owned(BIG_BONES),
        }) - owned(DRAGON_BONES)));
        // Bones still to come need more arrows than the visit plans for the Ranged XP.
        const atArmourVisit = () => bonesArrows(id => ownedCount(s, id)) > campArrowGoal(s.sdk.getSkillXp('Ranged') ?? 0, 0) ? 0 : armourVisitArrows(s);
        const r = await makeArrowsOwn(s, { targetArrows, ...(camp ? { shopOnly: true, bonesArrows, atArmourVisit } : {}), ...(needArg ? { needArrows: Number(needArg) } : {}), stop: () => stopped });
        const ok = await settle([s], r.ok, `arrows-own ${JSON.stringify(r)}`);
        console.log(`RESULT ${ok ? 'ok' : 'fail'} arrows-own ${JSON.stringify(r)}`);
        if (!ok) process.exitCode = 1;
    } catch (err) {
        await settle([s], false, String(err));
        console.error(`RESULT fail arrows-own ${String(err)}`);
        process.exitCode = 1;
    }
}

// Strict own-rune Curse training: gather essence -> Air (<5) -> Water / Body Runecraft -> -65 splash armor -> Ardougne Curse splash.
import { depositBatchFast, directLocRouted, ensureBankOpen, hasFastBankDirect, walkFromBank, type FastBankSession } from '../../../core/src/bank-trip';
import { accountOf as defaultAccountOf, finish, getWorld as defaultGetWorld, openBot, sessionDied } from '../../../core/src/bot';
import { depositObserved } from '../../../core/src/deposit';
import type { Session } from '../../../core/src/inprocess';
import { componentId } from '../../../core/src/logout';
import { waitUntil } from '../../../core/src/ticks';
import { knownBanks } from '../../../core/src/trip';
import { goTo } from '../../../core/src/walk';
import type { Tile } from '../../../core/src/world';
import { SMITH_BANK } from '../bank-artisan/catalog';
import { DHIDE_TIERS, NEEDLE, SHOP_COINS, THREAD, THREAD_MAKES, runBlackDhideSetsSession } from '../bank-artisan/crafting-production';
import { shopStockChanceFor } from '../../../core/src/shop-seen';
import {
    HAMMER,
    SMITHING_INTERFACE,
    VARROCK_WEST_NORTH_ANVIL,
    VARROCK_WEST_NORTH_ANVIL_STAND,
    pickNearestAnvilLoc,
    runSmeltBatch,
    runSmithBatch,
    smithRecipe,
} from '../bank-artisan/smithing';
import { KNIFE, NORMAL_LOGS } from '../gather/knife-reset';
import { ESSENCE_SITES, type EssenceSite, runEssenceGatherer } from '../gather/mining';
import { MINING_PICKAXES_DESC, WOODCUTTING_AXES_DESC } from '../gather/tools';
import { NORTH_BANK } from '../logistics/trade-helpers';
import { ESSENCE, nearestBankForAltar } from '../runecraft/altars';
import { RUNE_BANK_XP_RATE, runRuneBankCraft } from '../runecraft/bank-craft';
import { AL_KHARID_BANK_TILE, craftAlKharidDuelingToCastleWars } from '../runecraft/strict-fire';
import { isStopFilePresent } from '../stop';
import { ELEMENTAL_STAFF_RUNES, bestElementalStaffForRunes, readSkillLevels } from './gear';
import { AIR, BODY, COINS, EARTH, MIND, SPLASH_SITES, WATER, runSplash, selectSplashPriorityRunes, splashPlan } from './magic';
import { equipBatchFastOrBot, withdrawFastOrBot } from './tick-combat';
import type { CombatSession } from './types';
import { levelForXp, xpForLevel } from './xp';
import { countById } from '../../../core/src/inventory-count';

export const SPLASH_STAFF_IDS = [1385, 1399, 1407] as const;
export const STAFF_OF_FIRE_ID = 1387;
export const FIRE_RUNE_ID = 554;
export const NATURE_RUNE_ID = 561;
export const IRON_PLATEBODY_ID = 1115;
export const IRON_PLATEBODY_NOTE_ID = 1116;
export const IRON_BAR_ID = 2351;
export const IRON_ORE_ID = 440;
export const BLUE_DHIDE_ID = 1751;
export const BLUE_VAMBRACES_ID = 2487;

// -65 magic attack threshold: Staff of earth (1385, +10), Iron helm/body/legs/kite (-21/-30/-6/-8 = -65),
// and Blue d'hide vambraces (-10) = -65 net magic attack bonus.
export const SPLASH_IRON_ARMOR = [
    { id: 1153, name: 'Iron full helm', smithLevel: 22, bars: 2 },
    { id: 1191, name: 'Iron kiteshield', smithLevel: 26, bars: 3 },
    { id: 1067, name: 'Iron platelegs', smithLevel: 31, bars: 3 },
    { id: 1115, name: 'Iron platebody', smithLevel: 33, bars: 5 },
] as const;

export const SPLASH_ARMOR_IDS = [
    ...SPLASH_IRON_ARMOR.map(a => a.id),
    BLUE_VAMBRACES_ID,
] as const;

export const BLUE_LEATHER_ID = DHIDE_TIERS.blue.leather;
export const BLUE_VAMBRACES_CRAFT_LEVEL = DHIDE_TIERS.blue.pieces.find(p => p.product === BLUE_VAMBRACES_ID)?.level ?? 66;
// The vambraces leg (runBlackDhideSetsSession) buys thread until it holds one more than the pieces use.
export const VAMBRACES_THREAD_NEED = Math.ceil(1 / THREAD_MAKES) + 1;
export const DOMMIK_SHOP = 'dommiks-crafting-store';
// The thread shop the vambraces leg tries when Dommik's shelf is empty (crafting-production.ts CRAFT_SUPPLY_SHOPS).
export const VARROCK_FANCY_DRESS_SHOP = 'fancy-clothes-store';
// The window of shop opens that can mark a Dommik shelf as empty (core/src/shop-seen.ts records).
export const DOMMIK_SEEN_WINDOW_MS = 7 * 24 * 3_600_000;

// The vambraces leg costs more than it saves below this many casts left. The Al Kharid detour costs about 550 ticks
// (estimate); the vambraces raise the fence rate from a mean 71.1 to 107.5 XP a tick (research/smith-magic-strict.md
// splash table), which saves 725 / 71.1 - 725 / 107.5 = 3.45 ticks a Curse.
export const VAMBRACES_LEG_DETOUR_TICKS = 550;
export const VAMBRACES_SAVED_TICKS_PER_CAST = 725 / 71.1 - 725 / 107.5;
export const VAMBRACES_LEG_MIN_CASTS = Math.ceil(VAMBRACES_LEG_DETOUR_TICKS / VAMBRACES_SAVED_TICKS_PER_CAST);

export type VambracesLegBlock = 'owned' | 'failed-earlier' | 'crafting-level' | 'no-hide' | 'no-thread' | 'no-needle' | 'coins';

/**
 * Why the Al Kharid vambraces leg cannot make its item, or null when it can. The leg walks to Al Kharid, tans one blue
 * hide at Ellis, buys a missing needle at Dommik and missing thread at Dommik or the Varrock fancy dress shop, and
 * crafts at the bank. It goes only when each input is owned or on a shelf that is not known to be empty, and the
 * account holds the coins. `threadShelfEmpty` is true only when every thread shop of the leg is known empty.
 */
export function vambracesLegBlock(o: {
    owned: number;
    failedEarlier: boolean;
    craftLevel: number;
    hides: number;
    leather: number;
    thread: number;
    needle: number;
    coins: number;
    threadShelfEmpty: boolean;
    needleShelfEmpty: boolean;
}): VambracesLegBlock | null {
    if (o.owned >= 1) return 'owned';
    if (o.failedEarlier) return 'failed-earlier';
    if (o.craftLevel < BLUE_VAMBRACES_CRAFT_LEVEL) return 'crafting-level';
    if (o.hides + o.leather < 1) return 'no-hide';
    const buyThread = o.thread < VAMBRACES_THREAD_NEED;
    const buyNeedle = o.needle < 1;
    if (buyThread && o.threadShelfEmpty) return 'no-thread';
    if (buyNeedle && o.needleShelfEmpty) return 'no-needle';
    const tanCoins = o.leather >= 1 ? 0 : DHIDE_TIERS.blue.tanCost;
    if (o.coins < tanCoins + (buyThread || buyNeedle ? SHOP_COINS : 0)) return 'coins';
    return null;
}

export type OwnRuneCursePhase = {
    altar: 'air' | 'mind' | 'water' | 'body';
    essence: number;
    targetLevel?: number;
};

export interface OwnRuneCursePlan {
    casts: number;
    bodyNeeded: number;
    waterNeeded: number;
    mindNeeded: number;
    airNeeded: number;
    bodyShort: number;
    waterShort: number;
    mindShort: number;
    airShort: number;
    phases: OwnRuneCursePhase[];
    totalEssenceNeeded: number;
    mineNeeded: number;
    site: EssenceSite;
}

export function planOwnRuneCurseEssence(opts: {
    magicXp: number;
    targetLevel: number;
    rcXp: number;
    ownedBody: number;
    ownedWater: number;
    ownedMind?: number;
    ownedAir?: number;
    ownedEssence: number;
    magicLevel?: number;
    xpRate?: number;
    unarmored?: boolean;
    /** Apply the unarmored margin also when the runes held cover the Curse casts (a craft trip is due anyway). */
    forceMargin?: boolean;
    siteOverride?: EssenceSite;
}): OwnRuneCursePlan {
    const rate = opts.xpRate ?? RUNE_BANK_XP_RATE;
    const targetLevel = Math.min(99, Math.max(2, opts.targetLevel));
    const magicLevel = opts.magicLevel ?? levelForXp(opts.magicXp);
    const sp = splashPlan(opts.magicXp, targetLevel, new Set([EARTH]));
    const rawBodyNeeded = sp.runes[BODY] ?? 0;
    const rawWaterNeeded = sp.runes[WATER] ?? 0;
    // Without -65 armor, Curse can land and fall back to Weaken/Confuse (3 water + 1 body, lower XP). The margin for
    // that mix applies only when a craft trip is needed anyway: runes that cover the Curse casts start no trip.
    const curseCovered = opts.ownedBody >= rawBodyNeeded && opts.ownedWater >= rawWaterNeeded;
    const margin = !!opts.unarmored && (!curseCovered || !!opts.forceMargin);
    const bodyNeeded = margin ? Math.ceil(rawBodyNeeded * 1.25) : rawBodyNeeded;
    const waterNeeded = margin ? Math.ceil(Math.max(rawWaterNeeded, bodyNeeded * 2.6)) : rawWaterNeeded;
    const mindNeeded = sp.runes[MIND] ?? 0;
    const airNeeded = sp.runes[AIR] ?? 0;

    const bodyShort = Math.max(0, bodyNeeded - Math.max(0, opts.ownedBody));
    const waterShort = Math.max(0, waterNeeded - Math.max(0, opts.ownedWater));
    const mindShort = Math.max(0, mindNeeded - Math.max(0, opts.ownedMind ?? 0));
    const airShort = Math.max(0, airNeeded - Math.max(0, opts.ownedAir ?? 0));

    let curRcXp = opts.rcXp;
    const phases: OwnRuneCursePhase[] = [];

    const airMult = () => Math.floor(levelForXp(curRcXp) / 11) + 1;
    const airForRunes = airShort > 0 ? Math.ceil(airShort / airMult()) : 0;
    const airForRc5 = (waterShort > 0 || bodyShort > 0) && curRcXp < xpForLevel(5)
        ? Math.ceil((xpForLevel(5) - curRcXp) / (5 * rate))
        : 0;
    const airEss = Math.max(airForRunes, airForRc5);
    if (airEss > 0) {
        phases.push({ altar: 'air', essence: airEss, ...(curRcXp < xpForLevel(5) && airEss === airForRc5 ? { targetLevel: 5 } : {}) });
        curRcXp += airEss * 5 * rate;
    }

    if (mindShort > 0) {
        const mindMult = Math.floor(levelForXp(curRcXp) / 14) + 1;
        const mindEss = Math.ceil(mindShort / mindMult);
        phases.push({ altar: 'mind', essence: mindEss });
        curRcXp += mindEss * 5.5 * rate;
    }

    const addCraftedRunes = (altar: 'water' | 'body', runesNeeded: number, stopAtRcLevel?: number): number => {
        let rem = runesNeeded;
        let usedEss = 0;
        const xpEach = (altar === 'water' ? 6 : 7.5) * rate;
        const step = altar === 'water' ? 19 : 46;
        while (rem > 0 && (!stopAtRcLevel || levelForXp(curRcXp) < stopAtRcLevel)) {
            const lvl = levelForXp(curRcXp);
            const mult = Math.floor(lvl / step) + 1;
            // runRuneBankCraft crafts a full 27-essence trip at the trip's starting RC multiplier.
            const batch = Math.min(27, Math.ceil(rem / mult));
            usedEss += batch;
            curRcXp += batch * xpEach;
            rem -= batch * mult;
        }
        if (usedEss > 0) phases.push({ altar, essence: usedEss });
        return Math.max(0, rem);
    };

    // Stage Water until RC 46 first so Body gets 2x at 46+, which pushes RC past 57 (4x Water) for any remainder.
    let waterRem = waterShort;
    if (waterRem > 0 && bodyShort > 0 && levelForXp(curRcXp) < 46) {
        waterRem = addCraftedRunes('water', waterRem, 46);
    }
    if (bodyShort > 0) {
        // The Body altar needs Runecraft 20; owned Water or a short Water stage can leave the plan below it.
        if (curRcXp < xpForLevel(20)) {
            const trainEss = Math.ceil((xpForLevel(20) - curRcXp) / (6 * rate));
            phases.push({ altar: 'water', essence: trainEss, targetLevel: 20 });
            curRcXp += trainEss * 6 * rate;
        }
        addCraftedRunes('body', bodyShort);
    }
    if (waterRem > 0) {
        addCraftedRunes('water', waterRem);
    }

    const totalEssenceNeeded = phases.reduce((n, p) => n + p.essence, 0);
    const mineNeeded = Math.max(0, totalEssenceNeeded - Math.max(0, opts.ownedEssence));
    const site: EssenceSite = opts.siteOverride ?? (magicLevel >= ESSENCE_SITES.distentor.minMagic ? 'distentor' : 'aubury');

    return {
        casts: sp.casts,
        bodyNeeded,
        waterNeeded,
        mindNeeded,
        airNeeded,
        bodyShort,
        waterShort,
        mindShort,
        airShort,
        phases,
        totalEssenceNeeded,
        mineNeeded,
        site,
    };
}

export interface OwnRuneCurseDeps {
    gatherEssence?: typeof runEssenceGatherer;
    craftBank?: (
        s: Session,
        target?: number,
        options?: Parameters<typeof runRuneBankCraft>[2],
    ) => Promise<{ ok: boolean; level: number; consumed: number; crafted: number; trips: number; xp?: number | null; failure?: string }>;
    splash?: typeof runSplash;
    smeltBatch?: typeof runSmeltBatch;
    smithBatch?: typeof runSmithBatch;
    craftDhide?: typeof runBlackDhideSetsSession;
    /** True when the shop's recorded opens show the item out of stock (core/src/shop-seen.ts). */
    shelfEmpty?: (shop: string, itemId: number) => boolean;
    travel?: (s: Session, to: Tile) => Promise<{ ok: boolean; detail?: string }>;
    getWorld?: typeof defaultGetWorld;
    accountOf?: typeof defaultAccountOf;
}

export interface OwnRuneCurseOptions {
    target?: number;
    cap?: number;
    site?: EssenceSite;
    xpRate?: number;
    stop?: () => boolean;
    deps?: OwnRuneCurseDeps;
}

function cheb(a: { worldX: number; worldZ: number; level: number }, b: { x: number; z: number; level?: number }): number {
    if (a.level !== (b.level ?? 0)) return Infinity;
    return Math.max(Math.abs(a.worldX - b.x), Math.abs(a.worldZ - b.z));
}

function nearestKnownBank(p: { worldX: number; worldZ: number; level: number } | null | undefined): Tile | undefined {
    if (!p || p.level !== 0) return undefined;
    let best: Tile | undefined;
    let bestDist = Infinity;
    for (const b of knownBanks()) {
        if (b.level !== 0) continue;
        const d = Math.max(Math.abs(p.worldX - b.x), Math.abs(p.worldZ - b.z));
        if (d < bestDist) {
            bestDist = d;
            best = { x: b.x, z: b.z, level: 0 };
        }
    }
    return best;
}

export async function runOwnRuneCurse(s: CombatSession, options: OwnRuneCurseOptions = {}) {
    const targetLevel = Math.min(99, Math.max(2, options.target ?? 66));
    const cap = options.cap ?? 60000;
    if (!Number.isSafeInteger(cap) || cap < 1) throw Error('invalid magic-own-curse tick cap');

    const deps = options.deps ?? {};
    const gather = deps.gatherEssence ?? runEssenceGatherer;
    const craft = deps.craftBank ?? runRuneBankCraft;
    const doSplash = deps.splash ?? runSplash;
    const doSmelt = deps.smeltBatch ?? runSmeltBatch;
    const doSmith = deps.smithBatch ?? runSmithBatch;
    const doDhide = deps.craftDhide ?? runBlackDhideSetsSession;
    const getWorldFn = deps.getWorld ?? defaultGetWorld;
    const accountOfFn = deps.accountOf ?? defaultAccountOf;
    const travel = deps.travel ?? (async (sess: CombatSession, to: Tile) => goTo(sess as Session, await getWorldFn(), to, accountOfFn(sess)));

    const start = s.tick();
    const initialLife = s.sdk.getState()?.player;
    let ended = false;
    void s.ended.then(() => { ended = true; });
    const stopReason = () => sessionDied(initialLife, s.sdk.getState()?.player)
        ? 'died'
        : ended
            ? 'session-ended'
            : options.stop?.()
                ? 'operator'
                : isStopFilePresent(s.name)
                    ? 'stop-file'
                    : s.tick() - start >= cap
                        ? 'tick-cap'
                        : undefined;
    const stop = () => stopReason() !== undefined;
    const check = (stage: string) => {
        const why = stopReason();
        if (why) throw Error(`magic-own-curse stopped at ${stage}: ${why}`);
    };
    const remainingCap = () => Math.max(1, cap - (s.tick() - start));

    const pos = () => s.sdk.getState()?.player;
    const inv = () => s.sdk.getInventory();
    const eq = () => s.sdk.getEquipment?.() ?? s.sdk.getState()?.equipment ?? [];
    const magicLevel = () => s.sdk.getSkill('Magic')?.baseLevel ?? 1;
    const magicXp = () => s.sdk.getSkillXp('Magic') ?? 0;
    const rcLevel = () => s.sdk.getSkill('Runecraft')?.baseLevel ?? 1;
    const rcXp = () => s.sdk.getSkillXp('Runecraft') ?? 0;
    const smithLevel = () => s.sdk.getSkill('Smithing')?.baseLevel ?? 1;
    const craftLevel = () => s.sdk.getSkill('Crafting')?.baseLevel ?? 1;
    const invCount = (id: number) => countById(inv(), id);
    const eqCount = (id: number) => countById(eq(), id);
    let lastKnownBankItems: readonly { id: number; count: number }[] = s.bankObservation?.()?.items ?? [];
    const bankItemsNow = () => {
        const cur = s.bankObservation?.()?.items;
        if (cur) lastKnownBankItems = cur;
        return cur ?? lastKnownBankItems;
    };
    const offBankWatch = s.onTick(() => {
        const cur = s.bankObservation?.()?.items;
        if (cur) lastKnownBankItems = cur;
    });
    const bankCount = (id: number) => countById(bankItemsNow(), id);
    const totalOwned = (id: number) => invCount(id) + eqCount(id) + bankCount(id);
    const shelfEmpty = deps.shelfEmpty ?? ((shop: string, itemId: number) => {
        try {
            return shopStockChanceFor(s.name, shop, itemId, { windowMs: DOMMIK_SEEN_WINDOW_MS }).knownEmpty;
        } catch {
            return false;
        }
    });
    // A splash armour leg that did not make its item is not tried again in a later round: each try costs the walk.
    const failedPrepLegs = new Set<string>();
    const vambracesBlock = () => vambracesLegBlock({
        owned: totalOwned(BLUE_VAMBRACES_ID),
        failedEarlier: failedPrepLegs.has('vambraces'),
        craftLevel: craftLevel(),
        hides: totalOwned(BLUE_DHIDE_ID),
        leather: totalOwned(BLUE_LEATHER_ID),
        thread: totalOwned(THREAD),
        needle: totalOwned(NEEDLE),
        coins: totalOwned(COINS),
        threadShelfEmpty: shelfEmpty(DOMMIK_SHOP, THREAD) && shelfEmpty(VARROCK_FANCY_DRESS_SHOP, THREAD),
        needleShelfEmpty: shelfEmpty(DOMMIK_SHOP, NEEDLE),
    });
    const prepLine = (round: number, leg: string, result: 'made' | 'failed' | 'skipped', ticks: number, detail?: string) =>
        console.log('OWN_CURSE_PREP ' + JSON.stringify({ round, leg, result, ticks, ...(detail ? { detail } : {}) }));
    const runPrepLeg = async (round: number, leg: string, made: () => boolean, run: () => Promise<string | undefined>) => {
        if (failedPrepLegs.has(leg)) {
            prepLine(round, leg, 'skipped', 0, 'failed-earlier');
            return false;
        }
        const t0 = s.tick();
        let detail: string | undefined;
        try {
            detail = await run();
        } catch (e) {
            detail = e instanceof Error ? e.message : String(e);
        }
        const ok = made();
        if (!ok) failedPrepLegs.add(leg);
        prepLine(round, leg, ok ? 'made' : 'failed', s.tick() - t0, ok ? undefined : detail);
        return ok;
    };

    const openBankChecked = async (stage: string) => {
        check(stage);
        if (s.sdk.getState()?.bank?.isOpen && s.bankObservation?.()) {
            bankItemsNow();
            return;
        }
        const gen = s.bankObservation?.()?.generation ?? 0;
        const r = await s.bot.openBank();
        if (!r.success || !(await waitUntil(s, () => stop() || (!!s.sdk.getState()?.bank?.isOpen && (s.bankObservation?.()?.generation ?? 0) > gen), { timeoutTicks: 15 }))) {
            throw Error(`bank observation unavailable at ${stage}`);
        }
        bankItemsNow();
        check(stage);
    };

    const depositAll = async (stage: string) => {
        if (!inv().length) return;
        await openBankChecked(stage);
        for (const item of [...inv()]) {
            if (!inv().some(i => i.id === item.id)) continue;
            await depositObserved(s as Session, item);
            check(stage);
        }
    };

    const unequipAll = async (stage: string) => {
        for (const item of [...eq()]) {
            if (!item?.id) continue;
            await s.bot.unequipItem(item).catch(() => undefined);
            check(stage);
        }
    };

    if (magicLevel() >= targetLevel) {
        return {
            ok: true,
            level: magicLevel(),
            gained: 0,
            xp: 0,
            mined: 0,
            casts: 0,
            ticks: 0,
            stop: 'already-at-target',
        };
    }

    const startXp = magicXp();
    const startLvl = magicLevel();
    let totalMined = 0;
    let totalCasts = 0;

    try {
    if (!s.bankObservation?.()) {
        const near = nearestKnownBank(pos());
        const targetBank = near && pos() && cheb(pos()!, near) <= 30 ? near : ESSENCE_SITES[magicLevel() >= 66 ? 'distentor' : 'aubury'].bank;
        if (pos() && cheb(pos()!, targetBank) > 12) {
            const tr = await travel(s, { x: targetBank.x, z: targetBank.z, level: 0 });
            if (!tr.ok) throw Error(`route refusal initial bank: ${tr.detail ?? 'walk failed'}`);
        }
        await openBankChecked('initial-observe');
        await s.bot.closeBank();
    }

    // Consume owned Nature runes on surplus banked Iron platebodies (325 XP/t vs 145 XP/t Curse + RC overhead).
    if (magicLevel() >= 55 && magicLevel() < targetLevel && typeof s.direct === 'function' && !stop()) {
        const xpRate = options.xpRate ?? RUNE_BANK_XP_RATE;
        const maxByXp = Math.ceil((xpForLevel(targetLevel) - magicXp()) / (65 * xpRate));
        const naturesAvail = bankCount(NATURE_RUNE_ID) + invCount(NATURE_RUNE_ID);
        const plateAvail = Math.max(0, bankCount(IRON_PLATEBODY_ID) - 1);
        const hasFireStaff = totalOwned(STAFF_OF_FIRE_ID) > 0;
        const maxByFire = hasFireStaff ? Infinity : Math.floor(totalOwned(FIRE_RUNE_ID) / 5);
        const alchTarget = Math.min(naturesAvail, plateAvail, maxByXp, maxByFire);
        if (alchTarget >= 1) {
            const near = nearestKnownBank(pos());
            if (near && pos() && cheb(pos()!, near) > 12) {
                const tr = await travel(s, near);
                if (!tr.ok) throw Error(`route refusal pre-alch bank: ${tr.detail ?? 'walk failed'}`);
            }
            if (hasFireStaff && eqCount(STAFF_OF_FIRE_ID) < 1 && eq().length > 0) {
                await unequipAll('pre-alch-unequip');
            }
            if (inv().length > 0) await depositAll('pre-alch-deposit');
            await openBankChecked('pre-alch-withdraw');
            if (hasFireStaff && eqCount(STAFF_OF_FIRE_ID) < 1 && invCount(STAFF_OF_FIRE_ID) < 1) {
                await withdrawFastOrBot(s, [{ id: STAFF_OF_FIRE_ID, amount: 1 }], { timeoutTicks: 8 });
            } else if (!hasFireStaff && invCount(FIRE_RUNE_ID) < alchTarget * 5) {
                const needFire = Math.min(bankCount(FIRE_RUNE_ID), alchTarget * 5 - invCount(FIRE_RUNE_ID));
                if (needFire > 0) await withdrawFastOrBot(s, [{ id: FIRE_RUNE_ID, amount: needFire }], { timeoutTicks: 8 });
            }
            if (invCount(NATURE_RUNE_ID) < alchTarget) {
                const needNat = Math.min(bankCount(NATURE_RUNE_ID), alchTarget - invCount(NATURE_RUNE_ID));
                if (needNat > 0) await withdrawFastOrBot(s, [{ id: NATURE_RUNE_ID, amount: needNat }], { timeoutTicks: 8 });
            }
            const plateRow = (s.sdk.getState()?.bank?.items ?? []).find(i => i.id === IRON_PLATEBODY_ID) ?? (bankCount(IRON_PLATEBODY_ID) > 0 ? IRON_PLATEBODY_ID : undefined);
            if (plateRow !== undefined) {
                const wd = await s.bot.withdrawItem(plateRow, alchTarget, { asNote: true });
                if (wd.success) {
                    await waitUntil(s, () => stop() || invCount(IRON_PLATEBODY_NOTE_ID) > 0 || invCount(IRON_PLATEBODY_ID) > 0, { timeoutTicks: 10 });
                }
            }
            await s.bot.closeBank();
            if (invCount(STAFF_OF_FIRE_ID) > 0 && eqCount(STAFF_OF_FIRE_ID) < 1) {
                await equipBatchFastOrBot(s, [STAFF_OF_FIRE_ID], { timeoutTicks: 8, stop });
            }
            const highAlchComp = componentId('magic:highlvl_alchemy');
            for (let i = 0; i < alchTarget && magicLevel() < targetLevel && !stop(); i++) {
                const alchItem = inv().find(x => x.id === IRON_PLATEBODY_NOTE_ID || x.id === IRON_PLATEBODY_ID);
                if (!alchItem || invCount(NATURE_RUNE_ID) < 1 || (eqCount(STAFF_OF_FIRE_ID) < 1 && invCount(FIRE_RUNE_ID) < 5)) break;
                if (s.sdk.getState()?.dialog?.isOpen || s.sdk.getState()?.modalOpen) {
                    await s.direct({ type: 'closeModal', reason: 'SDK' });
                }
                const castTick = s.tick();
                const xpBefore = magicXp();
                const natBefore = invCount(NATURE_RUNE_ID);
                const reply = (await s.direct({ type: 'spellOnItem', slot: alchItem.slot, spellComponent: highAlchComp, reason: 'SDK' })) as { success?: boolean } | undefined;
                if (reply?.success === false) break;
                // highlvl_alchemy sets p_delay(3), clearing 5 ticks after cast; animId can revert earlier.
                await waitUntil(
                    s,
                    () =>
                        stop()
                        || ((magicXp() > xpBefore || invCount(NATURE_RUNE_ID) < natBefore)
                            && s.tick() - castTick >= 5
                            && (pos()?.animId ?? -1) === -1),
                    { timeoutTicks: 10 },
                );
                if (magicXp() > xpBefore) totalCasts++;
                else break;
            }
            await unequipAll('post-alch-unequip');
            if (inv().length > 0) {
                await depositAll('post-alch-deposit');
                await s.bot.closeBank();
            } else if (s.sdk.getState()?.bank?.isOpen) {
                await s.bot.closeBank();
            }
        }
    }

    const splashArmorHeld = () => SPLASH_ARMOR_IDS.every(id => totalOwned(id) >= 1);
    const craftPhases = async (phases: readonly OwnRuneCursePhase[]) => {
        for (const phase of phases) {
            if (stop()) break;
            if (phase.targetLevel && rcLevel() >= phase.targetLevel) continue;
            const bankTile = nearestBankForAltar(phase.altar);
            if (pos() && cheb(pos()!, bankTile) > 80) {
                const tr = await travel(s, bankTile);
                if (!tr.ok) throw Error(`route refusal ${phase.altar} bank: ${tr.detail ?? 'walk failed'}`);
            }
            const craftRes = await craft(s as Session, phase.targetLevel ?? 99, {
                altar: phase.altar,
                essenceTarget: phase.essence,
                cap: remainingCap(),
                stop,
                deps: { getWorld: getWorldFn, accountOf: accountOfFn },
            });
            if (!craftRes.ok && (!phase.targetLevel || rcLevel() < phase.targetLevel)) {
                throw Error('failure' in craftRes && craftRes.failure ? String(craftRes.failure) : `own-curse ${phase.altar} craft failed`);
            }
        }
    };

    for (let round = 0; round < 6 && magicLevel() < targetLevel && !stop(); round++) {
        const missingIronBarsNeeded = SPLASH_IRON_ARMOR
            .filter(p => totalOwned(p.id) < 1)
            .reduce((n, p) => (smithLevel() >= p.smithLevel ? n + p.bars : Infinity), 0);
        const availIronBars = totalOwned(IRON_BAR_ID) + (smithLevel() >= 15 ? Math.floor(totalOwned(IRON_ORE_ID) * 0.45) : 0);
        const vambLegGoes = splashPlan(magicXp(), targetLevel, new Set([EARTH])).casts >= VAMBRACES_LEG_MIN_CASTS;
        // Runes are crafted for the armour that the prep legs of this round are expected to make.
        const hasFullSplashArmor =
            missingIronBarsNeeded <= availIronBars &&
            (missingIronBarsNeeded === 0 || !failedPrepLegs.has('smith-iron')) &&
            (totalOwned(BLUE_VAMBRACES_ID) >= 1 || (vambLegGoes && vambracesBlock() === null));
        const planFor = (unarmored: boolean, forceMargin = false) => planOwnRuneCurseEssence({
            magicXp: magicXp(),
            targetLevel,
            rcXp: rcXp(),
            ownedBody: totalOwned(BODY),
            ownedWater: totalOwned(WATER),
            ownedMind: totalOwned(MIND),
            ownedAir: totalOwned(AIR),
            ownedEssence: invCount(ESSENCE) + bankCount(ESSENCE),
            magicLevel: magicLevel(),
            xpRate: options.xpRate,
            unarmored,
            forceMargin,
            siteOverride: options.site,
        });
        const plan = planFor(!hasFullSplashArmor);
        // Essence is mined for the armour held. When a prep leg must still make a piece, the mine trip also covers
        // the unarmored margin: a failed leg then costs an altar trip (craftArmorShortfall), not a return to the
        // essence mine. Essence that a made piece leaves spare stays banked for the Runecraft rows.
        const mineUnarmored = hasFullSplashArmor && !splashArmorHeld() && plan.mineNeeded > 0;
        const mineNeeded = mineUnarmored ? Math.max(plan.mineNeeded, planFor(true).mineNeeded) : plan.mineNeeded;
        console.log('OWN_CURSE_PLAN ' + JSON.stringify({ round, magicLevel: magicLevel(), rcLevel: rcLevel(), unarmored: !hasFullSplashArmor, mineUnarmored, ...plan, mineNeeded }));

        if (mineNeeded > 0) {
            const weapon = eq().find(e => e.slot === 3);
            if (weapon && !(MINING_PICKAXES_DESC as readonly number[]).includes(weapon.id)) {
                await s.bot.unequipItem(weapon).catch(() => undefined);
            }
            const essSiteBank = ESSENCE_SITES[plan.site].bank;
            const essBank: Tile = { x: essSiteBank.x, z: essSiteBank.z, level: 0 };
            const crossRegion = !!(pos() && cheb(pos()!, essBank) > 80);
            if (inv().length > 0 || (crossRegion && invCount(COINS) < 60 && bankCount(COINS) >= 60)) {
                const near = nearestKnownBank(pos());
                if (near && pos() && cheb(pos()!, near) > 12) {
                    const tr = await travel(s, near);
                    if (!tr.ok) throw Error(`route refusal pre-mine bank: ${tr.detail ?? 'walk failed'}`);
                }
                if (inv().length > 0) await depositAll('pre-mine-deposit');
                if (crossRegion && invCount(COINS) < 60 && bankCount(COINS) >= 60) {
                    const wantCoins = Math.min(bankCount(COINS), 100 - invCount(COINS));
                    if (wantCoins > 0) await withdrawFastOrBot(s, [{ id: COINS, amount: wantCoins }], { timeoutTicks: 8 });
                }
            }
            if (pos() && cheb(pos()!, essBank) > 20) {
                const tr = await walkFromBank<{ ok: boolean; detail?: string }>(s, () => travel(s, essBank));
                if (!tr.ok) throw Error(`route refusal essence bank (${plan.site}): ${tr.detail ?? 'walk failed'}`);
            }
            if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();

            const bestOwnedPick = (MINING_PICKAXES_DESC as readonly number[]).find(id => totalOwned(id) > 0);
            const useKnifeCap =
                typeof s.direct === 'function' &&
                bestOwnedPick !== undefined &&
                bestOwnedPick !== MINING_PICKAXES_DESC[0] &&
                totalOwned(KNIFE) > 0 &&
                (totalOwned(NORMAL_LOGS) > 0 || (WOODCUTTING_AXES_DESC as readonly number[]).some(id => totalOwned(id) > 0));
            const perTrip = useKnifeCap ? 26 : 28;
            let essBanked = 0;
            let failStreak = 0;
            while (essBanked < mineNeeded && !stop()) {
                const rem = mineNeeded - essBanked;
                const fullTrips = Math.floor(rem / perTrip);
                const maxTrips = Math.max(1, fullTrips);
                const bankAt = fullTrips > 0 ? perTrip : rem;
                const res = await gather(s as Session, {
                    cap: Math.min(remainingCap(), maxTrips * 400 + 1000),
                    bankAt,
                    maxTrips,
                    allowShopUpgrade: false,
                    site: plan.site,
                    stop,
                });
                totalMined += res.totalMined;
                essBanked += res.totalBanked;
                if (res.ok && res.totalBanked > 0) {
                    failStreak = 0;
                    continue;
                }
                failStreak++;
                if (failStreak >= 5 || !res.failure || /Quest required|Magic \d+ required|no eligible owned native pickaxe/i.test(res.failure)) {
                    throw Error(res.failure || `own-curse essence gather failed (${failStreak}x)`);
                }
            }

            if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
            await unequipAll('post-mine-unequip');
            if (inv().length > 0) {
                if (pos() && cheb(pos()!, essBank) > 12) {
                    const tr = await travel(s, essBank);
                    if (!tr.ok) throw Error(`route refusal post-mine bank: ${tr.detail ?? 'walk failed'}`);
                }
                await depositAll('post-mine-deposit');
                await s.bot.closeBank();
            }
        }

        await craftPhases(plan.phases);

        // Prepare -65 splash armor when materials/levels exist (before walking to Ardougne cow fence).
        const missingIron = SPLASH_IRON_ARMOR.filter(p => totalOwned(p.id) < 1 && smithLevel() >= p.smithLevel);
        const needBars = missingIron.reduce((n, p) => n + p.bars, 0);
        if (needBars > totalOwned(IRON_BAR_ID) && smithLevel() >= 15 && totalOwned(IRON_ORE_ID) > 0 && !stop()) {
            const barsBefore = totalOwned(IRON_BAR_ID);
            await runPrepLeg(round, 'smelt-iron', () => totalOwned(IRON_BAR_ID) > barsBefore, async () => {
                let detail: string | undefined;
                for (let attempt = 0; attempt < 4 && totalOwned(IRON_BAR_ID) < needBars && totalOwned(IRON_ORE_ID) > 0 && !stop(); attempt++) {
                    const oreNow = totalOwned(IRON_ORE_ID);
                    const maxMake = Math.min(oreNow, Math.max(1, Math.ceil((needBars - totalOwned(IRON_BAR_ID)) * 2.2)));
                    const r = await doSmelt(s as Session, {
                        bar: 'iron',
                        cap: remainingCap(),
                        maximum: maxMake,
                        reserve: 0,
                        mode: 'best-effort',
                        nearest: true,
                        stop,
                    }).catch((e: unknown) => ({ failure: e instanceof Error ? e.message : String(e) }));
                    const failure = (r as { failure?: unknown } | undefined)?.failure;
                    if (typeof failure === 'string' && failure) detail = failure;
                }
                return detail;
            });
        }
        const smithMissingIronSingleTrip = async (pieces: readonly (typeof SPLASH_IRON_ARMOR)[number][]): Promise<boolean> => {
            if (pieces.length < 2 || deps.smithBatch || !hasFastBankDirect(s as Session)) return false;
            const sess = s as Session;
            if (typeof sess.sdk.sendUseItemOnLoc !== 'function' || typeof sess.sdk.sendClickComponentWithOption !== 'function' || typeof s.direct !== 'function') {
                return false;
            }
            const totalBars = pieces.reduce((n, p) => n + p.bars, 0);
            if (totalOwned(HAMMER) < 1 || totalBars < 1 || totalBars > 27) return false;
            const varrockWest = { x: SMITH_BANK.x, z: SMITH_BANK.z, level: 0 };
            if (!pos() || cheb(pos()!, varrockWest) > 8) {
                const tr = await travel(s, varrockWest);
                if (!tr.ok || stop()) return false;
            }
            const opened = await ensureBankOpen(s as FastBankSession, {
                requireObservation: true,
                timeoutTicks: 15,
                stop,
                targetBank: varrockWest,
            });
            if (!opened.ok) await openBankChecked('smith-single-trip');
            const keepForSmith = new Set<number>([HAMMER, IRON_BAR_ID, ...SPLASH_ARMOR_IDS]);
            const extraIds = [...new Set(inv().filter(i => !keepForSmith.has(i.id)).map(i => i.id))];
            if (extraIds.length > 0) {
                await depositBatchFast(
                    sess,
                    extraIds.map(id => ({ id })),
                    (pred, timeout) => waitUntil(s, () => stop() || pred(), { timeoutTicks: timeout }),
                    { timeoutTicks: 10 },
                );
            }
            const needHammer = invCount(HAMMER) < 1;
            const needBars = Math.max(0, totalBars - invCount(IRON_BAR_ID));
            if ((needHammer && bankCount(HAMMER) < 1) || bankCount(IRON_BAR_ID) < needBars) {
                await s.bot.closeBank();
                return false;
            }
            const smithWithdraws = [
                ...(needHammer ? [{ id: HAMMER, amount: 1 }] : []),
                ...(needBars > 0 ? [{ id: IRON_BAR_ID, amount: needBars }] : []),
            ];
            if (smithWithdraws.length > 0) {
                await withdrawFastOrBot(s, smithWithdraws, { timeoutTicks: 8 });
            }
            await s.bot.closeBank();
            await waitUntil(s, () => stop() || !s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 6 });

            const ifaceOpen = () => !!sess.sdk.getState()?.interface?.isOpen && sess.sdk.getState()!.interface.interfaceId === SMITHING_INTERFACE;
            let smithDelayUntil = 0;
            for (const piece of pieces) {
                if (stop() || invCount(IRON_BAR_ID) < piece.bars || invCount(HAMMER) < 1) break;
                if (smithDelayUntil > s.tick()) {
                    await waitUntil(s, () => stop() || s.tick() >= smithDelayUntil, { timeoutTicks: 6 });
                }
                const dlg = sess.sdk.getDialog?.();
                if (dlg?.isOpen && !ifaceOpen() && typeof sess.sdk.sendClickDialog === 'function') {
                    const cont = dlg.options?.findIndex(v => /continue/i.test(v.text)) ?? -1;
                    if (cont >= 0) await sess.sdk.sendClickDialog(cont);
                }
                if (!ifaceOpen()) {
                    const anvil = pickNearestAnvilLoc(sess.sdk.getState()?.nearbyLocs, pos())
                        ?? sess.sdk.findNearbyLoc?.(/^anvil$/i)
                        ?? { id: 2783, x: VARROCK_WEST_NORTH_ANVIL.x, z: VARROCK_WEST_NORTH_ANVIL.z };
                    const bar = inv().find(i => i.id === IRON_BAR_ID);
                    if (!bar) break;
                    const hadDialog = Boolean(sess.sdk.getDialog?.()?.isOpen);
                    const sent = await sess.sdk.sendUseItemOnLoc(bar.slot, anvil.x, anvil.z, anvil.id);
                    if (sent?.success && directLocRouted(sent)) {
                        await waitUntil(s, () => stop() || ifaceOpen() || (!hadDialog && !!sess.sdk.getDialog?.()?.isOpen), { timeoutTicks: 20 });
                    }
                    if (!ifaceOpen() && !stop()) {
                        await travel(s, VARROCK_WEST_NORTH_ANVIL_STAND);
                        const bar2 = inv().find(i => i.id === IRON_BAR_ID);
                        const anvil2 = pickNearestAnvilLoc(sess.sdk.getState()?.nearbyLocs, pos()) ?? anvil;
                        if (bar2 && !stop()) {
                            await sess.sdk.sendUseItemOnLoc(bar2.slot, anvil2.x, anvil2.z, anvil2.id);
                            await waitUntil(s, () => stop() || ifaceOpen(), { timeoutTicks: 12 });
                        }
                    }
                    if (!ifaceOpen()) break;
                }
                const recipe = smithRecipe(piece.id);
                const beforeCount = invCount(piece.id);
                await sess.sdk.sendClickComponentWithOption(recipe.component, 1, recipe.slot);
                await waitUntil(s, () => stop() || invCount(piece.id) > beforeCount, { timeoutTicks: 8 });
                if (invCount(piece.id) > beforeCount) smithDelayUntil = s.tick() + 3;
            }
            if (sess.sdk.getDialog?.()?.isOpen || ifaceOpen()) {
                await s.direct({ type: 'closeModal', reason: 'SDK' }).catch(() => undefined);
            }
            return true;
        };

        const affordableIron: (typeof SPLASH_IRON_ARMOR)[number][] = [];
        let availBars = totalOwned(IRON_BAR_ID);
        for (const piece of missingIron) {
            if (availBars >= piece.bars) {
                affordableIron.push(piece);
                availBars -= piece.bars;
            }
        }
        if (affordableIron.length === 0) {
            prepLine(round, 'smith-iron', 'skipped', 0, missingIron.length ? 'no-bars' : 'owned');
        } else if (!stop()) {
            await runPrepLeg(round, 'smith-iron', () => affordableIron.every(p => totalOwned(p.id) >= 1), async () => {
                await smithMissingIronSingleTrip(affordableIron).catch(() => false);
                let detail: string | undefined;
                for (const piece of missingIron) {
                    if (stop()) break;
                    if (totalOwned(piece.id) >= 1) continue;
                    if (totalOwned(IRON_BAR_ID) < piece.bars) break;
                    const r = await doSmith(s as Session, {
                        product: piece.id,
                        cap: remainingCap(),
                        maximum: 1,
                        reserve: 0,
                        stop,
                    }).catch((e: unknown) => ({ failure: e instanceof Error ? e.message : String(e) }));
                    const failure = (r as { failure?: unknown } | undefined)?.failure;
                    if (typeof failure === 'string' && failure) detail = failure;
                }
                return detail;
            });
        }
        // The vambraces leg walks to Al Kharid: it goes only when it can make the item (vambracesLegBlock).
        const vambBlock = vambracesBlock() ?? (vambLegGoes ? null : 'few-casts');
        if (vambBlock) {
            prepLine(round, 'vambraces', 'skipped', 0, vambBlock);
        } else if (!stop()) {
            await runPrepLeg(round, 'vambraces', () => totalOwned(BLUE_VAMBRACES_ID) >= 1, async () => {
                const r = await doDhide(s as Session, ['TIER=blue', 'PIECE=vambraces', 'SETS=1'], {}, undefined, stop);
                return r.ok ? undefined : (r.failure ?? r.summary);
            });
        }

        // A prep leg that did not make its piece leaves the account unarmored: craft the unarmored margin from the
        // banked essence before the walk to Ardougne. With too little essence, the next round mines it.
        const armoredNow = splashArmorHeld();
        if (hasFullSplashArmor && !armoredNow && !stop()) {
            const shortfall = planFor(true, true);
            const craftNow = shortfall.phases.length > 0 && shortfall.mineNeeded === 0;
            console.log('OWN_CURSE_REPLAN ' + JSON.stringify({ round, unarmored: true, craft: craftNow, ...shortfall }));
            if (craftNow) await craftPhases(shortfall.phases);
        }

        // When already in Al Kharid, craft our Ring of dueling(8) & teleport to Castle Wars so we skip the long walk to Ardougne
        // and leave Ring of dueling(7) in bank for 70-rc-fire-yanille.
        if (!pos() || cheb(pos()!, AL_KHARID_BANK_TILE) > 20) {
            prepLine(round, 'dueling-ring', 'skipped', 0, 'not-in-al-kharid');
        } else if (!stop()) {
            let teleported = false;
            await runPrepLeg(round, 'dueling-ring', () => teleported, async () => {
                teleported = await craftAlKharidDuelingToCastleWars(s as Session, {
                    stop,
                    travel: (sess, to) => travel(sess as CombatSession, to),
                    maxRings: 1,
                    allowGoldMine: false,
                    storeExtrasAtCastleWars: false,
                    bankItems: bankItemsNow(),
                });
                return teleported ? undefined : 'no ring or no teleport';
            });
        }

        const preloadStaffAndRunes = !deps.splash;
        const ownedStaffRec = preloadStaffAndRunes
            ? bestElementalStaffForRunes(
                [...inv(), ...eq().filter(e => e.slot === 3), ...bankItemsNow()],
                readSkillLevels(n => s.sdk.getSkill(n)),
                [],
                selectSplashPriorityRunes(magicXp(), targetLevel),
            )
            : null;
        const preloadStaffId = ownedStaffRec?.id ?? eq().find(e => e.slot === 3)?.id;
        const preloadFreeRunes = preloadStaffId ? new Set<number>(ELEMENTAL_STAFF_RUNES[preloadStaffId] ?? []) : new Set<number>();
        const preloadPlan = preloadStaffAndRunes && preloadStaffId !== undefined
            ? splashPlan(magicXp(), targetLevel, preloadFreeRunes)
            : null;
        const preloadRuneIds = preloadPlan
            ? Object.entries(preloadPlan.runes).filter(([, n]) => n > 0).map(([id]) => Number(id))
            : [];
        const keepSplashIds = new Set<number>([
            ...SPLASH_ARMOR_IDS,
            ...(preloadStaffId !== undefined ? [preloadStaffId] : []),
            ...preloadRuneIds,
        ]);
        const runeTarget = (need: number) => (armoredNow ? need : Math.ceil(need * 1.4));
        const needsPreloadBank = Boolean(
            preloadPlan && (
                (preloadStaffId !== undefined && eqCount(preloadStaffId) < 1 && invCount(preloadStaffId) < 1 && bankCount(preloadStaffId) > 0)
                || preloadRuneIds.some(id => invCount(id) < runeTarget(preloadPlan.runes[id]!) && bankCount(id) > 0)
            ),
        );
        // Always inspect the live bank for splash armor/staff/runes when any slot is not worn (sub-workers close the bank after crafting).
        if ((SPLASH_ARMOR_IDS.some(id => eqCount(id) < 1 && invCount(id) < 1) || needsPreloadBank || inv().some(i => !keepSplashIds.has(i.id))) && !stop()) {
            const near = nearestKnownBank(pos()) ?? { x: NORTH_BANK.x, z: NORTH_BANK.z, level: 0 };
            if (pos() && cheb(pos()!, near) > 12) {
                const tr = await travel(s, near);
                if (!tr.ok) throw Error(`route refusal splash armor bank: ${tr.detail ?? 'walk failed'}`);
            }
            await openBankChecked('splash-armor-withdraw');
            const extraIds = [...new Set(inv().filter(i => !keepSplashIds.has(i.id)).map(i => i.id))];
            if (extraIds.length > 0) {
                if (hasFastBankDirect(s as Session)) {
                    await depositBatchFast(
                        s as Session,
                        extraIds.map(id => ({ id })),
                        (pred, timeout) => waitUntil(s, () => stop() || pred(), { timeoutTicks: timeout }),
                        { timeoutTicks: 10 },
                    );
                } else {
                    for (const item of [...inv()]) {
                        if (!keepSplashIds.has(item.id)) await depositObserved(s as Session, item);
                    }
                }
            }
            const armorToWithdraw = SPLASH_ARMOR_IDS.filter(id => eqCount(id) < 1 && invCount(id) < 1 && bankCount(id) > 0);
            const liveStaffRec = preloadStaffAndRunes
                ? bestElementalStaffForRunes(
                    [...inv(), ...eq().filter(e => e.slot === 3), ...bankItemsNow()],
                    readSkillLevels(n => s.sdk.getSkill(n)),
                    [],
                    selectSplashPriorityRunes(magicXp(), targetLevel),
                )
                : null;
            const liveStaffId = liveStaffRec?.id ?? eq().find(e => e.slot === 3)?.id;
            const livePlan = preloadStaffAndRunes && liveStaffId !== undefined
                ? splashPlan(magicXp(), targetLevel, new Set<number>(ELEMENTAL_STAFF_RUNES[liveStaffId] ?? []))
                : null;
            const splashWithdrawReqs: { id: number; amount: number }[] = armorToWithdraw.map(id => ({ id, amount: 1 }));
            if (liveStaffId !== undefined && eqCount(liveStaffId) < 1 && invCount(liveStaffId) < 1 && bankCount(liveStaffId) > 0) {
                splashWithdrawReqs.push({ id: liveStaffId, amount: 1 });
            }
            if (livePlan) {
                for (const [idStr, need] of Object.entries(livePlan.runes)) {
                    const id = Number(idStr);
                    const want = Math.min(Math.max(0, runeTarget(need) - invCount(id)), bankCount(id));
                    if (want > 0) splashWithdrawReqs.push({ id, amount: want });
                }
            }
            if (splashWithdrawReqs.length > 0) {
                await withdrawFastOrBot(s, splashWithdrawReqs, { timeoutTicks: 8 });
            }
            await s.bot.closeBank();
        }
        const gearToEquip = [
            ...SPLASH_ARMOR_IDS.filter(id => eqCount(id) < 1 && invCount(id) > 0),
            ...(preloadStaffAndRunes ? SPLASH_STAFF_IDS.filter(id => eqCount(id) < 1 && invCount(id) > 0).slice(0, 1) : []),
        ];
        if (gearToEquip.length > 0 && !stop()) {
            await equipBatchFastOrBot(s, gearToEquip, { timeoutTicks: 10, stop });
        }

        const staffOwned = SPLASH_STAFF_IDS.some(id => totalOwned(id) > 0);
        const splashRes = await doSplash(s, {
            target: targetLevel,
            cap: remainingCap(),
            stop,
            site: SPLASH_SITES.ardougne!,
            allowZaffShop: !staffOwned,
        });
        totalCasts += splashRes.casts;
        if (magicLevel() >= targetLevel) break;
        if (!splashRes.ok && splashRes.stop !== 'supplies') {
            throw Error(`own-curse splash stopped: ${splashRes.stop || 'incomplete'}`);
        }
    }
    } finally {
        offBankWatch();
    }

    const finalLevel = magicLevel();
    const ok = finalLevel >= targetLevel && !stop();
    const out = {
        ok,
        level: finalLevel,
        gained: finalLevel - startLvl,
        xp: magicXp() - startXp,
        mined: totalMined,
        casts: totalCasts,
        ticks: s.tick() - start,
        stop: stopReason() ?? (ok ? '' : 'incomplete'),
    };
    console.log('OWN_CURSE_RESULT ' + JSON.stringify(out));
    return out;
}

export async function runOwnRuneCurseCli(
    args: readonly string[],
    env: Record<string, string | undefined>,
) {
    let s: CombatSession | undefined;
    let stopped = false;
    try {
        const [account, targetArg, capArg] = args;
        const target = Number(targetArg ?? env.TARGET_LEVEL ?? 66);
        const cap = Number(capArg ?? env.CAP ?? 60000);
        if (!account || !Number.isSafeInteger(target) || target < 2 || target > 99) {
            throw Error('usage: magic-own-curse <account> <TARGET_LEVEL> [CAP ticks]');
        }
        s = await openBot(account, {
            onStop: async () => { stopped = true; },
        });
        const r = await runOwnRuneCurse(s, {
            target,
            cap,
            xpRate: env.XP_RATE !== undefined ? Number(env.XP_RATE) : undefined,
            stop: () => stopped || isStopFilePresent(account),
        });
        await finish(
            [s],
            r.ok,
            `mode=magic-own-curse level=${r.level} gained=${r.gained} xp=${r.xp} mined=${r.mined} casts=${r.casts} ticks=${r.ticks}${r.stop ? ` stop=${r.stop}` : ''}`,
        );
    } catch (e) {
        await finish(s ? [s] : [], false, String(e));
    }
}

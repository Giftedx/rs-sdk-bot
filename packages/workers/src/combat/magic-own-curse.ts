// Strict own-rune Curse training: gather essence -> Air (<5) -> Water / Body Runecraft -> -65 splash armor -> Ardougne Curse splash.
import { depositBatchFast, directLocRouted, ensureBankOpen, hasFastBankDirect, type FastBankSession } from '../../../core/src/bank-trip';
import { accountOf as defaultAccountOf, finish, getWorld as defaultGetWorld, openBot, sessionDied } from '../../../core/src/bot';
import { depositObserved } from '../../../core/src/deposit';
import type { Session } from '../../../core/src/inprocess';
import { componentId } from '../../../core/src/logout';
import { waitUntil } from '../../../core/src/ticks';
import { knownBanks } from '../../../core/src/trip';
import { goTo } from '../../../core/src/walk';
import type { Tile } from '../../../core/src/world';
import { SMITH_BANK } from '../bank-artisan/catalog';
import { runBlackDhideSetsSession } from '../bank-artisan/crafting-production';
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
    siteOverride?: EssenceSite;
}): OwnRuneCursePlan {
    const rate = opts.xpRate ?? RUNE_BANK_XP_RATE;
    const targetLevel = Math.min(99, Math.max(2, opts.targetLevel));
    const magicLevel = opts.magicLevel ?? levelForXp(opts.magicXp);
    const sp = splashPlan(opts.magicXp, targetLevel, new Set([EARTH]));
    const rawBodyNeeded = sp.runes[BODY] ?? 0;
    const rawWaterNeeded = sp.runes[WATER] ?? 0;
    // Without -65 armor, Curse can land and fall back to Weaken/Confuse (3 water + 1 body, lower XP).
    const bodyNeeded = opts.unarmored ? Math.ceil(rawBodyNeeded * 1.25) : rawBodyNeeded;
    const waterNeeded = opts.unarmored ? Math.ceil(Math.max(rawWaterNeeded, bodyNeeded * 2.6)) : rawWaterNeeded;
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
    const invCount = (id: number) => inv().filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
    const eqCount = (id: number) => eq().filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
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
    const bankCount = (id: number) => bankItemsNow().filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
    const totalOwned = (id: number) => invCount(id) + eqCount(id) + bankCount(id);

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

    for (let round = 0; round < 6 && magicLevel() < targetLevel && !stop(); round++) {
        const missingIronBarsNeeded = SPLASH_IRON_ARMOR
            .filter(p => totalOwned(p.id) < 1)
            .reduce((n, p) => (smithLevel() >= p.smithLevel ? n + p.bars : Infinity), 0);
        const availIronBars = totalOwned(IRON_BAR_ID) + (smithLevel() >= 15 ? Math.floor(totalOwned(IRON_ORE_ID) * 0.45) : 0);
        const hasFullSplashArmor =
            missingIronBarsNeeded <= availIronBars &&
            (totalOwned(BLUE_VAMBRACES_ID) >= 1 || (craftLevel() >= 66 && totalOwned(BLUE_DHIDE_ID) >= 1 && totalOwned(COINS) >= 20));
        const plan = planOwnRuneCurseEssence({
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
            unarmored: !hasFullSplashArmor,
            siteOverride: options.site,
        });
        console.log('OWN_CURSE_PLAN ' + JSON.stringify({ round, magicLevel: magicLevel(), rcLevel: rcLevel(), unarmored: !hasFullSplashArmor, ...plan }));

        if (plan.mineNeeded > 0) {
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
                if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
            }
            if (pos() && cheb(pos()!, essBank) > 20) {
                const tr = await travel(s, essBank);
                if (!tr.ok) throw Error(`route refusal essence bank (${plan.site}): ${tr.detail ?? 'walk failed'}`);
            }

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
            while (essBanked < plan.mineNeeded && !stop()) {
                const rem = plan.mineNeeded - essBanked;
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

        for (const phase of plan.phases) {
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

        // Prepare -65 splash armor when materials/levels exist (before walking to Ardougne cow fence).
        const missingIron = SPLASH_IRON_ARMOR.filter(p => totalOwned(p.id) < 1 && smithLevel() >= p.smithLevel);
        const needBars = missingIron.reduce((n, p) => n + p.bars, 0);
        if (needBars > totalOwned(IRON_BAR_ID) && smithLevel() >= 15 && totalOwned(IRON_ORE_ID) > 0 && !stop()) {
            for (let attempt = 0; attempt < 4 && totalOwned(IRON_BAR_ID) < needBars && totalOwned(IRON_ORE_ID) > 0 && !stop(); attempt++) {
                const oreNow = totalOwned(IRON_ORE_ID);
                const maxMake = Math.min(oreNow, Math.max(1, Math.ceil((needBars - totalOwned(IRON_BAR_ID)) * 2.2)));
                await doSmelt(s as Session, {
                    bar: 'iron',
                    cap: remainingCap(),
                    maximum: maxMake,
                    reserve: 0,
                    mode: 'best-effort',
                    nearest: true,
                    stop,
                }).catch(() => undefined);
            }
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
        await smithMissingIronSingleTrip(affordableIron).catch(() => false);
        for (const piece of missingIron) {
            if (stop()) break;
            if (totalOwned(piece.id) >= 1) continue;
            if (totalOwned(IRON_BAR_ID) < piece.bars) break;
            await doSmith(s as Session, {
                product: piece.id,
                cap: remainingCap(),
                maximum: 1,
                reserve: 0,
                stop,
            }).catch(() => undefined);
        }
        if (totalOwned(BLUE_VAMBRACES_ID) < 1 && craftLevel() >= 66 && totalOwned(BLUE_DHIDE_ID) >= 1 && totalOwned(COINS) >= 20 && !stop()) {
            await doDhide(s as Session, ['TIER=blue', 'PIECE=vambraces', 'SETS=1'], {}, undefined, stop).catch(() => undefined);
        }

        // When already in Al Kharid, craft our Ring of dueling(8) & teleport to Castle Wars so we skip the long walk to Ardougne
        // and leave Ring of dueling(7) in bank for 70-rc-fire-yanille.
        if (pos() && cheb(pos()!, AL_KHARID_BANK_TILE) <= 20 && !stop()) {
            await craftAlKharidDuelingToCastleWars(s as Session, {
                stop,
                travel: (sess, to) => travel(sess as CombatSession, to),
                maxRings: 1,
                allowGoldMine: false,
                storeExtrasAtCastleWars: false,
                bankItems: bankItemsNow(),
            }).catch(() => false);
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
        const runeTarget = (need: number) => (hasFullSplashArmor ? need : Math.ceil(need * 1.4));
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

// Strict self-mined Fire Altar Runecraft loop: Distentor (Magic 66+) or Aubury essence -> Air (1..14) -> Fire (14..target).
import { depositBatchFast, hasFastBankDirect, withdrawBatchFast } from '../../../core/src/bank-trip';
import { accountOf as defaultAccountOf, getWorld as defaultGetWorld, sessionDied } from '../../../core/src/bot';
import type { Session } from '../../../core/src/inprocess';
import { componentId } from '../../../core/src/logout';
import { questFlags } from '../../../core/src/quest-status';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { knownBanks } from '../../../core/src/trip';
import { goTo } from '../../../core/src/walk';
import type { Tile } from '../../../core/src/world';
import { canUseFastUnequipDirect, depositRunePack, openObservedRuneBank, unequipBatchFastOrBot } from '../combat/tick-combat';
import { ESSENCE_SITES, type EssenceSite, parseEssenceSite, runEssenceGatherer } from '../gather/mining';
import { MINING_PICKAXES_DESC } from '../gather/tools';
import { isStopFilePresent } from '../stop';
import { AIR, ALL_ALTARS_BY_NAME, ESSENCE, RING_OF_DUELING_IDS, insideRuneAltar, nearestBankForAltar } from './altars';
import { RUNE_BANK_XP_RATE, runeBankTarget, runRuneBankCraft } from './bank-craft';
import { type RunecraftExternalDeps, xpForLevel } from './types';
import { countById } from '../../../core/src/inventory-count';

export const FIRE_TALISMAN_ID = 1442;
export const AIR_TALISMAN_ID = 1438;
export const FIRE_RUNE_ID = 554;

export interface StrictFirePlan {
    airEssence: number;
    fireEssence: number;
    totalEssenceNeeded: number;
    mineNeeded: number;
    site: EssenceSite;
}

/** Air trains to Fire's Runecraft 14 unlock, or only to the target when the target is lower. */
function strictFireAirLevel(targetLevel: number): number {
    return Math.min(targetLevel, 14);
}

export function planStrictFireEssence(opts: {
    rcXp: number;
    targetLevel: number;
    ownedEssence: number;
    magicLevel: number;
    xpRate?: number;
    siteOverride?: EssenceSite;
}): StrictFirePlan {
    const rate = opts.xpRate ?? RUNE_BANK_XP_RATE;
    const targetLevel = runeBankTarget(opts.targetLevel);
    const airXp = xpForLevel(strictFireAirLevel(targetLevel));
    const targetXp = xpForLevel(targetLevel);
    const airEssence = opts.rcXp < airXp ? Math.ceil((airXp - opts.rcXp) / (5 * rate)) : 0;
    const xpAfterAir = opts.rcXp + airEssence * 5 * rate;
    const fireEssence = xpAfterAir < targetXp ? Math.ceil((targetXp - xpAfterAir) / (7 * rate)) : 0;
    const totalEssenceNeeded = airEssence + fireEssence;
    const mineNeeded = Math.max(0, totalEssenceNeeded - Math.max(0, opts.ownedEssence));
    const site: EssenceSite = opts.siteOverride ?? (opts.magicLevel >= ESSENCE_SITES.distentor.minMagic ? 'distentor' : 'aubury');
    return { airEssence, fireEssence, totalEssenceNeeded, mineNeeded, site };
}

export interface StrictFireDeps {
    gatherEssence?: typeof runEssenceGatherer;
    craftBank?: (
        s: Session,
        target?: number,
        options?: Parameters<typeof runRuneBankCraft>[2],
    ) => Promise<{ ok: boolean; level: number; consumed: number; crafted: number; trips: number; xp?: number | null; failure?: string }>;
    travel?: (s: Session, to: Tile) => Promise<{ ok: boolean; detail?: string }>;
    getWorld?: typeof defaultGetWorld;
    accountOf?: typeof defaultAccountOf;
    runecraftDeps?: Pick<RunecraftExternalDeps, 'getWorld' | 'accountOf'>;
}

export interface StrictFireOptions {
    finishAtAltar?: boolean;
    cap?: number;
    site?: EssenceSite;
    xpRate?: number;
    stop?: () => boolean;
    deps?: StrictFireDeps;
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

export const AL_KHARID_BANK_TILE: Tile = { x: 3269, z: 3167, level: 0 };

const AIR_RUNE = 556;
const WATER_RUNE = 555;
const EARTH_RUNE = 557;
const COSMIC_RUNE = 564;
const LAW_RUNE = 563;
const CHISEL_ID = 1755;
const COINS_ID = 995;
const RING_MOULD_ID = 1592;
const UNCUT_EMERALD_ID = 1621;
const CUT_EMERALD_ID = 1605;
const GOLD_ORE_ID = 444;
const GOLD_BAR_ID = 2357;
const EMERALD_RING_ID = 1639;
const RING_OF_DUELING_8_ID = 2552;
const AL_KHARID_GOLD_MINE: Tile = { x: 3294, z: 3286, level: 0 };
const RIMMINGTON_GOLD_MINE: Tile = { x: 2976, z: 3234, level: 0 };
const AL_KHARID_FURNACE: Tile = { x: 3275, z: 3186, level: 0 };
const FALADOR_TELE_AT: Tile = { x: 2965, z: 3379, level: 0 };
const LUMBRIDGE_TELE_AT: Tile = { x: 3222, z: 3218, level: 0 };
const CASTLE_WARS_TELE_AT: Tile = { x: 2440, z: 3090, level: 0 };
const EMERALD_RING_MENU_SLOT = 2; // crafting_make_rings slot 2 (jewellery.rs2:42)

/** Best banked pickaxe usable at `miningLevel`, or undefined when none is banked/usable. */
export function pickaxeForDuelingGold(
    bankItems: readonly { id: number; count: number }[],
    miningLevel: number,
): number | undefined {
    return MINING_PICKAXES_DESC.find(
        id => countById(bankItems, id) >= 1
            && (id !== 1275 || miningLevel >= 41)
            && (id !== 1273 || miningLevel >= 31)
            && (id !== 1271 || miningLevel >= 21),
    );
}

/** True when bank supplies can produce >= 1 gold bar via banked bars, banked ores, or Al Kharid gold mining. */
export function hasDuelingGoldSource(
    bankItems: readonly { id: number; count: number }[],
    miningLevel: number,
    allowGoldMine = true,
): boolean {
    if (countById(bankItems, GOLD_BAR_ID) >= 1) return true;
    if (allowGoldMine && countById(bankItems, GOLD_ORE_ID) >= 1) return true;
    return allowGoldMine && miningLevel >= 40 && pickaxeForDuelingGold(bankItems, miningLevel) !== undefined;
}

/** Craft Ring(s) of Dueling(8) from Al Kharid Bank supplies and teleport to Castle Wars Arena. */
export async function craftAlKharidDuelingToCastleWars(
    s: Session,
    opts: {
        stop: () => boolean;
        travel: (sess: Session, to: Tile) => Promise<{ ok: boolean; detail?: string }>;
        maxRings?: number;
        allowGoldMine?: boolean;
        storeExtrasAtCastleWars?: boolean;
        bankItems?: readonly { id: number; count: number }[];
    },
): Promise<boolean> {
    const { stop, travel } = opts;
    if (stop() || process.env.FIRE_DUELING === '0') return false;
    const pos = () => s.sdk.getState()?.player;
    const magicLevel = () => s.sdk.getSkill('Magic')?.baseLevel ?? 1;
    const craftLevel = () => s.sdk.getSkill('Crafting')?.baseLevel ?? 1;
    const invCount = (id: number) => countById(s.sdk.getInventory(), id);
    const curBankItems = () => s.bankObservation?.()?.items ?? opts.bankItems ?? [];
    const bankCount = (id: number) => countById(curBankItems(), id);
    if (RING_OF_DUELING_IDS.some(id => bankCount(id) > 0 || invCount(id) > 0)) return false;
    if (magicLevel() < 27 || craftLevel() < 27) return false;
    if (
        typeof s.sdk.sendUseItemOnItem !== 'function'
        || typeof s.sdk.sendUseItemOnLoc !== 'function'
        || typeof s.sdk.sendClickComponentWithOption !== 'function'
        || typeof s.sdk.clickDialogByText !== 'function'
        || (typeof s.direct !== 'function' && typeof s.sdk.sendSpellOnItem !== 'function')
    ) {
        return false;
    }

    const openBankChecked = (stage: string) => openObservedRuneBank(s, stage, stop);
    const depositAll = async (stage: string) => {
        if (!s.sdk.getInventory().length) return;
        await openBankChecked(stage);
        await depositRunePack(s, stop);
    };
    const withdrawExactItems = async (reqs: readonly { id: number; amount: number }[]): Promise<boolean> => {
        if (!reqs.length) return true;
        if (hasFastBankDirect(s)) {
            const res = await withdrawBatchFast(
                s,
                reqs,
                (pred, timeout) => waitUntil(s, () => stop() || pred(), { timeoutTicks: timeout }),
                { timeoutTicks: 12 },
            );
            return res.ok;
        }
        if (typeof s.bot.withdrawItem !== 'function') return false;
        const bankRows = s.sdk.getState()?.bank?.items ?? [];
        for (const r of reqs) {
            const row = bankRows.find(i => i.id === r.id && i.count >= r.amount);
            if (!row) return false;
            const heldBefore = invCount(r.id);
            const res = await s.bot.withdrawItem(row, r.amount);
            if (!res?.success) return false;
            if (!await waitUntil(s, () => stop() || invCount(r.id) >= heldBefore + r.amount, { timeoutTicks: 8 })) return false;
        }
        return true;
    };
    const clickSpellComponent = async (name: string): Promise<boolean> => {
        const comp = componentId(name);
        if (typeof s.direct === 'function') {
            const res = (await s.direct({ type: 'clickComponent', componentId: comp, reason: 'SDK' })) as { success?: boolean } | undefined;
            return res?.success !== false;
        }
        if (typeof s.sdk.sendClickComponent === 'function') {
            const res = await s.sdk.sendClickComponent(comp);
            return res.success;
        }
        return false;
    };

    if (!s.bankObservation?.()) await openBankChecked('dueling-prep-load');
    const goldBars = bankCount(GOLD_BAR_ID);
    const goldOresBank = opts.allowGoldMine !== false ? bankCount(GOLD_ORE_ID) : 0;
    const cutEmeralds = bankCount(CUT_EMERALD_ID);
    const uncutEmeralds = bankCount(CHISEL_ID) >= 1 ? bankCount(UNCUT_EMERALD_ID) : 0;
    const totalEmeralds = cutEmeralds + uncutEmeralds;
    const cosmics = bankCount(COSMIC_RUNE);
    const airs = bankCount(AIR_RUNE);
    const ringMoulds = bankCount(RING_MOULD_ID);
    if (ringMoulds < 1 || cosmics < 1 || totalEmeralds < 1 || airs < 3) return false;

    const miningLvl = s.sdk.getSkill('Mining')?.baseLevel ?? 1;
    const pickaxeId = pickaxeForDuelingGold(curBankItems(), miningLvl);
    const canMineGold = opts.allowGoldMine !== false && miningLvl >= 40 && pickaxeId !== undefined && typeof s.sdk.sendInteractLoc === 'function';
    const princeAliComplete = questFlags(s.client)?.some(q => q.name === 'Prince Ali Rescue' && q.state === 'complete') === true;
    const canRimmingtonDetour = canMineGold
        && magicLevel() >= 37
        && bankCount(LAW_RUNE) >= 2
        && bankCount(WATER_RUNE) >= 1
        && bankCount(EARTH_RUNE) >= 1
        && (princeAliComplete || bankCount(COINS_ID) >= 10)
        && (typeof s.direct === 'function' || typeof s.sdk.sendClickComponent === 'function');
    const maxGold = goldBars + goldOresBank + (canMineGold ? 2 : 0) + (canRimmingtonDetour ? 2 : 0);
    if (maxGold < 1) return false;

    let targetRings = Math.min(opts.maxRings ?? 5, 10, cosmics, totalEmeralds, maxGold);
    const needMineOres0 = Math.max(0, targetRings - goldBars - goldOresBank);
    const usesRimmington0 = needMineOres0 > 2;
    const airAvailForEnchant = airs - (usesRimmington0 ? 6 : 0);
    targetRings = Math.min(targetRings, Math.floor(airAvailForEnchant / 3));
    if (targetRings < 1) return false;

    const oresNeededToMine = Math.max(0, targetRings - goldBars - goldOresBank);
    const usesRimmington = oresNeededToMine > 2 && canRimmingtonDetour;
    const takeGoldBars = Math.min(goldBars, targetRings);
    const takeGoldOres = Math.min(goldOresBank, targetRings - takeGoldBars);
    const takeCutEmeralds = Math.min(cutEmeralds, targetRings);
    const takeUncutEmeralds = targetRings - takeCutEmeralds;

    if (s.sdk.getInventory().length > 0) await depositAll('dueling-prep-clean');
    if (!s.sdk.getState()?.bank?.isOpen) await openBankChecked('dueling-prep-bank');
    const reqs: { id: number; amount: number }[] = [
        ...(takeGoldBars > 0 ? [{ id: GOLD_BAR_ID, amount: takeGoldBars }] : []),
        ...(takeGoldOres > 0 ? [{ id: GOLD_ORE_ID, amount: takeGoldOres }] : []),
        { id: RING_MOULD_ID, amount: 1 },
        ...(takeCutEmeralds > 0 ? [{ id: CUT_EMERALD_ID, amount: takeCutEmeralds }] : []),
        ...(takeUncutEmeralds > 0 ? [{ id: UNCUT_EMERALD_ID, amount: takeUncutEmeralds }, { id: CHISEL_ID, amount: 1 }] : []),
        { id: COSMIC_RUNE, amount: targetRings },
        { id: AIR_RUNE, amount: targetRings * 3 + (usesRimmington ? 6 : 0) },
        ...(oresNeededToMine > 0 && pickaxeId ? [{ id: pickaxeId, amount: 1 }] : []),
        ...(usesRimmington ? [
            { id: LAW_RUNE, amount: 2 },
            { id: WATER_RUNE, amount: 1 },
            { id: EARTH_RUNE, amount: 1 },
            ...(!princeAliComplete ? [{ id: COINS_ID, amount: 10 }] : []),
        ] : []),
    ];
    const liveBank = s.sdk.getState()?.bank?.items ?? [];
    const ready = reqs.every(r => liveBank.some(i => i.id === r.id && i.count >= r.amount)) && s.sdk.getInventory().length === 0;
    if (!ready) {
        await s.bot.closeBank();
        return false;
    }
    const withdrew = await withdrawExactItems(reqs);
    await s.bot.closeBank();
    await waitUntil(s, () => stop() || !s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 6 });
    if (!withdrew || stop()) return false;

    const mineGoldAt = async (site: Tile, desiredOres: number) => {
        if (desiredOres <= 0 || stop()) return;
        const tr = await travel(s, site);
        if (!tr.ok || stop()) return;
        const startOres = invCount(GOLD_ORE_ID);
        let failRocks = 0;
        while (invCount(GOLD_ORE_ID) - startOres < desiredOres && !stop() && failRocks < 4) {
            const rock = (s.sdk.getState()?.nearbyLocs ?? [])
                .filter(l => (l.id === 2098 || l.id === 2099) && l.reachable !== false && l.distance <= 8)
                .sort((a, b) => a.distance - b.distance)[0];
            if (!rock) {
                failRocks++;
                await waitTicks(s, 1);
                continue;
            }
            const beforeOre = invCount(GOLD_ORE_ID);
            const reply = await s.sdk.sendInteractLoc!(rock.x, rock.z, rock.id, 1);
            if (!reply.success) {
                failRocks++;
                continue;
            }
            const mined = await waitUntil(
                s,
                () => stop()
                    || invCount(GOLD_ORE_ID) > beforeOre
                    || !(s.sdk.getState()?.nearbyLocs ?? []).some(l => l.x === rock.x && l.z === rock.z && (l.id === 2098 || l.id === 2099)),
                { timeoutTicks: 48 },
            );
            if (!mined || invCount(GOLD_ORE_ID) === beforeOre) failRocks++;
            else failRocks = 0;
        }
    };

    if (oresNeededToMine > 0) {
        await mineGoldAt(AL_KHARID_GOLD_MINE, Math.min(2, oresNeededToMine));
        const stillNeed = oresNeededToMine - (invCount(GOLD_ORE_ID) - takeGoldOres);
        if (usesRimmington && stillNeed > 0 && !stop()) {
            const falClicked = await clickSpellComponent('magic:falador_teleport');
            const atFal = falClicked && await waitUntil(
                s,
                () => stop() || (!!pos() && pos()!.level === 0 && Math.max(Math.abs(pos()!.worldX - FALADOR_TELE_AT.x), Math.abs(pos()!.worldZ - FALADOR_TELE_AT.z)) <= 10),
                { timeoutTicks: 10 },
            );
            if (atFal && !stop()) {
                await mineGoldAt(RIMMINGTON_GOLD_MINE, stillNeed);
                const lumClicked = await clickSpellComponent('magic:lumbridge_teleport');
                await waitUntil(
                    s,
                    () => stop() || (!!pos() && pos()!.level === 0 && Math.max(Math.abs(pos()!.worldX - LUMBRIDGE_TELE_AT.x), Math.abs(pos()!.worldZ - LUMBRIDGE_TELE_AT.z)) <= 10),
                    { timeoutTicks: 10 },
                );
                if (!lumClicked && !stop()) return false;
            }
        }
    }

    while (invCount(UNCUT_EMERALD_ID) > 0 && !stop()) {
        const chisel = s.sdk.getInventory().find(i => i.id === CHISEL_ID);
        const uncut = s.sdk.getInventory().find(i => i.id === UNCUT_EMERALD_ID);
        if (!chisel || !uncut) break;
        const beforeCut = invCount(CUT_EMERALD_ID);
        await s.sdk.sendUseItemOnItem(chisel.slot, uncut.slot);
        if (!await waitUntil(s, () => stop() || invCount(CUT_EMERALD_ID) > beforeCut, { timeoutTicks: 8 })) break;
    }

    const trFurnace = await travel(s, AL_KHARID_FURNACE);
    if (!trFurnace.ok || stop()) return false;
    const findFurnace = () => s.sdk.getState()?.nearbyLocs?.find(l => /^furnace$/i.test(l.name) && l.reachable !== false);

    if (invCount(GOLD_ORE_ID) > 0 && !stop()) {
        const furnace = findFurnace();
        let smeltStalls = 0;
        // Rev 289 [oplocu,_smithing_furnace] smelts 1 ore per use in 3 ticks (smelt_ore_single), faster than Make-5.
        while (invCount(GOLD_ORE_ID) > 0 && smeltStalls < 4 && !stop()) {
            const goldOre = s.sdk.getInventory().find(i => i.id === GOLD_ORE_ID);
            if (!furnace || !goldOre) break;
            const beforeOres = invCount(GOLD_ORE_ID);
            const smeltRes = await s.sdk.sendUseItemOnLoc(goldOre.slot, furnace.x, furnace.z, furnace.id);
            if (!smeltRes.success || !await waitUntil(s, () => stop() || invCount(GOLD_ORE_ID) < beforeOres, { timeoutTicks: 12 })) {
                smeltStalls++;
            } else {
                smeltStalls = 0;
            }
        }
        if (s.sdk.getState()?.dialog?.isOpen) await s.bot.dismissBlockingUI();
    }

    const craftPairs = Math.min(invCount(GOLD_BAR_ID), invCount(CUT_EMERALD_ID));
    if (craftPairs < 1 || stop()) return false;
    const furnace = findFurnace();
    const goldBar = s.sdk.getInventory().find(i => i.id === GOLD_BAR_ID);
    if (!furnace || !goldBar) return false;
    const usedFurnace = await s.sdk.sendUseItemOnLoc(goldBar.slot, furnace.x, furnace.z, furnace.id);
    if (!usedFurnace.success || !await waitUntil(s, () => stop() || !!s.sdk.getState()?.interface?.isOpen, { timeoutTicks: 8 })) {
        return false;
    }
    const optMake = craftPairs >= 6 ? 3 : craftPairs >= 2 ? 2 : 1; // option 3 (Make 10) / option 2 (Make 5) stops cleanly when gold bars run out
    const madeClick = await s.sdk.sendClickComponentWithOption(componentId('crafting_jewelry:rings_inv'), optMake, EMERALD_RING_MENU_SLOT);
    if (!madeClick.success || !await waitUntil(s, () => stop() || invCount(EMERALD_RING_ID) >= craftPairs, { timeoutTicks: Math.max(16, craftPairs * 5 + 16) })) {
        if (invCount(EMERALD_RING_ID) < 1) return false;
    }
    if (s.sdk.getState()?.dialog?.isOpen) await s.bot.dismissBlockingUI();

    const enchantComp = componentId('magic:enchant_lvl2');
    while (invCount(EMERALD_RING_ID) > 0 && invCount(COSMIC_RUNE) >= 1 && invCount(AIR_RUNE) >= 3 && !stop()) {
        const emeraldRing = s.sdk.getInventory().find(i => i.id === EMERALD_RING_ID);
        if (!emeraldRing) break;
        const beforeRings = invCount(RING_OF_DUELING_8_ID);
        const castRes = typeof s.direct === 'function'
            ? (await s.direct({ type: 'spellOnItem', slot: emeraldRing.slot, spellComponent: enchantComp, reason: 'SDK' })) as { success?: boolean }
            : await s.sdk.sendSpellOnItem(emeraldRing.slot, enchantComp);
        if (castRes?.success === false) break;
        const enchanted = await waitUntil(s, () => stop() || invCount(RING_OF_DUELING_8_ID) > beforeRings, { timeoutTicks: 8 });
        if (!enchanted) break;
        // enchant.rs2:53 ends with p_delay(1); wait 2 ticks before next spell/rub.
        await waitTicks(s, 2);
    }
    if (invCount(RING_OF_DUELING_8_ID) < 1) return false;

    const cwTele = () => {
        const p = pos();
        return !!p && p.level === CASTLE_WARS_TELE_AT.level && Math.max(Math.abs(p.worldX - CASTLE_WARS_TELE_AT.x), Math.abs(p.worldZ - CASTLE_WARS_TELE_AT.z)) <= 12;
    };
    for (let attempt = 0; attempt < 2 && !cwTele() && !stop(); attempt++) {
        const ring = s.sdk.getInventory().find(i => i.id === RING_OF_DUELING_8_ID);
        if (!ring) break;
        if (s.sdk.getState()?.dialog?.isOpen || s.sdk.getState()?.interface?.isOpen || s.sdk.getState()?.modalOpen) {
            await s.bot.dismissBlockingUI();
        }
        const rubOp = ring.optionsWithIndex?.find(o => /rub/i.test(o.text))?.opIndex ?? 4;
        if (typeof s.direct === 'function') {
            await s.direct({ type: 'useInventoryItem', slot: ring.slot, optionIndex: rubOp, reason: 'SDK' });
        } else if (typeof s.sdk.sendUseItem === 'function') {
            await s.sdk.sendUseItem(ring.slot, rubOp);
        } else {
            break;
        }
        const ready = await waitUntil(
            s,
            () => stop() || (!!s.sdk.getState()?.dialog?.isOpen && !s.sdk.getState()?.dialog?.isWaiting && s.sdk.getState()!.dialog.options.some(o => /Castle Wars Arena/i.test(o.text))),
            { timeoutTicks: 6 },
        );
        if (!ready || stop()) continue;
        await s.sdk.clickDialogByText(/^Castle Wars Arena\.?$/i);
        await waitUntil(s, () => stop() || cwTele(), { timeoutTicks: 10 });
    }
    if (!cwTele()) return false;

    if (opts.storeExtrasAtCastleWars !== false && invCount(RING_OF_DUELING_8_ID) > 0 && hasFastBankDirect(s)) {
        await openBankChecked('dueling-cw-store-extras');
        const toDeposit = [...new Set(s.sdk.getInventory().map(i => i.id))].filter(id => id !== 2554);
        if (toDeposit.length > 0) {
            await depositBatchFast(
                s,
                toDeposit.map(id => ({ id })),
                (pred, timeout) => waitUntil(s, () => stop() || pred(), { timeoutTicks: timeout }),
                { timeoutTicks: 12 },
            );
        }
        if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
    }
    return true;
}

export async function runStrictFireRunecraft(
    s: Session,
    target = 99,
    options: StrictFireOptions = {},
) {
    const targetLevel = runeBankTarget(target);
    const airLevel = strictFireAirLevel(targetLevel);
    const cap = options.cap ?? 60000;
    if (!Number.isSafeInteger(cap) || cap < 1) throw Error('invalid strict fire runecraft tick cap');
    const deps = options.deps ?? {};
    const gather = deps.gatherEssence ?? runEssenceGatherer;
    const craft = deps.craftBank ?? runRuneBankCraft;
    const getWorldFn = deps.getWorld ?? deps.runecraftDeps?.getWorld ?? defaultGetWorld;
    const accountOfFn = deps.accountOf ?? deps.runecraftDeps?.accountOf ?? defaultAccountOf;
    const travel = deps.travel ?? (async (sess: Session, to: Tile) => goTo(sess, await getWorldFn(), to, accountOfFn(sess)));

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
        if (why) throw Error(`strict fire runecraft stopped at ${stage}: ${why}`);
    };
    const remainingCap = () => Math.max(1, cap - (s.tick() - start));

    const pos = () => s.sdk.getState()?.player;
    const rcLevel = () => s.sdk.getSkill('Runecraft')?.baseLevel ?? 1;
    const rcXp = () => s.sdk.getSkillXp('Runecraft') ?? 0;
    const magicLevel = () => s.sdk.getSkill('Magic')?.baseLevel ?? 1;
    const invCount = (id: number) => countById(s.sdk.getInventory(), id);
    let lastKnownBankItems: readonly { id: number; count: number }[] = s.bankObservation?.()?.items ?? [];
    let bankSeen = false;
    const bankItemsNow = () => {
        const cur = s.bankObservation?.()?.items;
        if (cur) { lastKnownBankItems = cur; bankSeen = true; }
        return cur ?? lastKnownBankItems;
    };
    const offBankWatch = s.onTick(() => {
        const cur = s.bankObservation?.()?.items;
        if (cur) { lastKnownBankItems = cur; bankSeen = true; }
    });
    const bankCount = (id: number) => countById(bankItemsNow(), id);

    const openBankChecked = async (stage: string) => {
        check(stage);
        await openObservedRuneBank(s, stage, stop);
        bankItemsNow();
        check(stage);
    };

    const depositAll = async (stage: string) => {
        if (!s.sdk.getInventory().length) return;
        await openBankChecked(stage);
        await depositRunePack(s, stop);
        check(stage);
    };

    const unequipAll = async (stage: string) => {
        const worn = (s.sdk.getState()?.equipment ?? []).filter(eq => eq?.id);
        if (worn.length > 1 && canUseFastUnequipDirect(s)) {
            const done = await unequipBatchFastOrBot(s, worn, { stop });
            check(stage);
            if (!done) throw Error(`gear removal unobserved at ${stage}`);
            return;
        }
        for (const eq of worn) {
            await s.bot.unequipItem(eq).catch(() => undefined);
            check(stage);
        }
    };

    const clickSpellComponent = async (name: string): Promise<boolean> => {
        const comp = componentId(name);
        if (typeof s.direct === 'function') {
            const res = (await s.direct({ type: 'clickComponent', componentId: comp, reason: 'SDK' })) as { success?: boolean } | undefined;
            return res?.success !== false;
        }
        if (typeof s.sdk.sendClickComponent === 'function') {
            const res = await s.sdk.sendClickComponent(comp);
            return res.success;
        }
        return false;
    };

    const withdrawExactItems = async (reqs: readonly { id: number; amount: number }[]): Promise<boolean> => {
        if (!reqs.length) return true;
        if (hasFastBankDirect(s)) {
            const res = await withdrawBatchFast(
                s,
                reqs,
                (pred, timeout) => waitUntil(s, () => stop() || pred(), { timeoutTicks: timeout }),
                { timeoutTicks: 12 },
            );
            return res.ok;
        }
        if (typeof s.bot.withdrawItem !== 'function') return false;
        const bankItems = s.sdk.getState()?.bank?.items ?? [];
        for (const r of reqs) {
            const row = bankItems.find(i => i.id === r.id && i.count >= r.amount);
            if (!row) return false;
            const heldBefore = invCount(r.id);
            const res = await s.bot.withdrawItem(row, r.amount);
            if (!res?.success) return false;
            if (!await waitUntil(s, () => stop() || invCount(r.id) >= heldBefore + r.amount, { timeoutTicks: 8 })) return false;
        }
        return true;
    };

    const tryBankedTeleport = async (spec: {
        label: string;
        spellComponent: string;
        minMagic: number;
        runes: readonly { id: number; amount: number }[];
        landed: (p: { worldX: number; worldZ: number; level: number }) => boolean;
        bankTile?: Tile;
    }): Promise<boolean> => {
        if (stop() || magicLevel() < spec.minMagic) return false;
        if (typeof s.direct !== 'function' && typeof s.sdk.sendClickComponent !== 'function') return false;
        if (!hasFastBankDirect(s) && typeof s.bot.withdrawItem !== 'function') return false;
        if (!spec.runes.every(r => bankCount(r.id) >= r.amount)) return false;
        const p0 = pos();
        if (p0 && spec.landed(p0)) return true;
        const bankOpen0 = !!s.sdk.getState()?.bank?.isOpen;
        if (!bankOpen0) {
            if (!spec.bankTile || !p0 || cheb(p0, spec.bankTile) > 12) return false;
            await openBankChecked(`${spec.label}-bank`);
        }
        const liveBank = s.sdk.getState()?.bank?.items ?? [];
        const hasAllLive = spec.runes.every(r => liveBank.some(i => i.id === r.id && i.count >= r.amount));
        const freeSlots = 28 - s.sdk.getInventory().length;
        if (!hasAllLive || freeSlots < spec.runes.length) {
            if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
            return false;
        }
        const withdrew = await withdrawExactItems(spec.runes);
        if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
        await waitUntil(s, () => stop() || !s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 6 });
        if (!withdrew || stop()) return false;
        const clicked = await clickSpellComponent(spec.spellComponent);
        if (clicked && await waitUntil(s, () => stop() || (!!pos() && spec.landed(pos()!)), { timeoutTicks: 10 })) {
            const pNow = pos();
            if (pNow && spec.landed(pNow)) return true;
        }
        if (!stop() && s.sdk.getInventory().length > 0 && spec.bankTile && pos() && cheb(pos()!, spec.bankTile) <= 12) {
            await depositAll(`${spec.label}-fallback-deposit`);
            await s.bot.closeBank();
        }
        return false;
    };

    const tryCraftInitialDuelingRing = async (fireBank: Tile): Promise<boolean> => {
        if (stop() || xpForLevel(targetLevel) - rcXp() < 756 || remainingCap() <= 300) return false;
        if (!pos() || cheb(pos()!, fireBank) > 20) return false;
        const maxRingsByXp = Math.max(1, Math.floor((xpForLevel(targetLevel) - rcXp()) / (26 * 7 * (options.xpRate ?? RUNE_BANK_XP_RATE) * 4)));
        return craftAlKharidDuelingToCastleWars(s, {
            stop,
            travel,
            maxRings: maxRingsByXp,
            allowGoldMine: true,
            storeExtrasAtCastleWars: true,
            bankItems: bankItemsNow(),
        });
    };

    if (rcLevel() >= targetLevel) {
        return {
            ok: false,
            level: rcLevel(),
            xp: 0,
            mined: 0,
            consumed: 0,
            crafted: 0,
            trips: 0,
            failure: `refused: already at Runecraft ${rcLevel()} (target ${targetLevel})`,
        };
    }

    const startXp = rcXp();
    let totalMined = 0;
    let totalConsumed = 0;
    let totalCrafted = 0;
    let totalTrips = 0;
    const siteOverride = options.site ?? (process.env.ESSENCE_SITE ? parseEssenceSite(process.env.ESSENCE_SITE) : undefined);

    try {
    // A start inside the Air or Fire altar crafts the held essence and leaves by the portal before any travel.
    const startAltar = (['fire', 'air'] as const).find(n => insideRuneAltar(ALL_ALTARS_BY_NAME.get(n)!, pos()));
    if (startAltar && invCount(ESSENCE) > 0 && !stop()) {
        const held = invCount(ESSENCE);
        const resumeRes = await craft(s, startAltar === 'air' ? airLevel : targetLevel, {
            altar: startAltar,
            essenceTarget: held,
            cap: remainingCap(),
            stop,
            deps: deps.runecraftDeps,
        });
        totalConsumed += resumeRes.consumed;
        totalCrafted += resumeRes.crafted;
        totalTrips += resumeRes.trips;
        console.log('STRICT_FIRE_ALTAR_RESUME ' + JSON.stringify({ altar: startAltar, held, ok: resumeRes.ok, consumed: resumeRes.consumed, failure: 'failure' in resumeRes ? resumeRes.failure : undefined }));
        check('altar-resume');
    }
    if (!bankSeen && !s.bankObservation?.()) {
        const near = nearestKnownBank(pos());
        const siteBank = ESSENCE_SITES[siteOverride ?? (magicLevel() >= ESSENCE_SITES.distentor.minMagic ? 'distentor' : 'aubury')].bank;
        const siteTile: Tile = { x: siteBank.x, z: siteBank.z, level: 0 };
        // The row mines all its essence before the Air phase, so at the Fire unlock the Fire bank is the usual restart bank.
        const fireBank = nearestBankForAltar('fire');
        const p0 = pos();
        const targetBank: Tile = near && p0 && cheb(p0, near) <= 30
            ? near
            : p0 && rcLevel() >= airLevel && cheb(p0, fireBank) < cheb(p0, siteTile)
                ? fireBank
                : siteTile;
        if (pos() && cheb(pos()!, targetBank) > 12) {
            const tr = await travel(s, targetBank);
            if (!tr.ok) throw Error(`route refusal initial bank: ${tr.detail ?? 'walk failed'}`);
        }
        await openBankChecked('initial-observe');
        await s.bot.closeBank();
    }

    for (let round = 0; round < 3 && rcLevel() < targetLevel && !stop(); round++) {
        const ownedEssence = invCount(ESSENCE) + bankCount(ESSENCE);
        const plan = planStrictFireEssence({
            rcXp: rcXp(),
            targetLevel,
            ownedEssence,
            magicLevel: magicLevel(),
            xpRate: options.xpRate,
            siteOverride,
        });
        console.log('STRICT_FIRE_PLAN ' + JSON.stringify({ round, rcLevel: rcLevel(), rcXp: rcXp(), ownedEssence, ...plan }));

        if (plan.mineNeeded > 0) {
            const essSiteBank = ESSENCE_SITES[plan.site].bank;
            const essBank: Tile = { x: essSiteBank.x, z: essSiteBank.z, level: 0 };
            const nearBeforeMine = nearestKnownBank(pos());
            const canWatchtower = plan.site === 'distentor'
                && !!pos()
                && cheb(pos()!, essBank) > 80
                && magicLevel() >= 58
                && bankCount(LAW_RUNE) >= 2
                && bankCount(EARTH_RUNE) >= 2
                && questFlags(s.client)?.some(q => q.name === 'Watch Tower' && q.state === 'complete') === true;

            const weapon = (s.sdk.getState()?.equipment ?? []).find(e => e.slot === 3);
            if (weapon && !(MINING_PICKAXES_DESC as readonly number[]).includes(weapon.id)) {
                await s.bot.unequipItem(weapon).catch(() => undefined);
            }
            if (s.sdk.getInventory().length > 0) {
                const near = nearestKnownBank(pos());
                if (near && pos() && cheb(pos()!, near) > 12) {
                    const tr = await travel(s, near);
                    if (!tr.ok) throw Error(`route refusal pack-deposit: ${tr.detail ?? 'walk failed'}`);
                }
                await depositAll('pre-mine-deposit');
                if (canWatchtower) {
                    await tryBankedTeleport({
                        label: 'watchtower',
                        spellComponent: 'magic:watchtower_teleport',
                        minMagic: 58,
                        runes: [{ id: LAW_RUNE, amount: 2 }, { id: EARTH_RUNE, amount: 2 }],
                        landed: p => p.level === 2 && Math.floor(p.worldX / 64) === 45 && Math.floor(p.worldZ / 64) === 73,
                        bankTile: near ?? undefined,
                    });
                }
                if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
            } else if (canWatchtower && nearBeforeMine && pos() && cheb(pos()!, nearBeforeMine) <= 12) {
                await tryBankedTeleport({
                    label: 'watchtower',
                    spellComponent: 'magic:watchtower_teleport',
                    minMagic: 58,
                    runes: [{ id: LAW_RUNE, amount: 2 }, { id: EARTH_RUNE, amount: 2 }],
                    landed: p => p.level === 2 && Math.floor(p.worldX / 64) === 45 && Math.floor(p.worldZ / 64) === 73,
                    bankTile: nearBeforeMine,
                });
            }
            if (pos() && cheb(pos()!, essBank) > 20) {
                const tr = await travel(s, essBank);
                if (!tr.ok) throw Error(`route refusal essence bank (${plan.site}): ${tr.detail ?? 'walk failed'}`);
            }

            let essBanked = 0;
            let failStreak = 0;
            while (essBanked < plan.mineNeeded && !stop()) {
                const rem = plan.mineNeeded - essBanked;
                const fullTrips = Math.floor(rem / 28);
                const maxTrips = Math.max(1, fullTrips);
                const bankAt = fullTrips > 0 ? 28 : rem;
                const res = await gather(s, {
                    cap: Math.min(remainingCap(), maxTrips * 400 + 1000),
                    bankAt,
                    maxTrips,
                    allowShopUpgrade: false,
                    site: plan.site,
                    stop,
                });
                totalMined += res.totalMined;
                essBanked += res.totalBanked;
                console.log('STRICT_FIRE_ESSENCE_BATCH ' + JSON.stringify({ round, site: plan.site, essBanked, mineNeeded: plan.mineNeeded, totalMined: res.totalMined, totalBanked: res.totalBanked, trips: res.trips, ok: res.ok, failure: res.failure }));
                if (res.ok && res.totalBanked > 0) {
                    failStreak = 0;
                    continue;
                }
                failStreak++;
                if (failStreak >= 5 || !res.failure || /Quest required|Magic \d+ required|no eligible owned native pickaxe/i.test(res.failure)) {
                    throw Error(res.failure || `strict fire essence gather failed (${failStreak}x)`);
                }
            }

            if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
            await unequipAll('post-mine-unequip');
            if (s.sdk.getInventory().length > 0) {
                if (pos() && cheb(pos()!, essBank) > 12) {
                    const tr = await travel(s, essBank);
                    if (!tr.ok) throw Error(`route refusal post-mine bank: ${tr.detail ?? 'walk failed'}`);
                }
                await depositAll('post-mine-deposit');
            }
            const nextAirBank = rcLevel() < airLevel ? nearestBankForAltar('air') : undefined;
            const hasRingNow = RING_OF_DUELING_IDS.some(id => bankCount(id) > 0 || invCount(id) > 0);
            const nextFireBank = !nextAirBank && rcLevel() < targetLevel && !hasRingNow ? nearestBankForAltar('fire') : undefined;
            const teleportLumbridgeFrom = (bankTile: Tile) => {
                const princeAliDone = questFlags(s.client)?.some(q => q.name === 'Prince Ali Rescue' && q.state === 'complete') === true;
                return tryBankedTeleport({
                    label: 'lumbridge',
                    spellComponent: 'magic:lumbridge_teleport',
                    minMagic: 31,
                    // Carry 10gp toll fare when Prince Ali Rescue is incomplete so goTo crosses Al Kharid gate (3267,3226).
                    runes: [
                        { id: LAW_RUNE, amount: 1 },
                        { id: EARTH_RUNE, amount: 1 },
                        { id: AIR_RUNE, amount: 3 },
                        ...(!princeAliDone && bankCount(COINS_ID) >= 10 ? [{ id: COINS_ID, amount: 10 }] : []),
                    ],
                    landed: p => p.level === 0 && Math.max(Math.abs(p.worldX - LUMBRIDGE_TELE_AT.x), Math.abs(p.worldZ - LUMBRIDGE_TELE_AT.z)) <= 10,
                    bankTile,
                });
            };
            if (nextAirBank && pos() && cheb(pos()!, nextAirBank) > 80) {
                await tryBankedTeleport({
                    label: 'falador',
                    spellComponent: 'magic:falador_teleport',
                    minMagic: 37,
                    runes: [{ id: LAW_RUNE, amount: 1 }, { id: WATER_RUNE, amount: 1 }, { id: AIR_RUNE, amount: 3 }],
                    landed: p => p.level === 0 && Math.max(Math.abs(p.worldX - FALADOR_TELE_AT.x), Math.abs(p.worldZ - FALADOR_TELE_AT.z)) <= 10,
                    bankTile: essBank,
                });
            } else if (nextFireBank && pos() && cheb(pos()!, nextFireBank) > 80) {
                await teleportLumbridgeFrom(essBank);
            }
            if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
        }

        if (rcLevel() < airLevel && !stop()) {
            const airBank = nearestBankForAltar('air');
            if (pos() && cheb(pos()!, airBank) > 80) {
                const tr = await travel(s, airBank);
                if (!tr.ok) throw Error(`route refusal air bank: ${tr.detail ?? 'walk failed'}`);
            }
            const airRes = await craft(s, airLevel, {
                altar: 'air',
                essenceTarget: plan.airEssence,
                cap: remainingCap(),
                stop,
                deps: deps.runecraftDeps,
            });
            totalConsumed += airRes.consumed;
            totalCrafted += airRes.crafted;
            totalTrips += airRes.trips;
            if (!airRes.ok && rcLevel() < airLevel) {
                throw Error('failure' in airRes && airRes.failure ? String(airRes.failure) : 'strict fire air phase failed');
            }
        }

        if (rcLevel() < targetLevel && !stop()) {
            const hasRing = RING_OF_DUELING_IDS.some(id => bankCount(id) > 0 || invCount(id) > 0);
            const fireBank = nearestBankForAltar('fire');
            const airBank = nearestBankForAltar('air');
            if (!hasRing && pos() && cheb(pos()!, fireBank) > 80 && cheb(pos()!, airBank) <= 12) {
                const princeAliDone = questFlags(s.client)?.some(q => q.name === 'Prince Ali Rescue' && q.state === 'complete') === true;
                await tryBankedTeleport({
                    label: 'lumbridge',
                    spellComponent: 'magic:lumbridge_teleport',
                    minMagic: 31,
                    runes: [
                        { id: LAW_RUNE, amount: 1 },
                        { id: EARTH_RUNE, amount: 1 },
                        { id: AIR_RUNE, amount: 3 },
                        ...(!princeAliDone && bankCount(COINS_ID) >= 10 ? [{ id: COINS_ID, amount: 10 }] : []),
                    ],
                    landed: p => p.level === 0 && Math.max(Math.abs(p.worldX - LUMBRIDGE_TELE_AT.x), Math.abs(p.worldZ - LUMBRIDGE_TELE_AT.z)) <= 10,
                    bankTile: airBank,
                });
                if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
            }
            const wantsDuelingPrep = !hasRing
                && process.env.FIRE_DUELING !== '0'
                && magicLevel() >= 27
                && (s.sdk.getSkill('Crafting')?.baseLevel ?? 1) >= 27
                && xpForLevel(targetLevel) - rcXp() >= 756
                && hasDuelingGoldSource(bankItemsNow(), s.sdk.getSkill('Mining')?.baseLevel ?? 1)
                && bankCount(RING_MOULD_ID) >= 1
                && bankCount(COSMIC_RUNE) >= 1
                && bankCount(AIR_RUNE) >= 3
                && (bankCount(CUT_EMERALD_ID) >= 1 || (bankCount(UNCUT_EMERALD_ID) >= 1 && bankCount(CHISEL_ID) >= 1));
            if (!hasRing && pos() && cheb(pos()!, fireBank) > (wantsDuelingPrep ? 12 : 80)) {
                const tr = await travel(s, fireBank);
                if (!tr.ok) throw Error(`route refusal fire bank: ${tr.detail ?? 'walk failed'}`);
            }
            if (wantsDuelingPrep && pos() && cheb(pos()!, fireBank) <= 20) {
                await tryCraftInitialDuelingRing(fireBank).catch(() => false);
            }
            const fireRes = await craft(s, targetLevel, {
                altar: 'fire',
                finishAtAltar: options.finishAtAltar,
                cap: remainingCap(),
                stop,
                deps: deps.runecraftDeps,
            });
            totalConsumed += fireRes.consumed;
            totalCrafted += fireRes.crafted;
            totalTrips += fireRes.trips;
            if (!fireRes.ok && (rcLevel() < targetLevel || options.finishAtAltar)) {
                const msg = 'failure' in fireRes && fireRes.failure ? String(fireRes.failure) : 'strict fire craft phase failed';
                if (/needs\d+ essence|shortage/i.test(msg)) continue;
                throw Error(msg);
            }
        }
    }
    } finally {
        offBankWatch();
    }

    const levelNow = rcLevel();
    const xpGained = rcXp() - startXp;
    const ok = levelNow >= targetLevel && !stop();
    const result = {
        ok,
        level: levelNow,
        xp: xpGained,
        mined: totalMined,
        consumed: totalConsumed,
        crafted: totalCrafted,
        trips: totalTrips,
        ticks: s.tick() - start,
        airRemaining: invCount(AIR),
        fireRemaining: invCount(FIRE_RUNE_ID),
        ...(ok ? {} : { failure: stopReason() ?? `Runecraft ${levelNow} below target ${targetLevel}` }),
    };
    console.log('STRICT_FIRE_RESULT ' + JSON.stringify(result));
    return result;
}

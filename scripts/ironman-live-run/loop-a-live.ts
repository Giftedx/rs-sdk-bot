// Strict Ironman live run, skill loop A (stage module for run-module.ts): trains Mining, Smithing and Magic to 99
// after the quest sweeps.

import { readFileSync, writeFileSync } from 'node:fs';
import { componentId } from '../../packages/core/src/logout';
import { waitTicks } from '../../packages/core/src/ticks';
import type { QuestCtx } from '../ironman-live-test/audit-helpers';
import type { RunnerContext } from '../ironman-live-test/runner';
import {
    batchProcess5PerTick,
    bestOwnedPickaxeId,
    buyShopResilient,
    ensureBestPickaxe,
    ensureTransportWarchest,
    PICKAXE_IDS,
    PLAIN_FOOD_IDS,
    runecraftRunePack,
    safeEscapeCombat,
    safeFailQuest,
    safeTeleWithStaff,
    smartTravel,
    threeTickCutCycle,
    walkWithWeave,
} from './live-safety';

export const SWEEP15_EXACT_XP: Readonly<Record<string, number>> = {
    Attack: 2389685,
    Defence: 1560935,
    Strength: 2841860,
    Hitpoints: 1246290,
    Ranged: 456700,
    Prayer: 912025,
    Magic: 586775,
    Cooking: 278000,
    Woodcutting: 172810,
    Fletching: 297360,
    Fishing: 541235,
    Firemaking: 47375,
    Crafting: 561860,
    Smithing: 623325,
    Mining: 555860,
    Herblore: 625000,
    Agility: 1002810,
    Thieving: 250597.5,
    Runecraft: 0,
};

const SKILL_SAV_INDEX: Readonly<Record<string, number>> = {
    Attack: 0,
    Defence: 1,
    Strength: 2,
    Hitpoints: 3,
    Ranged: 4,
    Prayer: 5,
    Magic: 6,
    Cooking: 7,
    Woodcutting: 8,
    Fletching: 9,
    Fishing: 10,
    Firemaking: 11,
    Crafting: 12,
    Smithing: 13,
    Mining: 14,
    Herblore: 15,
    Agility: 16,
    Thieving: 17,
    Runecraft: 20,
};

export const XP_99 = 998458;

export function patchSweep15SaveXp(ctx: RunnerContext, overrides: Record<string, number> = {}): void {
    if (process.argv.includes('--resume-save')) return;
    const savPath = ctx.presetUtil.accountSavePath(ctx.account);
    const buf = Buffer.from(readFileSync(savPath));
    const body = buf.subarray(0, buf.length - 4);
    const crcOld = buf.readUInt32BE(buf.length - 4);
    if ((Bun.hash.crc32(body) >>> 0) !== crcOld) {
        throw new Error(`patchSweep15SaveXp: invalid CRC in ${savPath}`);
    }
    const merged = { ...SWEEP15_EXACT_XP, ...overrides };
    for (const [skill, idx] of Object.entries(SKILL_SAV_INDEX)) {
        const val = merged[skill];
        if (val === undefined) continue;
        // Player save header: 28 bytes before 21 x 5-byte (p4 tenthsXP + p1 level) records.
        buf.writeInt32BE(Math.round(val * 10), 28 + idx * 5);
    }
    const newCrc = Bun.hash.crc32(buf.subarray(0, buf.length - 4)) >>> 0;
    buf.writeUInt32BE(newCrc, buf.length - 4);
    writeFileSync(savPath, buf);
}

export function assertSweep15Start(q: QuestCtx, helpers: RunnerContext['helpers'], loopLabel: string): void {
    const { qp, completed } = helpers.sumQp(q);
    console.log(`${loopLabel}_START qp=${qp} completed=${completed.length} mining=${q.xp('Mining')} smithing=${q.xp('Smithing')} magic=${q.xp('Magic')} crafting=${q.xp('Crafting')}`);
    if (qp !== 145) {
        helpers.recordDiscrepancy(16, `${loopLabel} Entry QP`, '145 QP', `${qp} QP (completed=${completed.length})`, 'bug', q.T());
        throw new Error(`${loopLabel}: expected 145 QP, got ${qp}`);
    }
}

export function xpPerHour(xpGain: number, ticks: number): number {
    if (ticks <= 0) return 0;
    return Math.round((xpGain / ticks) * 9000); // 400ms/tick -> 9,000 ticks/hr
}

const ID = {
    coins: 995,
    runePick: 1275,
    knife: 946,
    logs: 1511,
    hammer: 2347,
    ironOre: 440,
    ironBar: 2351,
    ironPlatebody: 1115,
    ironPlatebodyNote: 1116,
    ironDagger: 1203,
    chisel: 1755,
    uncutSapphire: 1623,
    uncutEmerald: 1621,
    uncutRuby: 1619,
    uncutDiamond: 1617,
    uncutOpal: 1625,
    uncutJade: 1627,
    uncutTopaz: 1629,
    crushedGem: 1633,
    opal: 1609,
    jade: 1611,
    topaz: 1613,
    sapphire: 1607,
    emerald: 1605,
    ruby: 1603,
    diamond: 1601,
    flyRod: 309,
    feather: 314,
    rawTrout: 335,
    rawSalmon: 331,
    staffOfAir: 1381,
    staffOfWater: 1383,
    staffOfEarth: 1385,
    staffOfFire: 1387,
    natureRune: 561,
    cosmicRune: 564,
    ringOfForging: 2568,
    rubyRing: 1641,
    ringMould: 1592,
    goldBar: 2357,
    fireRune: 554,
    airRune: 556,
    waterRune: 555,
    earthRune: 557,
    lawRune: 563,
    bucketEmpty: 1925,
    bucketSand: 1783,
    seaweed: 401,
    sodaAsh: 1781,
    moltenGlass: 1775,
    glassPipe: 1785,
    staffOrb: 567,
    battlestaff: 1391,
};

const YANILLE_BANK = { x: 2613, z: 3093 };
const VARROCK_WEST_BANK = { x: 3185, z: 3436 };
const VARROCK_WEST_ANVIL = { x: 3188, z: 3426 };
const VARROCK_WEST_ROCKS = { x: 3175, z: 3366 };
const SHILO_BANK = { x: 2852, z: 2955 };
const SHILO_GEM_ROCKS = { x: 2823, z: 3000 };
const SHILO_FISH = { x: 2855, z: 2972 };
export const SHILO_GEM_ROCK_ID = 2111; // server loc.pack: 2111=gemrock; depleted stage 452=rocks2 also says "Rocks" / "Mine"
const UNCUT_GEM_IDS = [
    ID.uncutSapphire, ID.uncutEmerald, ID.uncutRuby, ID.uncutDiamond,
    ID.uncutOpal, ID.uncutJade, ID.uncutTopaz,
];

export function findActiveShiloGemRock<
    T extends { id?: number; x: number; z: number; distance?: number; optionsWithIndex?: Array<{ text?: string }> },
>(nearbyLocs: ReadonlyArray<T> | undefined): T | undefined {
    return (nearbyLocs ?? [])
        .filter(
            l =>
                l.id === SHILO_GEM_ROCK_ID
                && l.x >= 2819
                && l.x <= 2826
                && l.z >= 2997
                && l.z <= 3005
                && (!l.optionsWithIndex || l.optionsWithIndex.some(o => /mine/i.test(o.text ?? ''))),
        )
        .sort((a, b) => (a.distance ?? 99) - (b.distance ?? 99))[0];
}

export function classifyLoopAPhaseA0Start(
    pos: { worldX: number; worldZ: number } | undefined,
): 'near_varrock' | 'legends_guild' | 'shilo_village' | 'mainland_far' {
    if (!pos) return 'mainland_far';
    if (Math.max(Math.abs(pos.worldX - VARROCK_WEST_BANK.x), Math.abs(pos.worldZ - VARROCK_WEST_BANK.z)) <= 80) {
        return 'near_varrock';
    }
    if (pos.worldX >= 2715 && pos.worldX <= 2742 && pos.worldZ >= 3350 && pos.worldZ <= 3386) {
        return 'legends_guild';
    }
    if (Math.max(Math.abs(pos.worldX - SHILO_BANK.x), Math.abs(pos.worldZ - SHILO_BANK.z)) <= 80) {
        return 'shilo_village';
    }
    return 'mainland_far';
}

export function findSouthBankShiloLureSpot<
    T extends { index?: number; name?: string; x?: number; z?: number; distance?: number; optionsWithIndex?: Array<{ text?: string; opIndex: number }> },
>(nearbyNpcs: ReadonlyArray<T> | undefined): T | undefined {
    const lureSpots = (nearbyNpcs ?? []).filter(
        n => /^fishing spot$/i.test(n.name ?? '') && (n.optionsWithIndex ?? []).some(o => /^lure$/i.test(o.text ?? '')),
    );
    const southBank = lureSpots
        .filter(n => (n.z ?? 9999) <= 2973)
        .sort((a, b) => (a.distance ?? 99) - (b.distance ?? 99));
    if (southBank.length > 0) return southBank[0];
    return lureSpots
        .filter(n => (n.distance ?? 99) <= 6)
        .sort((a, b) => (a.distance ?? 99) - (b.distance ?? 99))[0];
}

const SUPERHEAT_COMP = componentId('magic:superheat_item');
const HIGH_ALCH_COMP = componentId('magic:highlvl_alchemy');
const ENCHANT_LVL3_COMP = componentId('magic:enchant_lvl3');
const SMITH_PLATE_COMP = 1121;
const SMITH_PLATE_SLOT = 3;
const SMITH_DAGGER_COMP = 1119;
const SMITH_DAGGER_SLOT = 0;

export function pickBankBoothOption<T extends { text?: string; opIndex: number }>(
    options: ReadonlyArray<T>,
): T | undefined {
    return options.find(o => /^use-quickly$/i.test(o.text ?? ''))
        ?? options.find(o => /^bank$/i.test(o.text ?? ''))
        ?? options.find(o => /use/i.test(o.text ?? ''))
        ?? options[0];
}

export function shouldContinueIronMiningTrip(params: {
    miningXp: number;
    xpTarget: number;
    oresBanked: number;
    needIronOres: number;
    invIronOres: number;
    targetFreeSlots: number;
    invLength?: number;
    stall: number;
    maxStall: number;
}): boolean {
    const needMiningXp = params.miningXp < params.xpTarget;
    const needMoreBank = params.oresBanked < params.needIronOres;
    const roomInInv = params.invIronOres < params.targetFreeSlots && (params.invLength ?? 0) < 28;
    return (needMiningXp || (needMoreBank && roomInInv)) && params.stall < params.maxStall;
}

export function computeLoopAIronOrePlan(params: {
    smithingXp: number;
    xpTarget: number;
    bankedIronOres: number;
    bankedIronBars: number;
    availableNatures: number;
    hasNatureTalisman: boolean;
    bankedForgingRings: number;
    craftableForgingRings: number;
}): { needIronBars: number; barsStillNeeded: number; needIronOres: number; craftRings: number } {
    const smithRem = Math.max(0, params.xpTarget - params.smithingXp);
    const needIronBars = Math.ceil(smithRem / 937.5);
    const barsStillNeeded = Math.max(0, needIronBars - params.bankedIronBars);
    const guaranteedBySuperheat = params.hasNatureTalisman
        ? barsStillNeeded
        : Math.min(barsStillNeeded, params.availableNatures);
    const furnaceBars = Math.max(0, barsStillNeeded - guaranteedBySuperheat);
    const existingCharges = params.bankedForgingRings * 140;
    const remainingUnprotected = Math.max(0, furnaceBars - existingCharges);
    const craftRings = Math.min(params.craftableForgingRings, Math.ceil(remainingUnprotected / 140));
    const guaranteedTotal = Math.min(barsStillNeeded, guaranteedBySuperheat + existingCharges + craftRings * 140);
    const unprotectedBars = Math.max(0, barsStillNeeded - guaranteedTotal);
    const needIronOres = guaranteedTotal + Math.ceil(unprotectedBars * 2.25);
    return { needIronBars, barsStillNeeded, needIronOres, craftRings };
}

async function clearModals(q: QuestCtx): Promise<void> {
    for (let i = 0; i < 10; i++) {
        const st = q.st();
        if (!st?.dialog?.isOpen && !st?.modalOpen && !st?.interface?.isOpen) return;
        await q.s.direct({ type: 'closeModal', reason: 'SDK' });
        await waitTicks(q.s, 1);
    }
}

async function openBankSafe(q: QuestCtx, helpers: RunnerContext['helpers']): Promise<void> {
    for (let attempt = 0; attempt < 5; attempt++) {
        await clearModals(q);
        await q.s.bot.dismissBlockingUI().catch(() => {});
        await clearModals(q);
        if (q.st()?.bank?.isOpen || q.st()?.interface?.isOpen) return;
        if (q.cheb(YANILLE_BANK.x, YANILLE_BANK.z) <= 6 && q.cheb(YANILLE_BANK.x, YANILLE_BANK.z) > 1) {
            await q.walk('inside yanille bank', [{ x: YANILLE_BANK.x, z: YANILLE_BANK.z, tol: 1 }]);
        }
        const res = await q.s.bot.openBank(10_000);
        if (res.success || q.st()?.bank?.isOpen || q.st()?.interface?.isOpen) return;
        // Fallback: explicitly walk adjacent to nearest bank booth or talk to NPC banker
        const booth = (q.st()?.nearbyLocs ?? [])
            .filter((l: any) => /bank booth|bank chest/i.test(l.name) && !/^closed/i.test(l.name) && l.optionsWithIndex?.length > 0)
            .sort((a: any, b: any) => a.distance - b.distance)[0];
        if (booth) {
            const opt = pickBankBoothOption(booth.optionsWithIndex);
            if (booth.distance > 1) await walkTo(q, booth.x, booth.z, 1);
            if (opt) {
                await q.s.direct({ type: 'interactLoc', x: booth.x, z: booth.z, locId: booth.id, optionIndex: opt.opIndex, reason: 'SDK' });
                await q.waitUntil(() => !!q.st()?.bank?.isOpen || !!q.st()?.interface?.isOpen, 10);
                if (q.st()?.bank?.isOpen || q.st()?.interface?.isOpen) return;
            }
        }
        if (!booth) {
            const banker = (q.st()?.nearbyNpcs ?? [])
                .filter((n: any) => /^banker$/i.test(n.name ?? '') && (n.optionsWithIndex ?? []).some((o: any) => /^bank$/i.test(o.text ?? '')))
                .sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99))[0];
            if (banker) {
                const opt = banker.optionsWithIndex.find((o: any) => /^bank$/i.test(o.text ?? ''));
                if (banker.distance > 2) await walkTo(q, banker.x, banker.z, 2);
                if (opt) {
                    await q.s.direct({ type: 'interactNpc', npcIndex: banker.index, optionIndex: opt.opIndex, reason: 'SDK banker fallback' });
                    await q.waitUntil(() => !!q.st()?.bank?.isOpen || !!q.st()?.interface?.isOpen, 10);
                    if (q.st()?.bank?.isOpen || q.st()?.interface?.isOpen) return;
                }
            }
        }
        if (attempt >= 2) {
            const msgs = (q.st()?.gameMessages ?? []).slice(-3).map((m: any) => m.text);
            console.log(`OPEN_BANK_RETRY attempt=${attempt} pos=${q.pos()?.worldX},${q.pos()?.worldZ} booth=${booth ? `${booth.x},${booth.z}(d=${booth.distance})` : 'none'} msgs=${JSON.stringify(msgs)}`);
        }
        await waitTicks(q.s, 2);
    }
    await helpers.openBankChecked(q);
}

async function bankDepositAndWithdraw(
    q: QuestCtx,
    helpers: RunnerContext['helpers'],
    keepIds: ReadonlySet<number>,
    withdraw: Array<{ id: number; amount: number }>,
): Promise<void> {
    await openBankSafe(q, helpers);
    await helpers.depositAllExceptIds(q, keepIds);
    await helpers.withdrawIds(q, withdraw);
    await helpers.closeBankChecked(q);
}

async function walkTo(q: QuestCtx, x: number, z: number, tol = 2): Promise<void> {
    if (q.cheb(x, z) <= tol) return;
    await clearModals(q);
    await q.walk(`walk ${x},${z}`, [{ x, z, tol }]);
}

export async function run(ctx: RunnerContext): Promise<void> {
    const part2Only = process.env.LOOP_A_PART === '2';
    const part3Only = process.env.LOOP_A_PART === '3';
    const { helpers } = ctx;
    const q = await ctx.openQuest({ cap: 300000, eatAt: 35, food: [...PLAIN_FOOD_IDS], lumbridgeOk: true, burst: true });

    try {
        assertSweep15Start(q, helpers, 'LOOP_A');

        let totalPlatesMade = 0;
        let loopANaturesTotal = 0;
        const CRAFT_TARGET = XP_99 - 91_000;
        const bankAmtLoopA = (id: number) => (q.st()?.bank?.items ?? []).find((i: any) => i.id === id)?.count ?? 0;

        for (let smithPass = 0; smithPass < 2; smithPass++) {
            const smithRem = Math.max(0, XP_99 - q.xp('Smithing'));
            const needIronBars = Math.ceil(smithRem / 937.5);
            const needPlates = Math.floor(needIronBars / 5);
            const loopBNatures = 52;
            const needAlchNatures = q.xp('Magic') < XP_99 ? needPlates : 0;
            const needNatures = needIronBars + needAlchNatures + loopBNatures;
            loopANaturesTotal = needNatures;

            if (smithPass > 0 && (part2Only || part3Only || (q.xp('Mining') >= XP_99 && q.xp('Smithing') >= XP_99))) {
                break;
            }

        if (!part2Only && !part3Only && (q.xp('Mining') < XP_99 || needIronBars > 0)) {
            // ------------------------------------------------------------------
            // Phase A0: Walk/Teleport from starting location to Varrock West Bank
            // ------------------------------------------------------------------
            const startZone = classifyLoopAPhaseA0Start(q.pos());
            if (startZone === 'legends_guild') {
                await walkTo(q, 2728, 3349, 2); // Outside Legends' Guild gate if needed
                const gate = q.findLoc(l => /gate/i.test(l.name) && l.x === 2728 && l.z === 3349);
                if (gate && (q.pos()?.worldZ ?? 0) >= 3350) {
                    await q.opLoc(gate, 1);
                    await waitTicks(q.s, 2);
                }
                await safeTeleWithStaff(q, 'varrock tele mining a1', 'magic:varrock_teleport', 3213, 3424, { required: false });
                await smartTravel(q, 'to varrock west bank a0', VARROCK_WEST_BANK);
            } else if (startZone === 'shilo_village') {
                let escaped = (await safeTeleWithStaff(q, 'varrock tele from shilo a0', 'magic:varrock_teleport', 3213, 3424, { required: false })).ok;
                if (!escaped) {
                    await walkTo(q, SHILO_BANK.x, SHILO_BANK.z, 2);
                    await openBankSafe(q, helpers);
                    await helpers.depositAllExceptIds(q, new Set([...PICKAXE_IDS, ID.chisel]));
                    const hasFireSrcBank = bankAmtLoopA(ID.staffOfFire) > 0 || bankAmtLoopA(ID.fireRune) >= 1;
                    await helpers.withdrawIds(q, [
                        ...(bankAmtLoopA(ID.lawRune) > 0 ? [{ id: ID.lawRune, amount: Math.min(2, bankAmtLoopA(ID.lawRune)) }] : []),
                        ...(bankAmtLoopA(ID.staffOfAir) > 0
                            ? [{ id: ID.staffOfAir, amount: 1 }]
                            : bankAmtLoopA(ID.airRune) >= 3 ? [{ id: ID.airRune, amount: Math.min(3, bankAmtLoopA(ID.airRune)) }] : []),
                        ...(bankAmtLoopA(ID.staffOfFire) > 0
                            ? [{ id: ID.staffOfFire, amount: 1 }]
                            : bankAmtLoopA(ID.fireRune) >= 1 ? [{ id: ID.fireRune, amount: 1 }] : []),
                        ...(!hasFireSrcBank && bankAmtLoopA(ID.staffOfWater) > 0 ? [{ id: ID.staffOfWater, amount: 1 }] : []),
                        ...(!hasFireSrcBank && bankAmtLoopA(ID.staffOfWater) === 0 && bankAmtLoopA(ID.waterRune) >= 2 ? [{ id: ID.waterRune, amount: 2 }] : []),
                    ]);
                    await helpers.closeBankChecked(q);
                    escaped = (await safeTeleWithStaff(q, 'varrock tele from shilo bank a0', 'magic:varrock_teleport', 3213, 3424, { required: false })).ok;
                    if (!escaped && classifyLoopAPhaseA0Start(q.pos()) === 'shilo_village') {
                        escaped = (await safeTeleWithStaff(q, 'falador tele from shilo bank a0', 'magic:falador_teleport', 2964, 3378, { required: false })).ok;
                    }
                    if (!escaped && classifyLoopAPhaseA0Start(q.pos()) === 'shilo_village') {
                        await safeTeleWithStaff(q, 'ardy tele from shilo bank a0', 'magic:ardougne_teleport', 2661, 3301, { required: false });
                    }
                }
                await smartTravel(q, 'to varrock west bank a0', VARROCK_WEST_BANK);
            } else if (startZone === 'mainland_far') {
                await safeTeleWithStaff(q, 'varrock tele mining a1', 'magic:varrock_teleport', 3213, 3424, { required: false });
                await smartTravel(q, 'to varrock west bank a0', VARROCK_WEST_BANK);
            }
            await walkTo(q, VARROCK_WEST_BANK.x, VARROCK_WEST_BANK.z, 2);

            // ==================================================================
            // Phase A1: Mining -> 99 (Varrock West 3-rock + 5/tick gem cutting)
            // ==================================================================
            await openBankSafe(q, helpers);
            await helpers.depositAllExceptIds(q, new Set([...PICKAXE_IDS, ID.chisel, 946, 1511]));
            if (smithPass === 0) {
                await ensureTransportWarchest(q, {
                    minCoins: 20_000,
                    targetCoins: 45_000,
                    minLaw: 40,
                    targetLaw: 100,
                    ensureStaves: true,
                    reopenBank: true,
                    craftJewellery: true,
                });
            }
            if (bestOwnedPickaxeId(q) !== 1275) {
                await ensureBestPickaxe(q, { reopenBank: true, dropObsolete: true });
            }
            const a1PickId = bestOwnedPickaxeId(q) ?? ID.runePick;
            const bankAmtA1 = (id: number) => (q.st()?.bank?.items ?? []).find((i: any) => i.id === id)?.count ?? 0;
            const hasChisel = bankAmtA1(ID.chisel) > 0 || q.has(ID.chisel);
            const hasKnife = bankAmtA1(946) > 0 || q.has(946);
            const bankNormLogs = bankAmtA1(1511);
            const hasNormLog = bankNormLogs > 0 || q.has(1511);
            const hasRunePick = a1PickId === 1275;
            const emBankStart = bankAmtA1(ID.emerald);
            const bankInitOres = bankAmtA1(ID.ironOre);
            const bankInitBars = bankAmtA1(ID.ironBar);
            const availNaturesA1 = q.cnt(ID.natureRune) + bankAmtA1(ID.natureRune);
            const hasNatTal = bankAmtA1(1462) > 0 || q.has(1462);
            const wornForgingA1 = (q.st()?.equipment ?? []).some((e: any) => e?.id === ID.ringOfForging) ? 1 : 0;
            const bankForgingRings = bankAmtA1(ID.ringOfForging) + q.cnt(ID.ringOfForging) + wornForgingA1;
            const hasRingMould = bankAmtA1(ID.ringMould) > 0;
            const hasFireEnchantSource = bankAmtA1(ID.staffOfFire) > 0
                || q.has(ID.staffOfFire)
                || (q.st()?.equipment ?? []).some((e: any) => e?.id === ID.staffOfFire)
                || bankAmtA1(ID.fireRune) >= 5;
            const availCosmicA1 = bankAmtA1(ID.cosmicRune) + q.cnt(ID.cosmicRune);
            const existingRubyRingsA1 = bankAmtA1(ID.rubyRing) + q.cnt(ID.rubyRing);
            const enchantableExistingRingsA1 = hasFireEnchantSource ? Math.min(existingRubyRingsA1, availCosmicA1) : 0;
            const remCosmicAfterExistingA1 = Math.max(0, availCosmicA1 - enchantableExistingRingsA1);
            const newCraftableRingsA1 = hasRingMould && hasFireEnchantSource
                ? Math.min(
                    bankAmtA1(ID.goldBar),
                    bankAmtA1(ID.ruby) + (hasChisel ? bankAmtA1(ID.uncutRuby) : 0),
                    remCosmicAfterExistingA1,
                )
                : 0;
            const craftableForgingRings = enchantableExistingRingsA1 + newCraftableRingsA1;
            const orePlan = computeLoopAIronOrePlan({
                smithingXp: q.xp('Smithing'),
                xpTarget: XP_99,
                bankedIronOres: bankInitOres,
                bankedIronBars: bankInitBars,
                availableNatures: availNaturesA1,
                hasNatureTalisman: hasNatTal,
                bankedForgingRings: bankForgingRings,
                craftableForgingRings,
            });
            await helpers.withdrawIds(q, [
                ...(q.has(a1PickId) || (q.st()?.equipment ?? []).some((e: any) => e?.id === a1PickId) ? [] : [{ id: a1PickId, amount: 1 }]),
                ...(hasChisel && !q.has(ID.chisel) ? [{ id: ID.chisel, amount: 1 }] : []),
                ...(!hasRunePick && hasKnife && hasNormLog && !q.has(946) ? [{ id: 946, amount: 1 }] : []),
                ...(!hasRunePick && hasKnife && hasNormLog && q.cnt(1511) < 3 ? [{ id: 1511, amount: Math.min(3 - q.cnt(1511), bankNormLogs) }] : []),
            ]);
            await helpers.closeBankChecked(q);

            const mStartTick = q.T();
            const mStartXp = q.xp('Mining');
            let oresMined = 0;
            let oresBanked = bankInitOres;
            let ironXpPerOre = 0;
            let mineTrips = 0;
            let westRocksCount = 0;

            const cutUncutGems = async () => {
                const chisel = q.inv().find((i: any) => i.id === ID.chisel);
                if (!chisel) return;
                const uncuts = q.inv().filter((i: any) => UNCUT_GEM_IDS.includes(i.id));
                if (uncuts.length === 0) return;
                await batchProcess5PerTick(q, uncuts, g =>
                    q.s.direct({ type: 'useItemOnItem', sourceSlot: chisel.slot, targetSlot: g.slot, reason: 'SDK' }),
                );
            };

            while (q.xp('Mining') < XP_99 || oresBanked < orePlan.needIronOres) {
                const needMoreBank = oresBanked < orePlan.needIronOres;
                const freeCap = Math.max(1, 28 - q.inv().length);
                const targetFreeSlots = needMoreBank ? Math.min(freeCap, orePlan.needIronOres - oresBanked) : 27;
                await walkTo(q, VARROCK_WEST_ROCKS.x, VARROCK_WEST_ROCKS.z, 2);

                const allIronRocks = (q.st()?.nearbyLocs ?? [])
                    .filter((l: any) => (l.id === 2092 || l.id === 2093) && l.x >= 3172 && l.x <= 3180 && l.z >= 3362 && l.z <= 3371)
                    .sort((a: any, b: any) => a.distance - b.distance);
                if (westRocksCount === 0) {
                    westRocksCount = allIronRocks.length;
                    console.log(`VARROCK_WEST_ROCKS count=${westRocksCount} coords=${allIronRocks.map((r: any) => `${r.x},${r.z}(${r.id})`).join(';')}`);
                    if (westRocksCount < 3) {
                        helpers.recordDiscrepancy(16, 'Loop A Varrock West Iron Rocks', '>= 3 iron rocks at 3175,3366', `found ${westRocksCount}`, 'bug', q.T());
                    }
                }

                let stall = 0;
                while (shouldContinueIronMiningTrip({
                    miningXp: q.xp('Mining'),
                    xpTarget: XP_99,
                    oresBanked,
                    needIronOres: orePlan.needIronOres,
                    invIronOres: q.cnt(ID.ironOre),
                    targetFreeSlots,
                    invLength: q.inv().length,
                    stall,
                    maxStall: 25,
                })) {
                    if (needMoreBank && (q.cnt(ID.ironOre) >= targetFreeSlots || q.inv().length >= 28)) break;
                    if (!needMoreBank && q.inv().length >= 28) {
                        await cutUncutGems();
                        const toDrop = q.inv().filter((i: any) => i.id === ID.ironOre);
                        if (toDrop.length > 0) {
                            await batchProcess5PerTick(q, toDrop, it => q.s.direct({ type: 'dropItem', slot: it.slot, reason: 'SDK' }));
                        }
                    }
                    await clearModals(q);
                    const rock = (q.st()?.nearbyLocs ?? [])
                        .filter((l: any) => (l.id === 2092 || l.id === 2093) && l.x >= 3172 && l.x <= 3180 && l.z >= 3362 && l.z <= 3371)
                        .sort((a: any, b: any) => a.distance - b.distance)[0];
                    if (!rock) {
                        await waitTicks(q.s, 1);
                        stall++;
                        continue;
                    }
                    const xpBefore = q.xp('Mining');
                    const oreBefore = q.cnt(ID.ironOre);
                    const px = q.pos()?.worldX ?? 0;
                    const pz = q.pos()?.worldZ ?? 0;
                    const rockCheb = Math.max(Math.abs(px - rock.x), Math.abs(pz - rock.z));
                    const runePickActive = q.has(ID.runePick) || (q.st()?.equipment ?? []).some((e: any) => e.id === ID.runePick);
                    if (!runePickActive && rockCheb <= 1 && q.has(946) && q.has(1511)) {
                        await threeTickCutCycle(q, {
                            family: 'delayed',
                            dropId: !needMoreBank && q.cnt(ID.ironOre) > 0 ? ID.ironOre : undefined,
                            interact: () => q.s.direct({ type: 'interactLoc', x: rock.x, z: rock.z, locId: rock.id, optionIndex: 1, reason: 'SDK 3t iron' }),
                        });
                    } else {
                        await q.s.direct({ type: 'interactLoc', x: rock.x, z: rock.z, locId: rock.id, optionIndex: 1, reason: 'SDK' });
                        // mining.rs2:76 continuous auto-mining swings until ore gained or rock depleted
                        await q.waitUntil(() => {
                            if (q.xp('Mining') > xpBefore || q.cnt(ID.ironOre) > oreBefore) return true;
                            const stillUp = (q.st()?.nearbyLocs ?? []).some((l: any) => l.x === rock.x && l.z === rock.z && l.id === rock.id);
                            return !stillUp;
                        }, 22);
                    }
                    const gained = q.xp('Mining') - xpBefore;
                    const gainedOre = q.cnt(ID.ironOre) - oreBefore;
                    if (gained > 0 || gainedOre > 0) {
                        if (ironXpPerOre === 0 && gained > 0) ironXpPerOre = gained;
                        const deltaOres = Math.max(1, gainedOre);
                        oresMined += deltaOres;
                        stall = 0;
                        if (!needMoreBank && q.cnt(ID.ironOre) > 0) {
                            const oreItem = q.inv().find((i: any) => i.id === ID.ironOre);
                            if (oreItem) await q.s.direct({ type: 'dropItem', slot: oreItem.slot, reason: 'SDK' });
                        }
                    } else {
                        stall++;
                    }
                }
                mineTrips++;
                if (q.cnt(ID.ironOre) > 0 && (needMoreBank || hasChisel)) {
                    const countNow = q.cnt(ID.ironOre);
                    await walkTo(q, VARROCK_WEST_BANK.x, VARROCK_WEST_BANK.z, 2);
                    await cutUncutGems();
                    await openBankSafe(q, helpers);
                    await helpers.depositAllExceptIds(q, new Set([...PICKAXE_IDS, ID.chisel, 946, 1511]));
                    if (needMoreBank) oresBanked += countNow;
                    await helpers.closeBankChecked(q);
                } else if (q.xp('Mining') < XP_99 || oresBanked < orePlan.needIronOres) {
                    await waitTicks(q.s, 1);
                }
                if (stall >= 25) throw new Error(`Mining stalled at Varrock West (oresMined=${oresMined})`);
            }

            // Optional Shilo 7-Rock Gem Mining pass when Emeralds < 10 (skipped when Crafting < CRAFT_TARGET since Phase A3 mines Shilo next)
            if (smithPass === 0 && hasChisel && emBankStart < 10 && q.xp('Crafting') >= CRAFT_TARGET) {
                try {
                    await openBankSafe(q, helpers);
                    const coinsBank = (q.st()?.bank?.items ?? []).find((i: any) => i.id === ID.coins)?.count ?? 0;
                    const lawBank = (q.st()?.bank?.items ?? []).find((i: any) => i.id === ID.lawRune)?.count ?? 0;
                    const airBank = (q.st()?.bank?.items ?? []).find((i: any) => i.id === ID.airRune)?.count ?? 0;
                    const watBank = (q.st()?.bank?.items ?? []).find((i: any) => i.id === ID.waterRune)?.count ?? 0;
                    const watStaffBank = (q.st()?.bank?.items ?? []).find((i: any) => i.id === ID.staffOfWater)?.count ?? 0;
                    if (coinsBank >= 200 && lawBank >= 4 && (watBank >= 4 || watStaffBank > 0)) {
                        await helpers.withdrawIds(q, [
                            { id: ID.coins, amount: Math.min(300, coinsBank) },
                            { id: ID.lawRune, amount: 4 },
                            ...(airBank > 0 ? [{ id: ID.airRune, amount: Math.min(12, airBank) }] : []),
                            ...(watBank > 0 ? [{ id: ID.waterRune, amount: Math.min(4, watBank) }] : []),
                            ...(watStaffBank > 0 ? [{ id: ID.staffOfWater, amount: 1 }] : []),
                        ]);
                        await helpers.closeBankChecked(q);
                        const teleGemRes = await safeTeleWithStaff(q, 'ardy tele shilo gems', 'magic:ardougne_teleport', 2661, 3301, {
                            required: false,
                        });
                        if (!teleGemRes.ok) {
                            await openBankSafe(q, helpers);
                            await helpers.depositAllExceptIds(q, new Set([]));
                            await helpers.closeBankChecked(q);
                        } else {
                        await walkTo(q, 2679, 3275, 2);
                        await q.talk('barnaby shilo gems', /captain barnaby/i, [/^yes please/i], () => (q.pos()?.worldX ?? 0) >= 2730, { x: 2679, z: 3275 }, 30);
                        if (q.lvl() === 1) {
                            const p = q.findLoc(l => /^gangplank$/i.test(l.name));
                            if (p) { await q.opLoc(p, q.opIndex(p, /cross/i)); await q.waitUntil(() => q.lvl() === 0, 10); }
                        }
                        await walkTo(q, 2779, 3213, 2);
                        await q.talk('hajedy shilo gems', /^hajedy$/i, [/yes please.*shilo/i], () => (q.pos()?.worldZ ?? 9999) < 3050, { x: 2779, z: 3213 }, 30);
                        const shiloGate = q.findLoc(l => /gate/i.test(l.name) && l.x >= 2814 && l.x <= 2818);
                        if (shiloGate && (q.pos()?.worldX ?? 0) < 2817) {
                            await q.opLoc(shiloGate, 1);
                            await q.waitUntil(() => (q.pos()?.worldX ?? 0) >= 2817, 8);
                        }
                        await walkTo(q, SHILO_GEM_ROCKS.x, SHILO_GEM_ROCKS.z, 2);
                        while (q.cnt(ID.emerald) < 10 && q.inv().length < 27) {
                            await cutUncutGems();
                            const gemRock = findActiveShiloGemRock(q.st()?.nearbyLocs);
                            if (!gemRock) break;
                            const xp0 = q.xp('Mining');
                            const invBefore = q.inv().length;
                            await q.s.direct({ type: 'interactLoc', x: gemRock.x, z: gemRock.z, locId: gemRock.id ?? SHILO_GEM_ROCK_ID, optionIndex: 1, reason: 'SDK' });
                            await q.waitUntil(() => q.xp('Mining') > xp0 || q.inv().length > invBefore || !(q.st()?.nearbyLocs ?? []).some((l: any) => l.x === gemRock.x && l.z === gemRock.z && l.id === SHILO_GEM_ROCK_ID), 35);
                        }
                        await walkTo(q, SHILO_BANK.x, SHILO_BANK.z, 2);
                        await cutUncutGems();
                        await openBankSafe(q, helpers);
                        await helpers.depositAllExceptIds(q, new Set([]));
                        await helpers.closeBankChecked(q);
                        }
                    } else {
                        await helpers.closeBankChecked(q);
                    }
                } catch {
                    // Best-effort Shilo emerald bonus; never block Loop A
                }
            }

            const miningTicks = q.T() - mStartTick;
            const miningGain = q.xp('Mining') - mStartXp;
            console.log(`LOOP_A_MINING ${JSON.stringify({
                startXp: mStartXp,
                endXp: q.xp('Mining'),
                level: helpers.skillLvl(q, 'Mining'),
                oresMined,
                oresBanked,
                ironXpPerOre,
                mineTrips,
                ticks: miningTicks,
                ticksPerOre: oresMined > 0 ? Number((miningTicks / oresMined).toFixed(2)) : 0,
                xpPerHr: xpPerHour(miningGain, miningTicks),
            })}`);

            if (oresMined > 0 && ironXpPerOre !== 875) {
                helpers.recordDiscrepancy(16, 'Loop A Iron Ore XP', '875 XP/ore', `${ironXpPerOre} XP/ore`, 'detail', q.T());
            }
            if (oresMined > 0 && miningTicks > 2500) {
                helpers.recordDiscrepancy(
                    16,
                    'Loop A Khazard Mining Ticks (L526)',
                    '~1,850t (506 ores @ ~3.8t/ore, 45t bank)',
                    `${miningTicks}t (${oresMined > 0 ? (miningTicks / oresMined).toFixed(2) : '0.00'}t/ore across ${mineTrips} Yanille bank trips)`,
                    'route',
                    q.T(),
                );
            }
        }

        if (!part3Only && needIronBars > 0) {
            // ==================================================================
            // Phase A2: Runecraft Nature + Fire Runes (zero shop hops) -> Superheat Item -> Smithing 99
            // ==================================================================
        await smartTravel(q, 'to varrock west bank a2', VARROCK_WEST_BANK);
        await openBankSafe(q, helpers);
        const needStaffOrFireBuy = !bankAmtLoopA(ID.staffOfFire) && !q.has(ID.staffOfFire) && !(q.st()?.equipment ?? []).some((e: any) => e?.id === ID.staffOfFire);
        await helpers.depositAllExceptIds(q, new Set([ID.coins, ID.natureRune, ID.staffOfFire, ID.fireRune]));
        const needNaturesBuy = Math.max(0, needNatures - q.cnt(ID.natureRune) - bankAmtLoopA(ID.natureRune));
        const needFireBuy = needStaffOrFireBuy ? Math.max(0, needIronBars * 4 - q.cnt(ID.fireRune) - bankAmtLoopA(ID.fireRune)) : 0;

        if (needNaturesBuy > 0 || needFireBuy > 0) {
            await runecraftRunePack(
                q,
                {
                    ...(needNaturesBuy > 0 ? { nature: needNaturesBuy } : {}),
                    ...(needFireBuy > 0 ? { fire: needFireBuy } : {}),
                },
                { reopenBank: true },
            );
            await smartTravel(q, 'to varrock west bank post rc a2', VARROCK_WEST_BANK);
        }

        // Superheat needIronBars Iron ores -> Iron bars
        await openBankSafe(q, helpers);
        const hasStaffA = bankAmtLoopA(ID.staffOfFire) > 0 || q.has(ID.staffOfFire) || (q.st()?.equipment ?? []).some((e: any) => e?.id === ID.staffOfFire);
        const availNaturesA = q.cnt(ID.natureRune) + bankAmtLoopA(ID.natureRune);
        const availFiresA = q.cnt(ID.fireRune) + bankAmtLoopA(ID.fireRune);
        await bankDepositAndWithdraw(
            q,
            helpers,
            new Set([ID.natureRune, ID.staffOfFire, ID.fireRune]),
            [
                ...(hasStaffA ? [{ id: ID.staffOfFire, amount: 1 }] : []),
                ...(!hasStaffA && availFiresA > 0 ? [{ id: ID.fireRune, amount: Math.min(needIronBars * 4, availFiresA) }] : []),
                ...(availNaturesA > 0 ? [{ id: ID.natureRune, amount: Math.min(needNatures, availNaturesA) }] : []),
            ],
        );
        if (q.has(ID.staffOfFire)) await helpers.equipById(q, ID.staffOfFire);

        const shStartTick = q.T();
        const shMagic0 = q.xp('Magic');
        const shSmith0 = q.xp('Smithing');
        let superheatsDone = 0;

        while (superheatsDone < needIronBars && q.cnt(ID.natureRune) > 0 && (hasStaffA || q.cnt(ID.fireRune) >= 4)) {
            await openBankSafe(q, helpers);
            const barInPack = q.inv().find((i: any) => i.id === ID.ironBar);
            if (barInPack) {
                await q.s.bot.depositItem(barInPack, -1);
                await waitTicks(q.s, 1);
            }
            const bankOre = (q.st()?.bank?.items ?? []).find((i: any) => i.id === ID.ironOre);
            const freeSlots = 28 - q.inv().length;
            const want = Math.min(freeSlots, needIronBars - superheatsDone, bankOre?.count ?? 0);
            if (want <= 0 || !bankOre) break;
            const oreBeforeW = q.cnt(ID.ironOre);
            await q.s.bot.withdrawItem(bankOre, want);
            await q.waitUntil(() => q.cnt(ID.ironOre) >= oreBeforeW + want, 10);
            await helpers.closeBankChecked(q);

            let stall = 0;
            let lastCastTick = -10;
            while (q.cnt(ID.ironOre) > 0 && q.cnt(ID.natureRune) > 0 && (hasStaffA || q.cnt(ID.fireRune) >= 4) && stall < 12) {
                await clearModals(q);
                const ore = q.inv().find((i: any) => i.id === ID.ironOre);
                if (!ore) break;
                const remDelay = 3 - (q.T() - lastCastTick);
                if (remDelay > 0) await waitTicks(q.s, remDelay);
                const xpBefore = q.xp('Magic');
                lastCastTick = q.T();
                await q.s.direct({ type: 'spellOnItem', slot: ore.slot, spellComponent: SUPERHEAT_COMP, reason: 'SDK' });
                await q.waitUntil(() => q.xp('Magic') > xpBefore, 4);
                const gain = q.xp('Magic') - xpBefore;
                if (gain > 0) {
                    superheatsDone++;
                    stall = 0;
                } else {
                    stall++;
                }
            }
            await waitTicks(q.s, 2); // Let any queued level-up dialog appear so openBankSafe clears it
            await clearModals(q);
            if (stall >= 12) throw new Error(`Superheat stalled at ${superheatsDone}`);
        }

        // Furnace fallback when Nature/Fire stock=0 left remaining Iron ore un-superheated
        await openBankSafe(q, helpers);
        const barsBankPostSh = bankAmtLoopA(ID.ironBar) + q.cnt(ID.ironBar);
        const oresBankPostSh = bankAmtLoopA(ID.ironOre) + q.cnt(ID.ironOre);
        if (barsBankPostSh < needIronBars && oresBankPostSh > 0) {
            await helpers.depositAllExceptIds(q, new Set([ID.ringOfForging]));
            if (bankAmtLoopA(ID.ringOfForging) > 0 && !q.has(ID.ringOfForging)) {
                await helpers.withdrawIds(q, [{ id: ID.ringOfForging, amount: 1 }]);
            }
            await helpers.withdrawIds(q, [
                ...(bankAmtLoopA(ID.lawRune) > 0 ? [{ id: ID.lawRune, amount: Math.min(4, bankAmtLoopA(ID.lawRune)) }] : []),
                ...(bankAmtLoopA(ID.airRune) > 0 ? [{ id: ID.airRune, amount: Math.min(12, bankAmtLoopA(ID.airRune)) }] : []),
                ...(bankAmtLoopA(ID.earthRune) > 0 ? [{ id: ID.earthRune, amount: Math.min(4, bankAmtLoopA(ID.earthRune)) }] : []),
                ...(bankAmtLoopA(ID.staffOfAir) > 0 ? [{ id: ID.staffOfAir, amount: 1 }] : []),
                ...(bankAmtLoopA(ID.staffOfEarth) > 0 ? [{ id: ID.staffOfEarth, amount: 1 }] : []),
            ]);
            await helpers.closeBankChecked(q);
            if (q.has(ID.ringOfForging)) await helpers.equipById(q, ID.ringOfForging);
            await safeTeleWithStaff(q, 'lumby tele furnace fallback', 'magic:lumbridge_teleport', 3222, 3218, { required: false });
            const AL_KHARID_BANK = { x: 3269, z: 3167 };
            const AL_KHARID_FURNACE = { x: 3274, z: 3186 };
            await walkTo(q, AL_KHARID_BANK.x, AL_KHARID_BANK.z, 2);

            // Craft & enchant Ruby rings -> Rings of Forging (140 guaranteed iron bars/ring)
            await openBankSafe(q, helpers);
            await helpers.depositAllExceptIds(q, new Set([]));
            const wornForgingNow = (q.st()?.equipment ?? []).some((e: any) => e?.id === ID.ringOfForging) ? 1 : 0;
            const remFurnaceBars = Math.max(0, needIronBars - (bankAmtLoopA(ID.ironBar) + q.cnt(ID.ironBar)));
            const ringsNeeded = Math.max(0, Math.ceil(remFurnaceBars / 140) - (bankAmtLoopA(ID.ringOfForging) + q.cnt(ID.ringOfForging) + wornForgingNow));
            const availGold = bankAmtLoopA(ID.goldBar);
            const availCutRuby = bankAmtLoopA(ID.ruby);
            const availUncutRuby = bankAmtLoopA(ID.chisel) > 0 ? bankAmtLoopA(ID.uncutRuby) : 0;
            const availCosmic = bankAmtLoopA(ID.cosmicRune);
            const hasFireStaffNow = bankAmtLoopA(ID.staffOfFire) > 0 || (q.st()?.equipment ?? []).some((e: any) => e?.id === ID.staffOfFire);
            const availFireEnchant = hasFireStaffNow ? 99 : Math.floor(bankAmtLoopA(ID.fireRune) / 5);
            const availExistingRubyRings = bankAmtLoopA(ID.rubyRing);
            const wantEnchantExisting = Math.min(ringsNeeded, availExistingRubyRings, availCosmic, availFireEnchant);
            const remRingsAfterExisting = Math.max(0, ringsNeeded - wantEnchantExisting);
            const remCosmicForCraft = Math.max(0, availCosmic - wantEnchantExisting);
            const remFireEnchantForCraft = Math.max(0, availFireEnchant - wantEnchantExisting);
            const wantCraftRings = bankAmtLoopA(ID.ringMould) > 0
                ? Math.min(remRingsAfterExisting, availGold, availCutRuby + availUncutRuby, remCosmicForCraft, remFireEnchantForCraft)
                : 0;
            const wantTotalEnchant = wantEnchantExisting + wantCraftRings;
            if (wantTotalEnchant > 0) {
                const useCut = Math.min(wantCraftRings, availCutRuby);
                const useUncut = wantCraftRings - useCut;
                await helpers.withdrawIds(q, [
                    ...(wantEnchantExisting > 0 ? [{ id: ID.rubyRing, amount: wantEnchantExisting }] : []),
                    ...(wantCraftRings > 0 ? [
                        { id: ID.ringMould, amount: 1 },
                        { id: ID.goldBar, amount: wantCraftRings },
                        ...(useCut > 0 ? [{ id: ID.ruby, amount: useCut }] : []),
                        ...(useUncut > 0 ? [{ id: ID.uncutRuby, amount: useUncut }, { id: ID.chisel, amount: 1 }] : []),
                    ] : []),
                    { id: ID.cosmicRune, amount: wantTotalEnchant },
                    ...(hasFireStaffNow
                        ? (bankAmtLoopA(ID.staffOfFire) > 0 ? [{ id: ID.staffOfFire, amount: 1 }] : [])
                        : [{ id: ID.fireRune, amount: wantTotalEnchant * 5 }]),
                ]);
                await helpers.closeBankChecked(q);
                if (wantCraftRings > 0 && useUncut > 0 && q.has(ID.chisel)) {
                    const chisel = q.inv().find((i: any) => i.id === ID.chisel);
                    const uncuts = q.inv().filter((i: any) => i.id === ID.uncutRuby);
                    if (chisel && uncuts.length > 0) {
                        await batchProcess5PerTick(q, uncuts, g =>
                            q.s.direct({ type: 'useItemOnItem', sourceSlot: chisel.slot, targetSlot: g.slot, reason: 'SDK cut ruby ring' }),
                        );
                    }
                }
                if (q.has(ID.staffOfFire)) await helpers.equipById(q, ID.staffOfFire);
                if (wantCraftRings > 0) {
                    await walkTo(q, AL_KHARID_FURNACE.x, AL_KHARID_FURNACE.z, 2);
                    const jewFurnace = q.findLoc(l => /furnace/i.test(l.name) && l.distance <= 8);
                    if (jewFurnace && q.has(ID.goldBar) && q.has(ID.ruby)) {
                        await q.useOnLoc(ID.goldBar, jewFurnace);
                        await q.waitUntil(() => !!q.st()?.modalOpen, 10);
                        const ringOp = wantCraftRings > 5 ? 3 : wantCraftRings > 1 ? 2 : 1;
                        await q.s.direct({ type: 'clickComponentWithOption', componentId: 4233, optionIndex: ringOp, slot: 3, reason: 'SDK craft ruby ring' });
                        await q.waitUntil(() => q.cnt(ID.rubyRing) >= wantTotalEnchant, 20);
                        await clearModals(q);
                    }
                }
                await clearModals(q);
                let lastEnchantTick = -10;
                let enchantStall = 0;
                while (q.has(ID.rubyRing) && q.has(ID.cosmicRune) && enchantStall < 6) {
                    await clearModals(q);
                    const ring = q.inv().find((i: any) => i.id === ID.rubyRing);
                    if (!ring) break;
                    const remDelay = 3 - (q.T() - lastEnchantTick);
                    if (remDelay > 0) await waitTicks(q.s, remDelay);
                    const beforeForging = q.cnt(ID.ringOfForging);
                    lastEnchantTick = q.T();
                    await q.s.direct({ type: 'spellOnItem', slot: ring.slot, spellComponent: ENCHANT_LVL3_COMP, reason: 'SDK enchant ruby ring' });
                    await q.waitUntil(() => q.cnt(ID.ringOfForging) > beforeForging, 5);
                    if (q.cnt(ID.ringOfForging) > beforeForging) {
                        enchantStall = 0;
                    } else {
                        enchantStall++;
                    }
                }
                await clearModals(q);
                if (q.has(ID.ringOfForging)) await helpers.equipById(q, ID.ringOfForging).catch(() => {});
                if (wantCraftRings > 0) {
                    await walkTo(q, AL_KHARID_BANK.x, AL_KHARID_BANK.z, 2);
                }
                await openBankSafe(q, helpers);
                await helpers.depositAllExceptIds(q, new Set([]));
            }
            await helpers.closeBankChecked(q);

            while (true) {
                await openBankSafe(q, helpers);
                const curBars = bankAmtLoopA(ID.ironBar) + q.cnt(ID.ironBar);
                let curOres = bankAmtLoopA(ID.ironOre);
                if (curBars >= needIronBars || curOres <= 0) {
                    await helpers.depositAllExceptIds(q, new Set([]));
                    await helpers.withdrawIds(q, [
                        ...(bankAmtLoopA(ID.lawRune) > 0 ? [{ id: ID.lawRune, amount: 1 }] : []),
                        ...(bankAmtLoopA(ID.staffOfAir) > 0
                            ? [{ id: ID.staffOfAir, amount: 1 }]
                            : bankAmtLoopA(ID.airRune) >= 3 ? [{ id: ID.airRune, amount: 3 }] : []),
                        ...(bankAmtLoopA(ID.staffOfFire) > 0
                            ? [{ id: ID.staffOfFire, amount: 1 }]
                            : bankAmtLoopA(ID.fireRune) >= 1 ? [{ id: ID.fireRune, amount: 1 }] : []),
                    ]);
                    await helpers.closeBankChecked(q);
                    break;
                }
                await helpers.depositAllExceptIds(q, new Set([]));
                const wearingForging = (q.st()?.equipment ?? []).some((e: any) => e?.id === ID.ringOfForging);
                if (!wearingForging && (bankAmtLoopA(ID.ringOfForging) > 0 || q.has(ID.ringOfForging))) {
                    if (!q.has(ID.ringOfForging)) await helpers.withdrawIds(q, [{ id: ID.ringOfForging, amount: 1 }]);
                    await helpers.closeBankChecked(q);
                    await helpers.equipById(q, ID.ringOfForging).catch(() => {});
                    await openBankSafe(q, helpers);
                    await helpers.depositAllExceptIds(q, new Set([]));
                    curOres = bankAmtLoopA(ID.ironOre);
                }
                const takeOres = Math.min(28, curOres);
                await helpers.withdrawIds(q, [{ id: ID.ironOre, amount: takeOres }]);
                await helpers.closeBankChecked(q);
                await walkTo(q, AL_KHARID_FURNACE.x, AL_KHARID_FURNACE.z, 2);
                const furnace = q.findLoc(l => /furnace/i.test(l.name) && l.distance <= 6);
                if (furnace) {
                    for (let fTry = 0; fTry < 40 && q.has(ID.ironOre); fTry++) {
                        const ore = q.inv().find((i: any) => i.id === ID.ironOre);
                        if (!ore) break;
                        const prevOre = q.cnt(ID.ironOre);
                        await q.s.direct({ type: 'useItemOnLoc', itemSlot: ore.slot, x: furnace.x, z: furnace.z, locId: furnace.id, reason: 'SDK furnace iron' });
                        await q.waitUntil(() => q.cnt(ID.ironOre) < prevOre || q.dialogOpen(), 10);
                        await clearModals(q);
                    }
                }
                await walkTo(q, AL_KHARID_BANK.x, AL_KHARID_BANK.z, 2);
            }
            await smartTravel(q, 'to varrock west bank post furnace a1', VARROCK_WEST_BANK);
        } else {
            await helpers.closeBankChecked(q);
        }

        const shTicks = q.T() - shStartTick;
        const shMagicGain = q.xp('Magic') - shMagic0;
        const shSmithGain = q.xp('Smithing') - shSmith0;
        console.log(`LOOP_A_SUPERHEAT ${JSON.stringify({
            casts: superheatsDone,
            magicStart: shMagic0,
            magicEnd: q.xp('Magic'),
            magicLevel: helpers.skillLvl(q, 'Magic'),
            magicXpPerCast: superheatsDone > 0 ? Number((shMagicGain / superheatsDone).toFixed(2)) : 0,
            smithXpPerCast: superheatsDone > 0 ? Number((shSmithGain / superheatsDone).toFixed(2)) : 0,
            ticks: shTicks,
            ticksPerCast: superheatsDone > 0 ? Number((shTicks / superheatsDone).toFixed(2)) : 0,
            magicXpHr: xpPerHour(shMagicGain, shTicks),
        })}`);

        if (q.xp('Magic') < XP_99) {
            helpers.recordDiscrepancy(16, 'Loop A Magic 99 via Superheats', '>= 998,458 XP', `${q.xp('Magic')} XP`, 'bug', q.T());
        }

        // Smith Iron platebodies + Iron daggers at Varrock West Anvil (3188,3426)
        const smStartTick = q.T();
        const smXp0 = q.xp('Smithing');
        let platesMade = 0;
        let barsUsed = 0;

        await openBankSafe(q, helpers);
        const availNaturesSm = q.cnt(ID.natureRune) + bankAmtLoopA(ID.natureRune);
        const barsToSmith = Math.min(
            bankAmtLoopA(ID.ironBar) + q.cnt(ID.ironBar),
            Math.ceil(Math.max(0, XP_99 - q.xp('Smithing')) / 625),
        );
        await bankDepositAndWithdraw(
            q,
            helpers,
            new Set([ID.hammer, ID.natureRune]),
            [
                { id: ID.hammer, amount: 1 },
                ...(availNaturesSm > 0 && needAlchNatures > 0 ? [{ id: ID.natureRune, amount: Math.min(needAlchNatures, availNaturesSm) }] : []),
            ],
        );

        while (barsUsed < barsToSmith && q.xp('Smithing') < XP_99) {
            await openBankSafe(q, helpers);
            const plateInPack = q.inv().find((i: any) => i.id === ID.ironPlatebody);
            if (plateInPack) {
                await q.s.bot.depositItem(plateInPack, -1);
                await waitTicks(q.s, 1);
            }
            const dagInPack = q.inv().find((i: any) => i.id === ID.ironDagger);
            if (dagInPack) {
                await q.s.bot.depositItem(dagInPack, -1);
                await waitTicks(q.s, 1);
            }
            const bankBar = (q.st()?.bank?.items ?? []).find((i: any) => i.id === ID.ironBar);
            const remBars = barsToSmith - barsUsed;
            const freeSlots = 28 - q.inv().length;
            const max5 = Math.floor(Math.min(freeSlots, remBars) / 5) * 5;
            const take = remBars >= 5 ? max5 : Math.min(freeSlots, remBars);
            if (!bankBar || bankBar.count < take || take <= 0) break;
            const barsBeforeW = q.cnt(ID.ironBar);
            await q.s.bot.withdrawItem(bankBar, take);
            await q.waitUntil(() => q.cnt(ID.ironBar) >= barsBeforeW + take, 10);
            await helpers.closeBankChecked(q);

            await walkTo(q, VARROCK_WEST_ANVIL.x, VARROCK_WEST_ANVIL.z, 2);
            const bar = q.inv().find((i: any) => i.id === ID.ironBar)!;
            const anvil = q.findLoc(l => /^anvil$/i.test(l.name) && l.distance <= 8);
            if (!anvil) throw new Error('Varrock West anvil not found');
            await q.s.direct({ type: 'useItemOnLoc', itemSlot: bar.slot, x: anvil.x, z: anvil.z, locId: anvil.id, reason: 'SDK' });
            await q.waitUntil(() => !!q.st()?.interface?.isOpen, 15);

            if (take >= 5) {
                const barsBefore = q.cnt(ID.ironBar);
                const wantPlates = Math.floor(take / 5);
                const op = wantPlates === 1 ? 1 : wantPlates <= 5 ? 2 : 3;
                await q.s.direct({
                    type: 'clickComponentWithOption',
                    componentId: SMITH_PLATE_COMP,
                    optionIndex: op,
                    slot: SMITH_PLATE_SLOT,
                    reason: 'SDK',
                });
                await q.waitUntil(() => q.cnt(ID.ironBar) < 5, 50);
                const spent = barsBefore - q.cnt(ID.ironBar);
                barsUsed += spent;
                platesMade += Math.floor(spent / 5);
            } else {
                const barsBefore = q.cnt(ID.ironBar);
                await q.s.direct({
                    type: 'clickComponentWithOption',
                    componentId: SMITH_DAGGER_COMP,
                    optionIndex: 1,
                    slot: SMITH_DAGGER_SLOT,
                    reason: 'SDK',
                });
                await q.waitUntil(() => q.cnt(ID.ironBar) < barsBefore, 20);
                barsUsed += barsBefore - q.cnt(ID.ironBar);
            }
            await walkTo(q, VARROCK_WEST_BANK.x, VARROCK_WEST_BANK.z, 2);
        }

        const smTicks = q.T() - smStartTick;
        const smGain = q.xp('Smithing') - smXp0;
        console.log(`LOOP_A_SMITHING ${JSON.stringify({
            barsUsed,
            platesMade,
            smithStart: smXp0,
            smithEnd: q.xp('Smithing'),
            smithLevel: helpers.skillLvl(q, 'Smithing'),
            xpPerBar: barsUsed > 0 ? Number((smGain / barsUsed).toFixed(2)) : 0,
            ticks: smTicks,
            ticksPerBar: barsUsed > 0 ? Number((smTicks / barsUsed).toFixed(2)) : 0,
            xpPerHr: xpPerHour(smGain, smTicks),
        })}`);
        totalPlatesMade += platesMade;

        if (smithPass === 0 && !part2Only && q.xp('Smithing') < XP_99) {
            continue;
        }
        if (q.xp('Smithing') < XP_99) {
            helpers.recordDiscrepancy(16, 'Loop A Smithing 99', '>= 998,458 XP', `${q.xp('Smithing')} XP`, 'bug', q.T());
        }
        }
        } // end smithPass

        // Skip Iron Platebody High Alch when Magic >= 99 (negative/neutral GP vs Nature scaling and 0 Magic XP)
        if (!part3Only && q.xp('Magic') < XP_99 && totalPlatesMade > 0) {
            await openBankSafe(q, helpers);
            const hasStaffAlch = bankAmtLoopA(ID.staffOfFire) > 0 || q.has(ID.staffOfFire) || (q.st()?.equipment ?? []).some((e: any) => e?.id === ID.staffOfFire);
            const availNaturesAlch = q.cnt(ID.natureRune) + bankAmtLoopA(ID.natureRune);
            const availFiresAlch = q.cnt(ID.fireRune) + bankAmtLoopA(ID.fireRune);
            await bankDepositAndWithdraw(
                q,
                helpers,
                new Set([ID.natureRune, ID.coins, ID.staffOfFire, ID.fireRune]),
                [
                    ...(hasStaffAlch ? [{ id: ID.staffOfFire, amount: 1 }] : []),
                    ...(!hasStaffAlch && availFiresAlch > 0 ? [{ id: ID.fireRune, amount: Math.min(totalPlatesMade * 5, availFiresAlch) }] : []),
                    ...(availNaturesAlch > 0 ? [{ id: ID.natureRune, amount: Math.min(Math.max(totalPlatesMade, 1), availNaturesAlch) }] : []),
                ],
            );
            if (q.has(ID.staffOfFire)) await helpers.equipById(q, ID.staffOfFire);
            const alchStartTick = q.T();
            const gpBeforeAlch = q.cnt(ID.coins);
            let alched = 0;
            while (alched < totalPlatesMade && q.cnt(ID.natureRune) > 0 && (hasStaffAlch || q.cnt(ID.fireRune) >= 5)) {
                await openBankSafe(q, helpers);
                const bankPlate = (q.st()?.bank?.items ?? []).find((i: any) => i.id === ID.ironPlatebody);
                if (!bankPlate || bankPlate.count === 0) {
                    await helpers.closeBankChecked(q);
                    break;
                }
                const want = bankPlate.count;
                const beforeTotal = q.cnt(ID.ironPlatebody) + q.cnt(ID.ironPlatebodyNote);
                await q.s.bot.withdrawItem(bankPlate, want, { asNote: true });
                await q.waitUntil(() => q.cnt(ID.ironPlatebody) + q.cnt(ID.ironPlatebodyNote) > beforeTotal, 10);
                await helpers.closeBankChecked(q);

                let stall = 0;
                while ((q.cnt(ID.ironPlatebodyNote) > 0 || q.cnt(ID.ironPlatebody) > 0) && q.cnt(ID.natureRune) > 0 && (hasStaffAlch || q.cnt(ID.fireRune) >= 5) && stall < 6) {
                    await clearModals(q);
                    const plate = q.inv().find((i: any) => i.id === ID.ironPlatebodyNote || i.id === ID.ironPlatebody);
                    if (!plate) break;
                    const gp0 = q.cnt(ID.coins);
                    const plates0 = q.cnt(plate.id);
                    const castTick = q.T();
                    await q.s.direct({ type: 'spellOnItem', slot: plate.slot, spellComponent: HIGH_ALCH_COMP, reason: 'SDK' });
                    await q.waitUntil(() => q.cnt(ID.coins) > gp0 || q.cnt(plate.id) < plates0, 5);
                    if (q.cnt(ID.coins) > gp0 || q.cnt(plate.id) < plates0) {
                        alched++;
                        stall = 0;
                        // alchemy.rs2 runs p_delay(4) (5 ticks from cast); wait remaining delay so next cast hits 5t/cast with 0 stalls
                        const waitRem = Math.max(0, 5 - (q.T() - castTick));
                        if (waitRem > 0) await waitTicks(q.s, waitRem);
                        await clearModals(q);
                    } else {
                        stall++;
                        if (stall === 1 || stall === 5) {
                            const msgs = (q.st()?.gameMessages ?? []).slice(-3).map((m: any) => m.text);
                            console.log(`ALCH_STALL stall=${stall} t=${q.T()} alched=${alched} anim=${q.st()?.player?.animId} dlg=${q.st()?.dialog?.isOpen} iface=${q.st()?.interface?.isOpen} nat=${q.cnt(ID.natureRune)} eq=${(q.st()?.equipment ?? []).map((e: any) => e.id).join(',')} msgs=${JSON.stringify(msgs)}`);
                        }
                        await waitTicks(q.s, 2);
                    }
                }
                if (stall >= 6) throw new Error(`High Alch stalled at alched=${alched}/${totalPlatesMade}`);
            }
            const alchGpGain = q.cnt(ID.coins) - gpBeforeAlch;
            console.log(`LOOP_A_ALCH ${JSON.stringify({
                alched,
                gpGain: alchGpGain,
                gpPerPlate: alched > 0 ? alchGpGain / alched : 0,
                ticks: q.T() - alchStartTick,
            })}`);
        }

        // ==================================================================
        // Phase A3: Crafting 90 -> 99 via Banked Uncut Gems + Shilo 7-Rock Gem Mining + 5/t Walk-Cut + Fly Fish Interleave
        // ==================================================================
        if (q.xp('Crafting') < CRAFT_TARGET) {
            if (q.cheb(SHILO_BANK.x, SHILO_BANK.z) <= 80) {
                await walkTo(q, SHILO_BANK.x, SHILO_BANK.z, 2);
            } else if (q.cheb(VARROCK_WEST_BANK.x, VARROCK_WEST_BANK.z) > 8) {
                await smartTravel(q, 'to varrock west bank a3', VARROCK_WEST_BANK);
            }
            await openBankSafe(q, helpers);
            const craftStartTick = q.T();
            const craftStartXp = q.xp('Crafting');
            let gemsCut = 0;
            let emeraldsBanked = 0;
            const bankAmtInitA3 = (id: number) => (q.st()?.bank?.items ?? []).find((i: any) => i.id === id)?.count ?? 0;
            const hasChiselA3 = bankAmtInitA3(ID.chisel) > 0 || q.has(ID.chisel);
            if (hasChiselA3) {
                const cutOrder = [
                    ID.uncutDiamond, ID.uncutRuby, ID.uncutEmerald, ID.uncutSapphire,
                    ID.uncutTopaz, ID.uncutJade, ID.uncutOpal,
                ];
                for (let pass = 0; pass < 20 && q.xp('Crafting') < CRAFT_TARGET; pass++) {
                    const totalBankUncut = cutOrder.reduce((sum, id) => sum + bankAmtInitA3(id), 0);
                    if (totalBankUncut <= 0) break;
                    await helpers.depositAllExceptIds(q, new Set([ID.chisel]));
                    if (!q.has(ID.chisel)) {
                        await helpers.withdrawIds(q, [{ id: ID.chisel, amount: 1 }]);
                    }
                    let freeSlots = Math.max(0, 28 - q.inv().length);
                    const withdrawGems: Array<{ id: number; amount: number }> = [];
                    for (const gid of cutOrder) {
                        if (freeSlots <= 0) break;
                        const cnt = bankAmtInitA3(gid);
                        if (cnt > 0) {
                            const take = Math.min(cnt, freeSlots);
                            withdrawGems.push({ id: gid, amount: take });
                            freeSlots -= take;
                        }
                    }
                    if (withdrawGems.length === 0) break;
                    await helpers.withdrawIds(q, withdrawGems);
                    await helpers.closeBankChecked(q);
                    const chisel = q.inv().find((i: any) => i.id === ID.chisel);
                    const uncuts = q.inv().filter((i: any) => UNCUT_GEM_IDS.includes(i.id));
                    if (chisel && uncuts.length > 0) {
                        const done = await batchProcess5PerTick(q, uncuts, g =>
                            q.s.direct({ type: 'useItemOnItem', sourceSlot: chisel.slot, targetSlot: g.slot, reason: 'SDK' }),
                        );
                        gemsCut += done;
                    }
                    await openBankSafe(q, helpers);
                    await helpers.depositAllExceptIds(q, new Set([ID.chisel]));
                }
            }
            if (q.xp('Crafting') >= CRAFT_TARGET) {
                await helpers.depositAllExceptIds(q, new Set([]));
                if (q.cheb(SHILO_BANK.x, SHILO_BANK.z) <= 80) {
                    const hasFireSrcA3 = bankAmtInitA3(ID.staffOfFire) > 0 || (q.st()?.equipment ?? []).some((e: any) => e?.id === ID.staffOfFire);
                    await helpers.withdrawIds(q, [
                        ...(bankAmtInitA3(ID.lawRune) > 0 ? [{ id: ID.lawRune, amount: Math.min(2, bankAmtInitA3(ID.lawRune)) }] : []),
                        ...(bankAmtInitA3(ID.staffOfAir) > 0
                            ? [{ id: ID.staffOfAir, amount: 1 }]
                            : bankAmtInitA3(ID.airRune) >= 3 ? [{ id: ID.airRune, amount: Math.min(6, bankAmtInitA3(ID.airRune)) }] : []),
                        ...(!hasFireSrcA3 && bankAmtInitA3(ID.fireRune) >= 1 ? [{ id: ID.fireRune, amount: Math.min(2, bankAmtInitA3(ID.fireRune)) }] : []),
                    ]);
                }
                await helpers.closeBankChecked(q);
                const craftTicks = q.T() - craftStartTick;
                const craftGain = q.xp('Crafting') - craftStartXp;
                console.log(`LOOP_A_CRAFTING ${JSON.stringify({
                    method: 'BANKED_UNCUT_GEMS',
                    gemsCut,
                    emeraldsBanked,
                    craftStart: craftStartXp,
                    craftEnd: q.xp('Crafting'),
                    xpGain: craftGain,
                    ticks: craftTicks,
                    xpPerHr: xpPerHour(craftGain, craftTicks),
                })}`);
            } else {
            await helpers.depositAllExceptIds(q, new Set([ID.coins, ...PICKAXE_IDS, ID.chisel, ID.knife, ID.logs, ID.flyRod, ID.feather]));
            if (bestOwnedPickaxeId(q) !== 1275) {
                await ensureBestPickaxe(q, { reopenBank: true, dropObsolete: true });
            }
            const a3PickId = bestOwnedPickaxeId(q) ?? ID.runePick;
            const bankAmt = (id: number) => (q.st()?.bank?.items ?? []).find((i: any) => i.id === id)?.count ?? 0;
            const buyFeathers = q.cnt(ID.feather) + bankAmt(ID.feather) < 300;
            await helpers.withdrawIds(q, [
                ...(q.has(ID.coins) ? [] : bankAmt(ID.coins) > 0 ? [{ id: ID.coins, amount: Math.min(5000, bankAmt(ID.coins)) }] : []),
                ...(q.has(a3PickId) || (q.st()?.equipment ?? []).some((e: any) => e?.id === a3PickId) ? [] : [{ id: a3PickId, amount: 1 }]),
                ...(q.has(ID.chisel) ? [] : [{ id: ID.chisel, amount: 1 }]),
                ...(q.has(ID.knife) ? [] : bankAmt(ID.knife) > 0 ? [{ id: ID.knife, amount: 1 }] : []),
                ...(q.has(ID.logs) ? [] : bankAmt(ID.logs) > 0 ? [{ id: ID.logs, amount: 1 }] : []),
                ...(q.has(ID.flyRod) ? [] : bankAmt(ID.flyRod) > 0 ? [{ id: ID.flyRod, amount: 1 }] : []),
                ...(bankAmt(ID.feather) > 0 && q.cnt(ID.feather) < 500 ? [{ id: ID.feather, amount: Math.min(500, bankAmt(ID.feather)) }] : []),
                ...(bankAmt(ID.airRune) > 0 ? [{ id: ID.airRune, amount: Math.min(20, bankAmt(ID.airRune)) }] : []),
                ...(bankAmt(ID.waterRune) > 0 ? [{ id: ID.waterRune, amount: Math.min(10, bankAmt(ID.waterRune)) }] : []),
                ...(bankAmt(ID.lawRune) > 0 ? [{ id: ID.lawRune, amount: Math.min(10, bankAmt(ID.lawRune)) }] : []),
                ...(bankAmt(ID.staffOfWater) > 0 ? [{ id: ID.staffOfWater, amount: 1 }] : []),
                ...(bankAmt(ID.staffOfAir) > 0 ? [{ id: ID.staffOfAir, amount: 1 }] : []),
            ]);
            await helpers.closeBankChecked(q);

            if (q.cheb(SHILO_BANK.x, SHILO_BANK.z) > 120) {
                await safeTeleWithStaff(q, 'ardy tele shilo a3', 'magic:ardougne_teleport', 2661, 3301);
                await walkTo(q, 2679, 3275, 2);
                await q.talk('barnaby a3', /captain barnaby/i, [/^yes please/i], () => (q.pos()?.worldX ?? 0) >= 2730, { x: 2679, z: 3275 }, 30);
                if (q.lvl() === 1) {
                    const p = q.findLoc(l => /^gangplank$/i.test(l.name));
                    if (p) { await q.opLoc(p, q.opIndex(p, /cross/i)); await q.waitUntil(() => q.lvl() === 0, 10); }
                }
                await walkTo(q, 2779, 3213, 2);
                await q.talk('hajedy a3', /^hajedy$/i, [/yes please.*shilo/i], () => (q.pos()?.worldZ ?? 9999) < 3050, { x: 2779, z: 3213 }, 30);
                const shiloGate = q.findLoc(l => /gate/i.test(l.name) && l.x >= 2814 && l.x <= 2818);
                if (shiloGate && (q.pos()?.worldX ?? 0) < 2817) {
                    await q.opLoc(shiloGate, 1);
                    await q.waitUntil(() => (q.pos()?.worldX ?? 0) >= 2817, 8);
                }
            }
            if ((buyFeathers || q.cnt(ID.feather) < 300) && q.cnt(ID.coins) >= 50) {
                await walkTo(q, 2870, 2972, 2);
                await buyShopResilient(q, /^fernahei$/i, [{ id: ID.feather, wantTotal: 800, stackable: true }]).catch(() => {});
            }
            if (q.cnt(ID.feather) < 300 && q.cnt(ID.coins) >= 100) {
                await safeTeleWithStaff(q, 'lumby tele feathers a3', 'magic:lumbridge_teleport', 3221, 3218, { required: false });
                await walkTo(q, 3013, 3225, 3);
                await buyShopResilient(q, /^gerrant$/i, [{ id: ID.feather, wantTotal: 400, stackable: true }]).catch(() => {});
                await safeTeleWithStaff(q, 'ardy tele back shilo a3', 'magic:ardougne_teleport', 2661, 3301, { required: false });
                await walkTo(q, 2679, 3275, 2);
                await q.talk('barnaby a3b', /captain barnaby/i, [/^yes please/i], () => (q.pos()?.worldX ?? 0) >= 2730, { x: 2679, z: 3275 }, 30);
                if (q.lvl() === 1) {
                    const p = q.findLoc(l => /^gangplank$/i.test(l.name));
                    if (p) { await q.opLoc(p, q.opIndex(p, /cross/i)); await q.waitUntil(() => q.lvl() === 0, 10); }
                }
                await walkTo(q, 2779, 3213, 2);
                await q.talk('hajedy a3b', /^hajedy$/i, [/yes please.*shilo/i], () => (q.pos()?.worldZ ?? 9999) < 3050, { x: 2779, z: 3213 }, 30);
                const shiloGate = q.findLoc(l => /gate/i.test(l.name) && l.x >= 2814 && l.x <= 2818);
                if (shiloGate && (q.pos()?.worldX ?? 0) < 2817) {
                    await q.opLoc(shiloGate, 1);
                    await q.waitUntil(() => (q.pos()?.worldX ?? 0) >= 2817, 8);
                }
            }

            const cutGems5PerTick = async () => {
                const chisel = q.inv().find((i: any) => i.id === ID.chisel);
                if (!chisel) return;
                const uncuts = q.inv().filter((i: any) => UNCUT_GEM_IDS.includes(i.id));
                if (uncuts.length === 0) return;
                const done = await batchProcess5PerTick(q, uncuts, g =>
                    q.s.direct({ type: 'useItemOnItem', sourceSlot: chisel.slot, targetSlot: g.slot, reason: 'SDK' }),
                );
                gemsCut += done;
            };
            const weaveCutStep = () => {
                const chisel = q.inv().find((i: any) => i.id === ID.chisel);
                if (!chisel) return;
                const uncuts = q.inv().filter((i: any) => UNCUT_GEM_IDS.includes(i.id)).slice(0, 5);
                for (const g of uncuts) {
                    void q.s.direct({ type: 'useItemOnItem', sourceSlot: chisel.slot, targetSlot: g.slot, reason: 'SDK' });
                }
            };
            const findGemRock = () => findActiveShiloGemRock(q.st()?.nearbyLocs);
            const dropJunkItems = async (ids: readonly number[]) => {
                const junk = q.inv().filter((i: any) => ids.includes(i.id));
                if (junk.length === 0) return;
                await batchProcess5PerTick(q, junk, item =>
                    q.s.direct({ type: 'dropItem', slot: item.slot, reason: 'SDK shilo drop junk' }),
                );
            };

            while (q.xp('Crafting') < CRAFT_TARGET) {
                await walkWithWeave(q, () => walkTo(q, SHILO_GEM_ROCKS.x, SHILO_GEM_ROCKS.z, 2), weaveCutStep);
                while (q.xp('Crafting') < CRAFT_TARGET && q.inv().length < 27) {
                    const gemRock = findGemRock();
                    if (!gemRock) break;
                    const xp0 = q.xp('Mining');
                    const invBefore = q.inv().length;
                    weaveCutStep();
                    await q.s.direct({ type: 'interactLoc', x: gemRock.x, z: gemRock.z, locId: gemRock.id ?? SHILO_GEM_ROCK_ID, optionIndex: 1, reason: 'SDK' });
                    await q.waitUntil(() => q.xp('Mining') > xp0 || q.inv().length > invBefore || !(q.st()?.nearbyLocs ?? []).some((l: any) => l.x === gemRock.x && l.z === gemRock.z && l.id === SHILO_GEM_ROCK_ID), 35);
                }

                // Interleave 3t Shilo Fly Fishing while all 7 gem rocks are on 200t respawn
                if (q.xp('Crafting') < CRAFT_TARGET && !findGemRock() && q.has(ID.flyRod)) {
                    if (q.cnt(ID.feather) < 50 && q.cnt(ID.coins) >= 100) {
                        await walkTo(q, 2870, 2972, 2);
                        await buyShopResilient(q, /^fernahei$/i, [{ id: ID.feather, wantTotal: 500, stackable: true }]).catch(() => {});
                    }
                    if (q.cnt(ID.feather) > 0 && q.inv().length < 26) {
                        await walkWithWeave(q, () => walkTo(q, SHILO_FISH.x, SHILO_FISH.z, 2), weaveCutStep);
                        const findLureSpot = () => findSouthBankShiloLureSpot(q.st()?.nearbyNpcs);
                        const fishLoopEnd = q.T() + 80;
                        let lastFishXp = q.xp('Fishing');
                        let lastFishXpTick = q.T();
                        while (q.T() < fishLoopEnd && !findGemRock() && q.inv().length < 26 && q.cnt(ID.feather) > 0) {
                            let spot = findLureSpot();
                            if (!spot) {
                                await walkTo(q, 2838, 2972, 2);
                                spot = findLureSpot();
                                if (!spot) break;
                            }
                            const lureOp = spot.optionsWithIndex?.find((o: any) => /^lure$/i.test(o.text ?? ''))?.opIndex;
                            const spotIdx = spot.index;
                            if (!lureOp || spotIdx == null) break;
                            if (q.has(ID.knife) && q.has(ID.logs)) {
                                await threeTickCutCycle(q, {
                                    family: 'same',
                                    knifeId: ID.knife,
                                    logId: ID.logs,
                                    dropId: q.has(ID.rawSalmon) ? ID.rawSalmon : ID.rawTrout,
                                    interact: () => q.s.direct({ type: 'interactNpc', npcIndex: spotIdx, optionIndex: lureOp, reason: 'SDK' }),
                                });
                            } else {
                                if (q.inv().length >= 24) {
                                    await dropJunkItems([ID.rawTrout, ID.rawSalmon]);
                                }
                                await q.s.direct({ type: 'interactNpc', npcIndex: spotIdx, optionIndex: lureOp, reason: 'SDK' });
                                await waitTicks(q.s, 5);
                            }
                            if (q.xp('Fishing') > lastFishXp) {
                                lastFishXp = q.xp('Fishing');
                                lastFishXpTick = q.T();
                            } else if (q.T() - lastFishXpTick >= 35) {
                                break;
                            }
                        }
                    }
                }

                await dropJunkItems([ID.crushedGem, ID.rawTrout, ID.rawSalmon]);
                const hasAnyGemsToBank = UNCUT_GEM_IDS.some(id => q.has(id))
                    || [ID.opal, ID.jade, ID.topaz, ID.sapphire, ID.emerald, ID.ruby, ID.diamond].some(id => q.has(id));
                if (!findGemRock() && !hasAnyGemsToBank) {
                    await waitTicks(q.s, 5);
                    continue;
                }
                await walkWithWeave(q, () => walkTo(q, SHILO_BANK.x, SHILO_BANK.z, 2), weaveCutStep);
                await cutGems5PerTick();
                await openBankSafe(q, helpers);
                const emNow = q.cnt(ID.emerald);
                await helpers.depositAllExceptIds(q, new Set([ID.coins, ...PICKAXE_IDS, ID.chisel, ID.knife, ID.logs, ID.flyRod, ID.feather, ID.airRune, ID.waterRune, ID.lawRune]));
                emeraldsBanked += emNow;
                await helpers.closeBankChecked(q);
            }

            const craftTicks = q.T() - craftStartTick;
            const craftGain = q.xp('Crafting') - craftStartXp;
            console.log(`LOOP_A_CRAFTING ${JSON.stringify({
                method: 'SHILO_7ROCK_GEM_MINING',
                gemsCut,
                emeraldsBanked,
                craftStart: craftStartXp,
                craftEnd: q.xp('Crafting'),
                xpGain: craftGain,
                ticks: craftTicks,
                xpPerHr: xpPerHour(craftGain, craftTicks),
            })}`);
            } // end else Shilo gem mining
        } // end Crafting < CRAFT_TARGET

        await q.end(true, `Loop A complete: Mining=${q.xp('Mining')} Smithing=${q.xp('Smithing')} Magic=${q.xp('Magic')} Crafting=${q.xp('Crafting')}`);
    } catch (err) {
        await safeEscapeCombat(q.s).catch(() => {});
        await safeFailQuest(q, String(err));
    }
}

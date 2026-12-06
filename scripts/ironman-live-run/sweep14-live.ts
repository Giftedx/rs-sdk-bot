// Strict Ironman live run, quest sweep 14 (stage module for run-module.ts): its receipt passes at 141 quest points or
// more (stage-receipt.ts).

import { selectQuestFood } from '../../scripts/quest-sustain';
import { runQuestMM } from '../../scripts/generated/quest-mm';
import { dropSlotsBurst } from '../../packages/workers/src/gather/knife-reset';
import { componentId } from '../../packages/core/src/logout';
import { hasSessionPrayerGuard, holdSessionPrayer, protectSessionPrayer } from '../../packages/core/src/prayer-guard';
import { waitTicks } from '../../packages/core/src/ticks';
import type { RunnerContext } from '../ironman-live-test/runner';
import {
    DUELING_IDS,
    acquireLawRunes,
    batchProcess5PerTick,
    bestOwnedPickaxeId,
    buyShopResilient,
    checkAndCurePoison,
    combatCastOrMelee,
    createOwnKillLootGuard,
    createPrayerFlicker,
    ensureBestPickaxe,
    ensureTransportWarchest,
    fastCookRange,
    fastKillAndLoot,
    fastMineRock,
    fastThreeTickFish,
    findNearestBank,
    isNpcTargetingMe,
    maybeTriggerWeaponSpecial,
    openNearestBank,
    pickupSafeGroundItem,
    rechargePrayerOptimal,
    rubTeleportJewellery,
    safeEscapeCombat,
    safeTeleWithStaff,
    smartTravel,
    travelToGnomeStronghold,
} from './live-safety';

const SWEEP = 14;

const ID = {
    coins: 995,
    law: 563,
    air: 556,
    water: 555,
    fire: 554,
    earth: 557,
    nature: 561,
    death: 560,
    chaos: 562,
    blood: 565,
    soul: 566,
    staffOfAir: 1381,
    staffOfWater: 1383,
    staffOfEarth: 1385,
    staffOfFire: 1387,
    magicShortbow: 861,
    yewShortbow: 857,
    runeArrow: 892,
    addyArrow: 890,
    ironArrow: 884,
    dragonLong: 1305,
    excalibur: 35,
    amuletPower: 1731,
    amuletStr: 1725,
    amuletAcc: 1478,
    berserkerHelm: 3751,
    runeFullHelm: 1163,
    blackFullHelm: 1165,
    runePlatebody: 1127,
    blackPlatebody: 1125,
    runePlatelegs: 1079,
    blackPlatelegs: 1077,
    climbingBoots: 3105,
    cookingGauntlets: 775,
    harpoon: 311,
    rawShark: 383,
    shark: 385,
    swordfish: 373,
    lobster: 379,
    salmon: 329,
    cake: 1891,
    vialWater: 227,
    ranarrUnf: 99,
    ranarrWeed: 257,
    snapeGrass: 231,
    unidRanarr: 207,
    prayer4: 2434,
    prayer3: 139,
    prayer2: 141,
    prayer1: 143,
    anti4: 2446,
    anti3: 175,
    anti2: 177,
    anti1: 179,
    goldOre: 444,
    goldBar: 2357,
    ballOfWool: 1759,
    monkeyBones: 3183,
};

const PREP_FOOD = [ID.shark, ID.swordfish, ID.lobster, ID.salmon, ID.cake, 1893, 1895, 365, 361, 333, 1901];
const UNID_HERBS = new Set([199, 201, 203, 205, 207, 209, 211, 213, 215, 217, 2485, 3049, 3051]);

export async function run(ctx: RunnerContext): Promise<void> {
    const {
        attachTracker,
        closeBankChecked,
        depositAllExceptIds,
        equipById,
        logCheckpoint,
        openBankChecked,
        questStateOf,
        recordDiscrepancy,
        skillLvl,
        withdrawIds,
    } = ctx.helpers;

    const q = await ctx.openQuest({
        cap: 38_000,
        eatAt: 0,
        food: [ID.shark],
        resend: false,
        burst: true,
        keepAlive: true,
    });
    const tracker = attachTracker(q);

    let prepEatActive = true;
    let prepEatCool = 0;
    const offPrepEat = q.s.onTick(() => {
        if (!prepEatActive) return;
        if (prepEatCool > 0) {
            prepEatCool--;
            return;
        }
        const c = selectQuestFood(q.st(), { food: PREP_FOOD, eatAt: 55 });
        if (!c) return;
        prepEatCool = 2;
        void q.s.direct({ type: 'useInventoryItem', slot: c.item.slot, optionIndex: c.opIndex, reason: 'SDK' });
    });

    try {
        const bankCount = (id: number): number =>
            (q.st()?.bank?.items ?? []).find((b: any) => b.id === id)?.count ?? 0;
        const totalCount = (id: number): number => q.cnt(id) + bankCount(id);
        const closeDlg = async () => {
            if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 12);
        };
        const unequipAll = async () => {
            if (q.s.sdk.getEquipment().length === 0) return;
            const wasBankOpen = !!q.st()?.bank?.isOpen;
            if (wasBankOpen) await closeBankChecked(q);
            for (const eq of [...q.s.sdk.getEquipment()]) {
                await q.s.bot.unequipItem(eq);
                await waitTicks(q.s, 1);
            }
            if (wasBankOpen) await openBankChecked(q);
        };
        const staffPackIds = () => [ID.staffOfAir, ID.staffOfWater, ID.staffOfEarth].filter(id => bankCount(id) > 0);
        const sailBrimhavenToArdy = async (): Promise<boolean> => {
            await q.walk('to brimhaven customs s14', [{ x: 2771, z: 3233, tol: 3 }]);
            for (let i = 0; i < 6 && (q.pos()?.worldX ?? 9999) >= 2730; i++) {
                await q.guard('brimhaven customs s14');
                const off = q.npc(/customs officer/i);
                if (!off) { await waitTicks(q.s, 2); continue; }
                await q.talkTo(off);
                await q.waitUntil(() => q.dialogOpen(), 10);
                await q.converse([/can i journey on this ship/i, /search away/i, /^ok\.?$/i], () => (q.pos()?.worldX ?? 9999) < 2730 || q.lvl() === 1, 30);
                await closeDlg();
            }
            for (let i = 0; i < 8 && q.lvl() !== 0; i++) {
                await q.guard('brimhaven return plank s14');
                await closeDlg();
                const plank = q.findLoc(l => /^gangplank$/i.test(l.name));
                if (!plank) { await waitTicks(q.s, 2); continue; }
                await q.opLoc(plank, q.opIndex(plank, /cross/i) || 1);
                await q.waitUntil(() => q.lvl() === 0, 10);
            }
            return (q.pos()?.worldX ?? 9999) < 2730 && q.lvl() === 0;
        };

        recordDiscrepancy(
            SWEEP,
            'Monkey Madness Supplies & Food (Guide L388)',
            'Guide L388 jumps straight into Monkey Madness with Sharks, Blood/Air runes, Antipoison(4), and Prayer potions',
            'Sweep 12-13 start preset has only 80 Blood runes, 1 Ranarr weed, 1 Antipoison(1), and 0 Sharks (quest-mm hardcodes 385 Shark). Sweep 14 prepares transport runes/staves via ensureTransportWarchest (runecraftRunePack for craftable Law/elementals + Yew/Magic shortbow Jungle Demon fallback), buys at most 1 Yanille Soul rune if missing, farms Ranarrs at Yanille Chaos Druids, buys Antipoison(3) from Jiminua, and catches/cooks Sharks at Catherby.',
            'detail',
            q.T(),
        );

        const pos0 = q.pos();
        const resumeInZooknockWithBar =
            q.has(4007) &&
            q.has(4020) &&
            q.has(ID.ballOfWool) &&
            !!pos0 &&
            pos0.worldZ > 9000 &&
            pos0.worldX >= 2680 &&
            pos0.worldX <= 2820;
        let resumeAtollFromBank = false;
        const hasAmuletOnSelf =
            q.has(4021) || q.s.sdk.getEquipment().some((e: any) => e?.id === 4021);
        const hasGreegreeOnSelf =
            q.has(4031) || q.s.sdk.getEquipment().some((e: any) => e?.id === 4031);
        const resumeOnAtollWithGreegree =
            hasAmuletOnSelf &&
            hasGreegreeOnSelf &&
            !!pos0 &&
            pos0.worldX >= 2685 &&
            pos0.worldX <= 2825 &&
            pos0.worldZ >= 2690 &&
            pos0.worldZ <= 2820;

        if (!resumeInZooknockWithBar && !resumeOnAtollWithGreegree) {
        // =====================================================================
        // 1. Inspect Nearest Bank & Thieve GP only if needed
        // =====================================================================
        await openNearestBank(q, 's14 start bank', { depositAll: true });
        await unequipAll();
        await depositAllExceptIds(q, new Set([]));
        if (totalCount(ID.coins) >= 32_000 && bestOwnedPickaxeId(q) !== 1275 && skillLvl(q, 'Mining') >= 41) {
            await ensureBestPickaxe(q, { reopenBank: true, dropObsolete: true });
        }
        await ensureTransportWarchest(q, {
            minCoins: 45_000,
            targetCoins: 85_000,
            minLaw: 100,
            targetLaw: 300,
            ensureStaves: true,
            reopenBank: true,
            craftJewellery: true,
            reserveGoldBars: 6,
        });
        if (totalCount(ID.coins) >= 32_000 && bestOwnedPickaxeId(q) !== 1275 && skillLvl(q, 'Mining') >= 41) {
            await ensureBestPickaxe(q, { reopenBank: true, dropObsolete: true });
        }

        const soulNeed = Math.max(0, 1 - totalCount(ID.soul)); // Pre-buy 1 Soul rune for Sweep 15 only if missing
        const woolNeed = bankCount(ID.ballOfWool) === 0 ? 1 : 0;
        const prepPrayerDoses =
            totalCount(ID.prayer4) * 4 +
            totalCount(ID.prayer3) * 3 +
            totalCount(ID.prayer2) * 2 +
            totalCount(ID.prayer1) +
            Math.min(totalCount(ID.ranarrWeed), totalCount(ID.snapeGrass)) * 3;
        const ranarrsToFarm = Math.max(
            0,
            6 - totalCount(ID.ranarrWeed) - totalCount(ID.ranarrUnf) - (totalCount(ID.prayer4) + totalCount(ID.prayer3)),
        );
        const snapeNeed = Math.max(0, 6 - totalCount(ID.snapeGrass) - (totalCount(ID.prayer4) + totalCount(ID.prayer3)));
        const minGPNeeded = 32_000;
        const needDruidLaws = totalCount(ID.law) < 5;
        const needDruidsRun = needDruidLaws || (prepPrayerDoses < 18 && (ranarrsToFarm > 0 || snapeNeed > 0));
        const needOuting = woolNeed > 0 || totalCount(ID.coins) < minGPNeeded || soulNeed > 0 || needDruidsRun;

        const pickBankFoodPack = (want: number): Array<{ id: number; amount: number }> => {
            const list: Array<{ id: number; amount: number }> = [];
            let rem = want;
            for (const fid of [ID.shark, ID.swordfish, ID.lobster, ID.salmon, 361, ID.cake, 1893, 333, 1895, 1901]) {
                const avail = bankCount(fid);
                if (avail > 0 && rem > 0) {
                    const take = Math.min(avail, rem);
                    list.push({ id: fid, amount: take });
                    rem -= take;
                }
            }
            return list;
        };
        const druidSlashWeaponId =
            [1333, 1303, ID.excalibur, 1331, 1329, 1325].find(id => bankCount(id) > 0) ?? null;

        if (needOuting) {
            await withdrawIds(q, [
                { id: ID.coins, amount: bankCount(ID.coins) },
                { id: ID.law, amount: Math.min(20, bankCount(ID.law)) },
                { id: ID.air, amount: Math.min(60, bankCount(ID.air)) },
                { id: ID.water, amount: Math.min(20, bankCount(ID.water)) },
                { id: ID.fire, amount: Math.min(20, bankCount(ID.fire)) },
                ...(druidSlashWeaponId !== null ? [{ id: druidSlashWeaponId, amount: 1 }] : []),
                ...(bankCount(946) > 0 ? [{ id: 946, amount: 1 }] : []),
                ...staffPackIds().map(id => ({ id, amount: 1 })),
                ...pickBankFoodPack(8),
            ]);
            await closeBankChecked(q);
        }

        if (woolNeed > 0) {
            await smartTravel(q, 'to aemad wool s14', { x: 2613, z: 3294, tol: 2 });
            await buyShopResilient(q, /^aemad|kortan$/i, [
                { nameOrRe: /ball of wool/i, id: ID.ballOfWool, wantTotal: q.cnt(ID.ballOfWool) + woolNeed, stackable: false },
            ]);
            await openNearestBank(q, 'post wool s14', {
                keepIds: new Set([
                    ID.coins,
                    ID.law,
                    ID.air,
                    ID.water,
                    ID.fire,
                    946,
                    ...(druidSlashWeaponId !== null ? [druidSlashWeaponId] : []),
                    ...staffPackIds(),
                    ...PREP_FOOD,
                ]),
            });
            await closeBankChecked(q);
        }

        if (needOuting && q.cnt(ID.coins) < minGPNeeded) {
            await smartTravel(q, 'to ardy knights gp', { x: 2653, z: 3300, tol: 2 });
            for (let i = 0; i < 900 && q.cnt(ID.coins) < minGPNeeded; i++) {
                await q.guard('thieve knight gp');
                await closeDlg();
                if (q.hp() <= 25 && !PREP_FOOD.some(id => q.has(id))) break;
                const k = q.npc(/^knight of ardougne$/i);
                if (!k) {
                    await q.walk('find knight', [{ x: 2653, z: 3305, tol: 2 }]);
                    await waitTicks(q.s, 2);
                    continue;
                }
                await q.s.direct({ type: 'interactNpc', npcIndex: k.index, optionIndex: 3, reason: 'SDK' });
                await waitTicks(q.s, 3);
            }
        }

        // =====================================================================
        // 2. Single Yanille Soul Rune Stop (if missing) & Yanille Chaos Druids (Ranarrs)
        // =====================================================================

        if (soulNeed > 0) {
            await smartTravel(q, 'to yanille magic guild east', { x: 2599, z: 3088, tol: 2 });
            for (let i = 0; i < 6 && q.pos()!.worldX >= 2597; i++) {
                const door = q.findLoc(l => (l.id === 1600 || l.id === 1601) && l.x === 2597);
                if (door) await q.opLoc(door, 1);
                await q.waitUntil(() => q.pos()!.worldX < 2597 || q.dialogOpen(), 8);
                await closeDlg();
            }
            await q.walk('to guild stairs up', [{ x: 2591, z: 3089, tol: 1 }]);
            for (let i = 0; i < 6 && q.lvl() === 0; i++) {
                const st = q.findLoc(l => /stair/i.test(l.name) && Math.abs(l.x - 2590) <= 2);
                if (st) await q.opLoc(st, 1);
                await q.waitUntil(() => q.lvl() === 1, 8);
            }
            await q.walk('to magic store owner s14', [{ x: 2595, z: 3087, tol: 2 }]);
            await buyShopResilient(q, /magic store owner/i, [
                { id: ID.soul, wantTotal: q.cnt(ID.soul) + soulNeed, stackable: true },
            ]);
            await q.walk('to guild stairs down', [{ x: 2592, z: 3092, tol: 2 }]);
            for (let i = 0; i < 6 && q.lvl() > 0; i++) {
                const st = q.findLoc(l => /stair/i.test(l.name) && Math.abs(l.x - 2590) <= 2);
                if (st) await q.opLoc(st, q.opIndex(st, /down/i) || 1);
                await q.waitUntil(() => q.lvl() === 0, 8);
            }
            for (let i = 0; i < 6 && q.pos()!.worldX < 2597; i++) {
                const door = q.findLoc(l => (l.id === 1600 || l.id === 1601) && l.x === 2597);
                if (door) await q.opLoc(door, 1);
                await q.waitUntil(() => q.pos()!.worldX >= 2597, 8);
                await closeDlg();
            }
        }

        if (needDruidsRun) {
            const druidGuard = createOwnKillLootGuard();
            const junkHerbs = new Set([249, 251, 253, 255, 259, 261, 263, 265, 267, 269, 2481, 2998, 3000]);
            const lootIds = [...UNID_HERBS, ID.ranarrWeed, ID.law, ID.nature];
            const minRanarrs = Math.min(ranarrsToFarm, Math.max(1, ranarrsToFarm - 1)); // Accept 5 total pots (4 farmed) if RNG is slow
            const equipDruidWeapon = async (): Promise<boolean> => {
                for (const id of [1333, 1303, ID.excalibur, 1331, 1329, 1325]) {
                    if (q.s.sdk.getEquipment().some((e: any) => e.id === id)) return true;
                    if (q.has(id)) {
                        await equipById(q, id);
                        if (q.s.sdk.getEquipment().some((e: any) => e.id === id)) return true;
                    }
                }
                return false;
            };
            if (snapeNeed === 0 && (equipDruidWeapon !== undefined) && (q.has(946) || [1333, 1303, ID.excalibur, 1331, 1329, 1325].some(id => q.has(id) || q.s.sdk.getEquipment().some((e: any) => e.id === id)))) {
                // Already in Yanille from Magic Guild — use Yanille Agility Dungeon Chaos Druids (2610,9485) to skip Falador->Taverley detour
                const yanilleDruidEntry = async () => {
                    await equipDruidWeapon();
                    await smartTravel(q, 'to yanille web druids s14', { x: 2569, z: 3117, tol: 1 });
                    const web = () => q.findLoc(l => l.id === 733 && l.x === 2569 && l.z === 3118);
                    if (web()) {
                        const slashedWithWeapon = await equipDruidWeapon();
                        await q.step(
                            'slash yanille web in s14',
                            () => {
                                const w = web();
                                if (!w) return waitTicks(q.s, 1);
                                return !slashedWithWeapon && q.has(946) ? q.useOnLoc(946, w) : q.opLoc(w, 1);
                            },
                            () => !web(),
                            15,
                            4,
                        );
                    }
                    await q.walk('to yanille stairs down s14', [{ x: 2569, z: 3121, tol: 1 }]);
                    for (let i = 0; i < 6 && q.pos()!.worldZ < 9000; i++) {
                        const st = q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb/i.test(o.text)));
                        if (st) await q.opLoc(st, 1);
                        await q.waitUntil(() => q.pos()!.worldZ > 9000, 8);
                    }
                    const recoverPit = async () => {
                        if (q.pos()!.worldX < 2588) {
                            await q.walk('to yanille balance up s14', [{ x: 2578, z: 9583, tol: 1 }]);
                            await q.step('yanille balance up s14', () => q.opLoc(q.findLoc(l => l.id === 2316), 1), () => q.pos()!.worldZ < 9540, 12, 4);
                        } else {
                            await q.walk('to yanille pit stairs up s14', [{ x: 2620, z: 9561, tol: 2 }]);
                            await q.step('yanille pit stairs up s14', () => q.opLoc(q.findLoc(l => l.id === 1729), 1), () => q.pos()!.worldZ < 9540, 12, 4);
                        }
                    };
                    for (let t = 0; t < 10 && q.pos()!.worldZ > 9489; t++) {
                        await q.guard('yanille dungeon enter s14');
                        const wz = q.pos()!.worldZ;
                        if (wz >= 9540) await recoverPit();
                        else if (wz >= 9517) {
                            await q.walk('to yanille ledge s14', [{ x: 2580, z: 9520, tol: 1 }]);
                            await q.step('yanille ledge s14', () => q.opLoc(q.findLoc(l => l.id === 2303 && l.x === 2580 && Math.abs(l.z - 9519) <= 1), 1), () => q.pos()!.worldZ <= 9513 || q.pos()!.worldZ >= 9540, 18, 6);
                        } else {
                            await q.walk('to yanille monkeybars s14', [{ x: 2597, z: 9495, tol: 1 }]);
                            await q.step('yanille monkeybars s14', () => q.opLoc(q.findLoc(l => /monkeybars/i.test(l.name ?? '') && Math.abs(l.z - 9494) <= 1), 1), () => q.pos()!.worldZ <= 9489 || q.pos()!.worldZ >= 9540, 18, 6);
                        }
                    }
                    await q.walk('to yanille chaos druids s14', [{ x: 2610, z: 9485, tol: 3 }]);
                };
                await yanilleDruidEntry();
                const druidStartTick = q.T();
                await fastKillAndLoot(q, {
                    label: 'farm-yanille-druids-s14',
                    guard: druidGuard,
                    npcFilter: n => /^chaos druid$/i.test(n.name ?? '') && n.combatLevel > 0,
                    lootIds,
                    stackableIds: new Set([ID.law, ID.nature]),
                    done: () =>
                        q.cnt(ID.ranarrWeed) >= (q.T() - druidStartTick < 1600 ? ranarrsToFarm : minRanarrs) &&
                        totalCount(ID.law) >= 5,
                    recenter: { x: 2610, z: 9485, radius: 5 },
                    maxLootDist: 10,
                    maxTicks: 3200,
                    onBeforeTick: async budget => {
                        const toIdentify = q.inv().filter((it: any) => UNID_HERBS.has(it.id)).slice(0, budget.remaining());
                        if (toIdentify.length > 0 && budget.consume(toIdentify.length)) {
                            await Promise.all(
                                toIdentify.map((it: any) => q.s.direct({ type: 'useInventoryItem', slot: it.slot, optionIndex: 1, reason: 'SDK' })),
                            );
                        }
                        const junkSlots = q.inv().filter((it: any) => junkHerbs.has(it.id)).map((it: any) => it.slot);
                        const cap = budget.remaining();
                        if (junkSlots.length > 0 && cap > 0) {
                            const batch = junkSlots.slice(0, cap);
                            if (batch.length > 0 && budget.consume(batch.length)) {
                                await dropSlotsBurst(a => q.s.direct(a), batch, { perTick: batch.length });
                            }
                        }
                    },
                });
                if (q.cnt(ID.ranarrWeed) < minRanarrs) {
                    throw new Error(`Failed to farm enough Ranarr weeds at Yanille (${q.cnt(ID.ranarrWeed)}/${minRanarrs})`);
                }
                const camExitY = await safeTeleWithStaff(q, 'camelot tele exit yanille druids', 'magic:camelot_teleport', 2757, 3477, {
                    walkFallback: false,
                    required: false,
                });
                if (!camExitY.ok && q.pos()!.worldZ > 9000) {
                    await q.walk('to yanille bank exit via tele/rope', [{ x: 2597, z: 9488, tol: 2 }]);
                    await safeTeleWithStaff(q, 'varrock tele fallback yanille druids', 'magic:varrock_teleport', 3213, 3424);
                }
            } else {
            await safeTeleWithStaff(q, 'falador tele taverley', 'magic:falador_teleport', 2965, 3378);
            if (snapeNeed > 0) {
                await q.walk('to hobgoblin snape grass', [
                    { x: 2928, z: 3330, tol: 3 },
                    { x: 2907, z: 3296, tol: 2 },
                ]);
                for (let sg = 0; sg < 120 && q.cnt(ID.snapeGrass) < snapeNeed; sg++) {
                    await q.guard('pickup snape grass');
                    const picked = await pickupSafeGroundItem(q, druidGuard, [ID.snapeGrass], {
                        maxDistance: 25,
                        timeoutTicks: 10,
                    });
                    if (!picked) await waitTicks(q.s, 2);
                }
                if (q.cnt(ID.snapeGrass) < snapeNeed) {
                    throw new Error(`Failed collecting Snape grass (${q.cnt(ID.snapeGrass)}/${snapeNeed})`);
                }
            }
            if (ranarrsToFarm > 0 || totalCount(ID.law) < 5) {
                await q.walk('to taverley dungeon ladder', [{ x: 2885, z: 3398, tol: 1 }]);
            for (let i = 0; i < 6 && q.pos()!.worldZ < 9000; i++) {
                const st = q.findLoc(l => l.id === 1759 || (/ladder/i.test(l.name) && Math.abs(l.x - 2884) <= 2 && Math.abs(l.z - 3397) <= 2));
                if (st) await q.opLoc(st, 1);
                await q.waitUntil(() => q.pos()!.worldZ > 9000, 8);
            }
            await equipDruidWeapon();
            await q.walk('to taverley chaos druids', [
                { x: 2886, z: 9817, tol: 2 },
                { x: 2889, z: 9831, tol: 2 },
                { x: 2910, z: 9830, tol: 2 },
                { x: 2933, z: 9849, tol: 2 },
            ]);
            // (Combat loop uses combatCastOrMelee below without separate stale target tracking)
            const druidStartTick = q.T();
            await fastKillAndLoot(q, {
                label: 'farm-ranarr-druids-s14',
                guard: druidGuard,
                npcFilter: n => /^chaos druid$/i.test(n.name ?? '') && n.x >= 2925 && n.z >= 9840,
                lootIds,
                stackableIds: new Set([ID.law, ID.nature]),
                done: () =>
                    q.cnt(ID.ranarrWeed) >= (q.T() - druidStartTick < 1600 ? ranarrsToFarm : minRanarrs) &&
                    totalCount(ID.law) >= 5,
                recenter: { x: 2933, z: 9849, radius: 5 },
                maxLootDist: 10,
                maxTicks: 3200,
                onBeforeTick: async budget => {
                    const toIdentify = q.inv().filter((it: any) => UNID_HERBS.has(it.id)).slice(0, budget.remaining());
                    if (toIdentify.length > 0 && budget.consume(toIdentify.length)) {
                        await Promise.all(
                            toIdentify.map((it: any) => q.s.direct({ type: 'useInventoryItem', slot: it.slot, optionIndex: 1, reason: 'SDK' })),
                        );
                    }
                    const junkSlots = q.inv().filter((it: any) => junkHerbs.has(it.id)).map((it: any) => it.slot);
                    const cap = budget.remaining();
                    if (junkSlots.length > 0 && cap > 0) {
                        const batch = junkSlots.slice(0, cap);
                        if (batch.length > 0 && budget.consume(batch.length)) {
                            await dropSlotsBurst(a => q.s.direct(a), batch, { perTick: batch.length });
                        }
                    }
                },
            });
            if (q.cnt(ID.ranarrWeed) < minRanarrs) {
                throw new Error(`Failed to farm enough Ranarr weeds (${q.cnt(ID.ranarrWeed)}/${minRanarrs})`);
            }
            const camExitRes = await safeTeleWithStaff(q, 'camelot tele exit druids', 'magic:camelot_teleport', 2757, 3477, {
                walkFallback: false,
                required: false,
            });
            if (!camExitRes.ok && q.pos()!.worldZ > 9000) {
                await q.walk('to taverley ladder exit', [
                    { x: 2910, z: 9830, tol: 2 },
                    { x: 2889, z: 9831, tol: 2 },
                    { x: 2884, z: 9798, tol: 1 },
                ]);
                for (let i = 0; i < 6 && q.pos()!.worldZ > 9000; i++) {
                    const st = q.findLoc(l => l.id === 1755 || (/ladder/i.test(l.name) && Math.abs(l.x - 2884) <= 2 && Math.abs(l.z - 9797) <= 2));
                    if (st) await q.opLoc(st, 1);
                    await q.waitUntil(() => q.pos()!.worldZ < 9000, 8);
                }
            }
            }
            }
        }
        // =====================================================================
        // 3. Brew Prayer Potions at Nearest Bank; Visit Catherby only if Sharks < 20
        // =====================================================================
        await openNearestBank(q, 's14 section3 bank', { depositAll: true });
        await unequipAll();
        await depositAllExceptIds(q, new Set([]));

        // Brew Prayer potion(3) up to 6 pots total (5 for Part 5 + 1 reserved in bank for Demon)
        const makePots = Math.min(bankCount(ID.ranarrWeed), bankCount(ID.snapeGrass), bankCount(ID.vialWater), 6);
        if (makePots > 0 && totalCount(ID.prayer4) + totalCount(ID.prayer3) < 6) {
            await withdrawIds(q, [
                { id: ID.ranarrWeed, amount: makePots },
                { id: ID.snapeGrass, amount: makePots },
                { id: ID.vialWater, amount: makePots },
            ]);
            await closeBankChecked(q);
            const ranarrs = q.inv().filter((i: any) => i.id === ID.ranarrWeed).slice(0, makePots);
            const vials = q.inv().filter((i: any) => i.id === ID.vialWater).slice(0, makePots);
            const unfPairs = ranarrs.slice(0, Math.min(ranarrs.length, vials.length)).map((r: any, idx: number) => ({ r, v: vials[idx]! }));
            await batchProcess5PerTick(q, unfPairs, ({ r, v }) =>
                q.s.direct({ type: 'useItemOnItem', sourceSlot: r.slot, targetSlot: v.slot, reason: 'SDK 5/t ranarr unf' }),
            );
            await waitTicks(q.s, 1);
            const unfs = q.inv().filter((i: any) => i.id === ID.ranarrUnf);
            const snapes = q.inv().filter((i: any) => i.id === ID.snapeGrass);
            const ppotPairs = unfs.slice(0, Math.min(unfs.length, snapes.length)).map((u: any, idx: number) => ({ u, s: snapes[idx]! }));
            await batchProcess5PerTick(q, ppotPairs, ({ u, s }) =>
                q.s.direct({ type: 'useItemOnItem', sourceSlot: s.slot, targetSlot: u.slot, reason: 'SDK 5/t ppot' }),
            );
            await openBankChecked(q);
            await depositAllExceptIds(q, new Set([]));
        }

        if (bankCount(ID.shark) < 20) {
            if (q.cheb(2809, 3441) > 60) {
                await withdrawIds(q, [
                    { id: ID.law, amount: Math.min(10, bankCount(ID.law)) },
                    { id: ID.air, amount: Math.min(30, bankCount(ID.air)) },
                    ...staffPackIds().map(id => ({ id, amount: 1 })),
                ]);
                await closeBankChecked(q);
                await safeTeleWithStaff(q, 'camelot tele catherby', 'magic:camelot_teleport', 2757, 3477);
            } else {
                await closeBankChecked(q);
            }
            await q.walk('to catherby bank', [{ x: 2809, z: 3441, tol: 2 }]);
            await openBankChecked(q);
            await depositAllExceptIds(q, new Set([ID.coins, ID.law, ID.air, ID.water, ID.fire]));

            for (let sharkRound = 0; sharkRound < 2 && bankCount(ID.shark) < 20; sharkRound++) {
                const bankedSharks = bankCount(ID.shark);
                const sharksNeeded = Math.max(0, 22 - bankedSharks);
                if (sharksNeeded <= 0) break;
                const needHarpoon = bankCount(ID.harpoon) === 0;
                if (!needHarpoon) await withdrawIds(q, [{ id: ID.harpoon, amount: 1 }]);
                await withdrawIds(q, [
                    { id: ID.coins, amount: Math.min(1000, bankCount(ID.coins)) },
                    ...(bankCount(946) > 0 && bankCount(1511) > 0 ? [{ id: 946, amount: 1 }, { id: 1511, amount: 1 }] : []),
                ]);
                if (bankCount(ID.cookingGauntlets) > 0) await withdrawIds(q, [{ id: ID.cookingGauntlets, amount: 1 }]);
                await closeBankChecked(q);

                if (q.has(ID.cookingGauntlets)) await equipById(q, ID.cookingGauntlets);
                if (!q.has(ID.harpoon)) {
                    await q.walk('to harry catherby', [{ x: 2834, z: 3445, tol: 2 }]);
                    await buyShopResilient(q, /^harry$/i, [
                        { nameOrRe: /harpoon/i, id: ID.harpoon, wantTotal: 1, stackable: false },
                    ]);
                }
                const batch = Math.min(24, Math.max(10, sharksNeeded + 4));
                await fastThreeTickFish(q, {
                    rawId: ID.rawShark,
                    targetCount: batch,
                    spotOpRe: /^harpoon$/i,
                    family: 'delayed',
                    spotWalkPoints: [
                        { x: 2845, z: 3432 },
                        { x: 2855, z: 3426 },
                        { x: 2838, z: 3432 },
                    ],
                    maxTicks: 1200,
                    fallbackCatchSharks: true,
                });
                if (q.cnt(ID.rawShark) < 6 && bankedSharks < 15) {
                    throw new Error(`Caught too few raw sharks: ${q.cnt(ID.rawShark)}`);
                }
                await q.walk('to catherby range', [{ x: 2817, z: 3443, tol: 1 }]);
                await fastCookRange(q, ID.rawShark, { x: 2817, z: 3444 }, { label: 'cook sharks s14' });
                await q.walk('back to catherby bank', [{ x: 2809, z: 3441, tol: 2 }]);
                await openBankChecked(q);
                await unequipAll();
                await depositAllExceptIds(q, new Set([]));
            }
        }

        // =====================================================================
        // 4. Buy Antipoison(3) (175) from Jiminua only if < 4 doses total in bank
        // =====================================================================
        const antiOwned = bankCount(ID.anti4) + bankCount(ID.anti3);
        const antiDoses =
            bankCount(ID.anti4) * 4 +
            bankCount(ID.anti3) * 3 +
            bankCount(ID.anti2) * 2 +
            bankCount(ID.anti1);
        if (antiDoses < 4) {
            await withdrawIds(q, [
                { id: ID.coins, amount: Math.min(2000, bankCount(ID.coins)) },
                { id: ID.law, amount: Math.min(10, bankCount(ID.law)) },
                { id: ID.water, amount: Math.min(10, bankCount(ID.water)) },
                { id: ID.air, amount: Math.min(20, bankCount(ID.air)) },
                ...staffPackIds().map(id => ({ id, amount: 1 })),
            ]);
            await closeBankChecked(q);
            await safeTeleWithStaff(q, 'ardy tele for jiminua', 'magic:ardougne_teleport', 2662, 3305);
            await q.walk('to ardy dock barnaby', [{ x: 2679, z: 3275, tol: 2 }]);
            for (let i = 0; i < 6 && q.pos()!.worldX < 2730; i++) {
                const cap = q.npc(/captain barnaby/i);
                if (!cap) {
                    await waitTicks(q.s, 2);
                    continue;
                }
                await q.talkTo(cap);
                await q.waitUntil(() => q.dialogOpen(), 10);
                await q.converse([/^yes please/i], () => q.pos()!.worldX >= 2730, 30);
                await closeDlg();
            }
            for (let i = 0; i < 8 && q.lvl() !== 0; i++) {
                await q.guard('plank jiminua');
                await closeDlg();
                const plank = q.findLoc(l => /^gangplank$/i.test(l.name));
                if (!plank) {
                    await waitTicks(q.s, 2);
                    continue;
                }
                await q.opLoc(plank, q.opIndex(plank, /cross/i) || 1);
                await q.waitUntil(() => q.lvl() === 0, 10);
            }
            await q.walk('to jiminua tai bwo', [
                { x: 2773, z: 3180, tol: 3 },
                { x: 2767, z: 3122, tol: 2 },
            ]);
            await buyShopResilient(q, /^jiminua$/i, [
                { id: ID.anti3, wantTotal: q.cnt(ID.anti3) + Math.max(0, 2 - antiOwned), stackable: false },
            ]);
            await safeTeleWithStaff(q, 'ardy tele from jiminua', 'magic:ardougne_teleport', 2662, 3305, {
                onFallbackWalk: sailBrimhavenToArdy,
            });
            await openNearestBank(q, 'post-jiminua s14', { depositAll: true });
        }

        // Gate runQuestMM on >= 5 Law runes (for quest-mm box teleport + post-demon Varrock teleport)
        if (bankCount(ID.law) < 5) {
            await ensureTransportWarchest(q, {
                minLaw: 100,
                targetLaw: 300,
                ensureStaves: true,
                reopenBank: true,
            });
        }
        // Acquire >= 5 Law runes via Lundail / Entrana Law RC / Chaos Druids whenever Magic Guild was short
        if (bankCount(ID.law) < 5) {
            await acquireLawRunes(q, {
                minLaw: 10,
                targetLaw: 150,
                skipMagicGuild: true,
                reopenBank: true,
            });
        }

        // Self-healing fallback: ensure >= 1 Gold bar (2357) or Enchanted bar / M'speak amulet is banked
        const haveGoldOrBar = bankCount(ID.goldBar) + bankCount(4007) + bankCount(4022) + bankCount(4021) > 0;
        if (!haveGoldOrBar) {
            if (!q.st()?.bank?.isOpen) await openBankChecked(q);
            await unequipAll();
            await depositAllExceptIds(q, new Set([]));
        }
        if (!haveGoldOrBar) {
            const castSuperheatGold = async (): Promise<boolean> => {
                if (!q.has(ID.goldOre)) return false;
                if (!(q.st()?.equipment ?? []).some((e: any) => e?.id === ID.staffOfFire) && q.has(ID.staffOfFire)) {
                    await equipById(q, ID.staffOfFire);
                }
                const hasFire = q.cnt(ID.fire) >= 4 || (q.st()?.equipment ?? []).some((e: any) => e?.id === ID.staffOfFire);
                if (skillLvl(q, 'Magic') < 43 || !q.has(ID.nature) || !hasFire) return false;
                const shComp = componentId('magic:superheat_item');
                const b0 = q.cnt(ID.goldBar);
                await q.s.direct({ type: 'spellOnItem', slot: q.slot(ID.goldOre)!, spellComponent: shComp, reason: 'SDK superheat gold s14' });
                await q.waitUntil(() => q.cnt(ID.goldBar) > b0 || !q.has(ID.goldOre), 6);
                return q.cnt(ID.goldBar) > b0 || q.has(ID.goldBar);
            };
            const smeltGoldAtFurnace = async (fallback: { id: number; x: number; z: number }): Promise<void> => {
                const furn = () => q.findLoc((l: any) => /furnace/i.test(l.name ?? '')) ?? fallback;
                for (let s = 0; s < 12 && q.has(ID.goldOre) && !q.has(ID.goldBar); s++) {
                    const b0 = q.cnt(ID.goldBar);
                    await q.useOnLoc(ID.goldOre, furn());
                    await q.waitUntil(() => q.cnt(ID.goldBar) > b0 || !q.has(ID.goldOre), 10);
                }
            };
            const canSuperheat =
                skillLvl(q, 'Magic') >= 43 &&
                bankCount(ID.nature) >= 1 &&
                (bankCount(ID.staffOfFire) > 0 || bankCount(ID.fire) >= 4);

            if (bankCount(ID.goldOre) > 0 && canSuperheat) {
                await withdrawIds(q, [
                    { id: ID.goldOre, amount: 1 },
                    { id: ID.nature, amount: 1 },
                    ...(bankCount(ID.staffOfFire) > 0 ? [{ id: ID.staffOfFire, amount: 1 }] : [{ id: ID.fire, amount: 4 }]),
                ]);
                await closeBankChecked(q);
                await castSuperheatGold();
                await openBankChecked(q);
                await unequipAll();
                await depositAllExceptIds(q, new Set([]));
            } else {
                if (!bestOwnedPickaxeId(q)) {
                    await ensureBestPickaxe(q, { reopenBank: true, dropObsolete: true });
                }
                const goldPick = bestOwnedPickaxeId(q) ?? 1265;
                const goldDuelRing = DUELING_IDS.find(id => bankCount(id) > 0);
                const superheatPack = canSuperheat
                    ? [
                        { id: ID.nature, amount: 1 },
                        ...(bankCount(ID.staffOfFire) > 0 ? [{ id: ID.staffOfFire, amount: 1 }] : [{ id: ID.fire, amount: 4 }]),
                    ]
                    : [];

                if (goldDuelRing) {
                    await withdrawIds(q, [
                        { id: goldDuelRing, amount: 1 },
                        ...(bankCount(goldPick) > 0 ? [{ id: goldPick, amount: 1 }] : []),
                        { id: ID.law, amount: Math.min(10, bankCount(ID.law)) },
                        { id: ID.water, amount: Math.min(10, bankCount(ID.water)) },
                        { id: ID.air, amount: Math.min(20, bankCount(ID.air)) },
                        ...staffPackIds().map(id => ({ id, amount: 1 })),
                        ...superheatPack,
                    ]);
                    await closeBankChecked(q);
                    await rubTeleportJewellery(q, DUELING_IDS, /duel arena/i, { x: 3315, z: 3235, tol: 14 });
                    await q.walk('to al kharid gold rocks s14', [{ x: 3294, z: 3287, tol: 3 }]);
                    await fastMineRock(q, {
                        label: 'mine al kharid gold s14',
                        rockFilter: l => (l.id === 2098 || l.id === 2099) && l.reachable !== false,
                        oreId: ID.goldOre,
                        done: () => q.cnt(ID.goldOre) >= 1,
                        maxTicks: 240,
                        waitTicksPerSwing: 14,
                    });
                    if (canSuperheat && q.has(ID.goldOre)) await castSuperheatGold();
                    if (!q.has(ID.goldBar) && q.has(ID.goldOre)) {
                        await q.walk('to al kharid furnace gold s14', [{ x: 3274, z: 3186, tol: 2 }]);
                        await smeltGoldAtFurnace({ id: 11666, x: 3276, z: 3186 });
                    }
                    await openNearestBank(q, 'post gold al kharid s14');
                    await unequipAll();
                    await depositAllExceptIds(q, new Set([]));
                } else {
                    await withdrawIds(q, [
                        { id: ID.coins, amount: Math.min(1000, bankCount(ID.coins)) },
                        ...(bankCount(goldPick) > 0 ? [{ id: goldPick, amount: 1 }] : []),
                        { id: ID.law, amount: Math.min(10, bankCount(ID.law)) },
                        { id: ID.water, amount: Math.min(10, bankCount(ID.water)) },
                        { id: ID.air, amount: Math.min(20, bankCount(ID.air)) },
                        ...staffPackIds().map(id => ({ id, amount: 1 })),
                        ...superheatPack,
                    ]);
                    await closeBankChecked(q);
                    await smartTravel(q, 'to ardy dock barnaby gold s14', { x: 2679, z: 3275, tol: 2 });
                    for (let i = 0; i < 6 && q.pos()!.worldX < 2730; i++) {
                        const cap = q.npc(/captain barnaby/i);
                        if (!cap) {
                            await waitTicks(q.s, 2);
                            continue;
                        }
                        await q.talkTo(cap);
                        await q.waitUntil(() => q.dialogOpen(), 10);
                        await q.converse([/^yes please/i], () => q.pos()!.worldX >= 2730, 30);
                        await closeDlg();
                    }
                    for (let i = 0; i < 8 && q.lvl() !== 0; i++) {
                        await q.guard('plank gold s14');
                        await closeDlg();
                        const plank = q.findLoc(l => /^gangplank$/i.test(l.name));
                        if (!plank) {
                            await waitTicks(q.s, 2);
                            continue;
                        }
                        await q.opLoc(plank, q.opIndex(plank, /cross/i) || 1);
                        await q.waitUntil(() => q.lvl() === 0, 10);
                    }
                    await q.walk('to brimhaven gold rocks s14', [{ x: 2734, z: 3225, tol: 2 }]);
                    await fastMineRock(q, {
                        label: 'mine brimhaven gold s14',
                        rockFilter: l => (l.id === 2098 || l.id === 2099) && l.reachable !== false,
                        oreId: ID.goldOre,
                        done: () => q.cnt(ID.goldOre) >= 1,
                        maxTicks: 240,
                        waitTicksPerSwing: 14,
                    });
                    if (canSuperheat && q.has(ID.goldOre)) await castSuperheatGold();
                    if (!q.has(ID.goldBar) && q.has(ID.goldOre)) {
                        await smartTravel(q, 'to falador furnace gold s14', { x: 2975, z: 3369, tol: 2 });
                        await smeltGoldAtFurnace({ id: 11666, x: 2974, z: 3369 });
                    }
                    if (!q.has(ID.goldBar) && q.pos()!.worldX >= 2730 && q.pos()!.worldZ <= 3250) {
                        await safeTeleWithStaff(q, 'varrock tele post brimhaven gold s14', 'magic:varrock_teleport', 3213, 3424, {
                            onFallbackWalk: sailBrimhavenToArdy,
                        });
                    }
                    await openNearestBank(q, 'post brimhaven gold s14');
                    await unequipAll();
                    await depositAllExceptIds(q, new Set([]));
                }
            }
            if (bankCount(ID.goldBar) + bankCount(4007) + bankCount(4022) + bankCount(4021) < 1) {
                throw new Error('Sweep 14 failed acquiring Gold bar (2357) for Monkey Madness');
            }
        }

        // =====================================================================
        // 5. Gear Up for Monkey Madness & Call runQuestMM
        // =====================================================================
        const pPots: Array<{ id: number; amount: number }> = [];
        let pWanted = 5;
        for (const pid of [ID.prayer4, ID.prayer3, ID.prayer2, ID.prayer1]) {
            const avail = bankCount(pid);
            if (avail > 0 && pWanted > 0) {
                const take = Math.min(avail, pWanted);
                pPots.push({ id: pid, amount: take });
                pWanted -= take;
            }
        }
        const aPots: Array<{ id: number; amount: number }> = [];
        let aWanted = 2;
        for (const aid of [ID.anti4, ID.anti3, ID.anti2, ID.anti1]) {
            const avail = bankCount(aid);
            if (avail > 0 && aWanted > 0) {
                const take = Math.min(avail, aWanted);
                aPots.push({ id: aid, amount: take });
                aWanted -= take;
            }
        }

        const pickFirstOwned = (ids: number[]) => ids.find(id => bankCount(id) > 0);
        const gearIds = [
            pickFirstOwned([ID.berserkerHelm, ID.runeFullHelm, ID.blackFullHelm]),
            pickFirstOwned([ID.amuletPower, ID.amuletStr, ID.amuletAcc]),
            ID.staffOfFire,
            pickFirstOwned([ID.runePlatebody, ID.blackPlatebody]),
            pickFirstOwned([ID.runePlatelegs, ID.blackPlatelegs]),
            ID.climbingBoots,
        ].filter((id): id is number => typeof id === 'number' && bankCount(id) > 0);
        if (gearIds.length > 0) {
            await withdrawIds(q, gearIds.map(id => ({ id, amount: 1 })));
            await closeBankChecked(q);
            for (const gid of gearIds) {
                if (q.has(gid)) await equipById(q, gid);
            }
            await openBankChecked(q);
            await depositAllExceptIds(q, new Set([]));
        }
        const pCount = pPots.reduce((s, p) => s + p.amount, 0);
        const demonReserve = Math.min(6, Math.floor(bankCount(ID.shark) / 3));
        const hasResumeEncBar = bankCount(4007) > 0;
        const hasResumeMould = bankCount(4020) > 0;
        const hasResumeUnstrung = bankCount(4022) > 0;
        const hasResumeAmulet = bankCount(4021) > 0;
        const hasResumeGreegree = bankCount(4031) > 0;
        resumeAtollFromBank = (hasResumeEncBar && hasResumeMould) || hasResumeUnstrung || hasResumeAmulet;
        const needGoldBar = !hasResumeEncBar && !hasResumeUnstrung && !hasResumeAmulet;
        const needWoolItem = !hasResumeAmulet;
        const hasResumeSeal = !resumeAtollFromBank && bankCount(4004) > 0 && bankCount(4005) === 0;
        const hasResumeOrders = !resumeAtollFromBank && bankCount(4005) > 0;
        const hasResumeBones = bankCount(ID.monkeyBones) > 0;
        const part1RunePack = [
            ...(bankCount(ID.air) > 0 ? [{ id: ID.air, amount: Math.min(200, bankCount(ID.air)) }] : []),
            ...(bankCount(ID.law) > 0 ? [{ id: ID.law, amount: Math.min(10, bankCount(ID.law)) }] : []),
            ...(bankCount(ID.water) > 0 ? [{ id: ID.water, amount: Math.min(10, bankCount(ID.water)) }] : []),
            ...(bankCount(ID.fire) > 0 ? [{ id: ID.fire, amount: Math.min(30, bankCount(ID.fire)) }] : []),
        ];
        const part1FixedSlots =
            part1RunePack.length +
            (hasResumeSeal ? 1 : 0) +
            (hasResumeOrders ? 1 : 0) +
            (hasResumeBones ? 1 : 0) +
            (hasResumeEncBar ? 1 : 0) +
            (hasResumeMould ? 1 : 0) +
            (hasResumeUnstrung ? 1 : 0) +
            (hasResumeAmulet ? 1 : 0) +
            (hasResumeGreegree ? 1 : 0) +
            (needGoldBar ? 1 : 0) +
            (needWoolItem ? 1 : 0);
        const potSlots = pCount + aPots.reduce((s, p) => s + p.amount, 0);
        const maxSharkSlots = Math.max(6, 22 - part1FixedSlots - potSlots);
        const p5Sharks = Math.min(
            maxSharkSlots,
            12 + Math.max(0, 5 - pCount),
            Math.max(10, bankCount(ID.shark) - demonReserve),
            bankCount(ID.shark),
        );
        await withdrawIds(q, [
            ...part1RunePack,
            ...(hasResumeSeal ? [{ id: 4004, amount: 1 }] : []),
            ...(hasResumeOrders ? [{ id: 4005, amount: 1 }] : []),
            ...(hasResumeBones ? [{ id: ID.monkeyBones, amount: 1 }] : []),
            ...(hasResumeEncBar ? [{ id: 4007, amount: 1 }] : []),
            ...(hasResumeMould ? [{ id: 4020, amount: 1 }] : []),
            ...(hasResumeUnstrung ? [{ id: 4022, amount: 1 }] : []),
            ...(hasResumeAmulet ? [{ id: 4021, amount: 1 }] : []),
            ...(hasResumeGreegree ? [{ id: 4031, amount: 1 }] : []),
            ...(needGoldBar ? [{ id: ID.goldBar, amount: 1 }] : []),
            ...(needWoolItem ? [{ id: ID.ballOfWool, amount: 1 }] : []),
            ...pPots,
            ...aPots,
            { id: ID.shark, amount: p5Sharks },
        ]);
        await closeBankChecked(q);
        console.log('MM_START_INV', q.inv().length, q.inv().map(i => `${i.id}x${i.count}`).join(','));

        // Recharge Prayer at nearest safe altar if below max
        await rechargePrayerOptimal(q, { fallbackAltar: { id: 409, x: 2617, z: 3309, standX: 2617, standZ: 3308 } });

        await travelToGnomeStronghold(q, 's14 to stronghold');
        if (q.lvl() === 0 && (q.pos()?.worldZ ?? 0) < 3493) {
            await q.walk('to grand tree door s14', [{ x: 2465, z: 3490, tol: 1 }]);
            await q.step(
                'grand tree door in s14',
                () => {
                    const d = q.findLoc((l: any) => /tree door/i.test(l.name ?? '') && Math.max(Math.abs(l.x - 2465), Math.abs(l.z - 3492)) <= 2);
                    return d ? q.opLoc(d, q.opIndex(d, /open/i) || 1) : waitTicks(q.s, 1);
                },
                () => (q.pos()?.worldZ ?? 0) >= 3493,
                10,
                4,
            );
            await closeDlg();
        }
        if (!resumeAtollFromBank) {
        await q.walk('to narnode inside trunk s14', [{ x: 2466, z: 3496, tol: 1 }]);

        // Recover Royal seal (4004) or Orders (4005) cleanly on resume before starting quest-mm
        for (let attempt = 0; attempt < 3 && !q.has(4004) && !q.has(4005); attempt++) {
            await q.guard('narnode preflight s14');
            const nar = q.npc(/^king narnode/i);
            if (!nar) {
                await waitTicks(q.s, 2);
                continue;
            }
            await q.talkTo(nar);
            await q.waitUntil(() => q.dialogOpen() || q.has(4004) || q.has(4005), 20);
            let closedStreak = 0;
            let lastSig = '';
            let lastAt = -9;
            for (let t = 0; t < 160 && !q.stats.died; t++) {
                if ((q.has(4004) || q.has(4005)) && !q.dialogOpen()) break;
                const d: any = q.s.sdk.getDialog();
                if (d?.isOpen) {
                    closedStreak = 0;
                    if (!d.isWaiting) {
                        const opts: string[] = (d.options ?? []).map((o: any) => String(o.text ?? ''));
                        const sig = opts.join('|');
                        if (!(sig === lastSig && t - lastAt < 3 && opts.length > 1)) {
                            lastSig = sig;
                            lastAt = t;
                            const real = opts.some(o => !/click here to continue/i.test(o));
                            let k = -1;
                            if (real) {
                                if (q.has(4004)) {
                                    k = opts.findIndex(o => /back later/i.test(o));
                                } else {
                                    k = opts.findIndex(o => /lost my copy.*royal seal|^yes$/i.test(o));
                                    if (k < 0) k = opts.findIndex(o => /back later/i.test(o));
                                }
                            }
                            await q.s.sdk.sendClickDialog(k >= 0 ? (d.options[k].index ?? k + 1) : 0);
                        }
                    }
                } else {
                    closedStreak++;
                    if (closedStreak > 10) break;
                }
                await waitTicks(q.s, 1);
            }
            await closeDlg();
        }
        } // !resumeAtollFromBank
        } // !resumeInZooknockWithBar

        // Hand off eating + safety to quest-mm's own 385 Shark/Prayer sustain (Ape Atoll 5x Archer aggro pushes hpFloor to 124 > 89 maxHP)
        recordDiscrepancy(
            SWEEP,
            'Monkey Madness Tool Notes (hp-floor, WALK_DANGER, liveHunters)',
            'quest-mm completes chapters 1-4 unattended under core walk & safety watchers',
            '1) 5x Monkey Archers push hpFloor=124 > 89 maxHP (paused strictly on Ape Atoll via ctx.setHpFloor(false)); 2) WALK_DANGER refuses 2801,2707->2721,2757 when PFM is off (Jungle spider floorLine=96 > 89); 3) liveHunters holds at (2773,2799) during jail1 rejail. Sweep 14 splits MM_STOP=70 -> direct Stage 80 (bot/direct walkTo) -> MM_FROM=90',
            'detail',
            q.T(),
        );
        prepEatActive = false;
        const prevFrom = process.env.MM_FROM;
        const prevStop = process.env.MM_STOP;
        try {
            // Part 1a: Chapters 1-30 (Narnode -> Gandius -> Return to Grand Tree L0 before narnode orders)
            let mmPhase = 0;
            if (!resumeInZooknockWithBar && !resumeAtollFromBank && !resumeOnAtollWithGreegree) {
            if (!q.has(4005)) {
                delete process.env.MM_FROM;
                process.env.MM_STOP = '30';
                let visitedCaranock = false;
                const offGandiusTrack = q.s.onTick(() => {
                    const p = q.pos();
                    if ((p && p.worldX >= 2946 && p.worldZ <= 3035) || q.sawText(/see personally to the decommission/i)) {
                        visitedCaranock = true;
                    }
                });
                try {
                    await runQuestMM({
                        session: q.s,
                        keepAlive: true,
                        daeroOption: 1,
                        stop: () =>
                            mmPhase === 0 &&
                            visitedCaranock &&
                            q.lvl() === 0 &&
                            q.near(2466, 3496, 8) &&
                            q.has(ID.monkeyBones) &&
                            q.has(4004),
                    });
                } catch (err) {
                    if (
                        !/stopped during/i.test(String(err)) &&
                        !(/talk narnode orders/i.test(String(err)) && q.lvl() === 0 && q.near(2466, 3496, 12))
                    ) {
                        throw err;
                    }
                } finally {
                    offGandiusTrack();
                }
            }
            mmPhase = 1;

            // Part 1b: Narnode orders + Daero orders + blindfold to Hangar (handles p_delay(3)/(4) cleanly)
            const zNow = () => q.pos()?.worldZ ?? 0;
            const inHangar = () => q.near(2393, 9892, 16) && zNow() > 6400;
            if (!inHangar()) {
                console.log('PRE_ORDERS_INV', q.inv().length, q.inv().map(i => `${i.id}x${i.count}`).join(','));
                for (const rid of [2552, 2554, 2556, 2558, 2560, 2562, 2564, 2566]) {
                    if (q.has(rid)) await equipById(q, rid);
                }
                if (q.has(4004)) {
                    await q.s.direct({ type: 'dropItem', slot: q.slot(4004)!, reason: 'SDK' });
                    await waitTicks(q.s, 1);
                }
                if (q.inv().length >= 28 && q.has(ID.shark)) {
                    await q.s.direct({ type: 'useInventoryItem', slot: q.slot(ID.shark)!, optionIndex: 1, reason: 'SDK' });
                    await waitTicks(q.s, 1);
                }
                for (let nTry = 0; nTry < 4 && !q.has(4005); nTry++) {
                    await q.guard('narnode orders');
                    const nar = q.npc(/^king narnode/i);
                    if (!nar) {
                        await q.walk('to narnode orders', [{ x: 2466, z: 3497, tol: 2 }]);
                        await waitTicks(q.s, 2);
                        continue;
                    }
                    await q.talkTo(nar);
                    await q.waitUntil(() => q.dialogOpen() || q.has(4005), 20);
                    let closedStreak = 0;
                    for (let t = 0; t < 120 && !(q.has(4005) && !q.dialogOpen()) && !q.stats.died; t++) {
                        const d: any = q.s.sdk.getDialog();
                        if (d?.isOpen) {
                            closedStreak = 0;
                            if (!d.isWaiting) await q.s.sdk.sendClickDialog(0);
                        } else {
                            closedStreak++;
                            if (closedStreak > 12) break;
                        }
                        await waitTicks(q.s, 1);
                    }
                }
                if (!q.has(4005)) throw new Error('Failed obtaining Narnode orders (4005)');
                if (q.lvl() === 0) {
                    await q.walk('to grand tree ladder l0', [{ x: 2467, z: 3495, tol: 1 }]);
                    for (let i = 0; i < 6 && q.lvl() === 0; i++) {
                        const lad = q.findLoc(l => /ladder/i.test(l.name) && Math.abs(l.x - 2466) <= 2 && Math.abs(l.z - 3495) <= 2);
                        if (lad) await q.opLoc(lad, q.opIndex(lad, /^climb[- ]up/i) || 1);
                        await q.waitUntil(() => q.lvl() === 1 || q.dialogOpen(), 10);
                        if (q.dialogOpen()) await q.converse([/^climb up/i], () => q.lvl() === 1, 8);
                    }
                }
                await q.walk('to daero l1', [{ x: 2484, z: 3486, tol: 2 }]);
                const seenDaero = new Set<string>();
                const daeroMenu = (opts: string[]): number => {
                    if (opts.some(o => /south of karamja/i.test(o))) seenDaero.add('journey');
                    if (opts.some(o => /who is garkor/i.test(o))) seenDaero.add('10th squad');
                    if (opts.some(o => /who is caranock/i.test(o))) seenDaero.add('caranock');
                    let k = opts.findIndex(o => /^leave/i.test(o));
                    if (k >= 0) return k;
                    k = opts.findIndex(o => /who is it/i.test(o));
                    if (k >= 0) return k;
                    k = opts.findIndex(o => /^yes/i.test(o));
                    if (k >= 0) return k;
                    k = opts.findIndex(o => /return to previous menu/i.test(o));
                    if (k >= 0) return k;
                    for (const t of ['journey', '10th squad', 'caranock']) {
                        k = opts.findIndex(o => new RegExp(`talk about (the )?${t}`, 'i').test(o));
                        if (k >= 0 && !seenDaero.has(t)) return k;
                    }
                    return opts.findIndex(o => /^talk about/i.test(o));
                };
                for (let attempt = 0; attempt < 5 && !inHangar(); attempt++) {
                    await q.guard('daero orders hangar');
                    const dNpc = q.npc(/^daero$/i);
                    if (!dNpc) {
                        await q.walk('find daero', [{ x: 2482, z: 3488, tol: 2 }]);
                        await waitTicks(q.s, 2);
                        continue;
                    }
                    if (attempt > 0 && dNpc.reachable === false) {
                        await q.walk('around bar to daero', [{ x: 2479, z: 3488, tol: 1 }]);
                    }
                    await q.talkTo(dNpc);
                    await q.waitUntil(() => q.dialogOpen() || inHangar(), 20);
                    let closedStreak = 0;
                    let lastSig = '';
                    let lastAt = -9;
                    for (let t = 0; t < 200 && !inHangar() && !q.stats.died; t++) {
                        const d: any = q.s.sdk.getDialog();
                        if (d?.isOpen) {
                            closedStreak = 0;
                            if (!d.isWaiting) {
                                const opts: string[] = (d.options ?? []).map((o: any) => String(o.text ?? ''));
                                const sig = opts.join('|');
                                if (!(sig === lastSig && t - lastAt < 3 && opts.length > 1)) {
                                    lastSig = sig;
                                    lastAt = t;
                                    const real = opts.some(o => !/click here to continue/i.test(o));
                                    const k = real ? daeroMenu(opts) : -1;
                                    await q.s.sdk.sendClickDialog(k >= 0 ? (d.options[k].index ?? k + 1) : 0);
                                }
                            }
                        } else {
                            closedStreak++;
                            // p_delay(3) decoding + p_delay(4) fadeout take up to ~10 ticks with dialog closed
                            if (closedStreak > 12) break;
                        }
                        await waitTicks(q.s, 1);
                    }
                }
                if (!inHangar()) throw new Error('Failed to travel with Daero to Hangar');
                await waitTicks(q.s, 8);
                await closeDlg();
                for (let attempt = 0; attempt < 4 && !q.sawText(/wait till reinitialisation is complete/i); attempt++) {
                    const dNpc = q.npc(/^daero$/i);
                    if (!dNpc) {
                        await waitTicks(q.s, 2);
                        continue;
                    }
                    await q.talkTo(dNpc);
                    await q.waitUntil(() => q.dialogOpen(), 15);
                    await q.converse([], () => q.sawText(/wait till reinitialisation is complete/i) && !q.dialogOpen(), 60);
                    if (q.sawText(/wait till reinitialisation is complete/i)) break;
                }
            }

            // Part 1c: Run Hangar puzzle -> Waydar -> Crash Island -> Ape Atoll arrival (40..70)
            process.env.MM_FROM = '40';
            process.env.MM_STOP = '70';
            try {
                await runQuestMM({
                    session: q.s,
                    keepAlive: true,
                    daeroOption: 1,
                    stop: () => {
                        if (mmPhase !== 1) return false;
                        const p = q.pos();
                        return !!p && p.level === 0 && p.worldX >= 2796 && p.worldX <= 2807 && p.worldZ >= 2701 && p.worldZ <= 2713;
                    },
                });
            } catch (err) {
                if (!/stopped during/i.test(String(err))) throw err;
            }
            } // !resumeInZooknockWithBar
            mmPhase = 2;
            ctx.setHpFloor?.(false, q.s);

            // Part 2: Direct Stage 80 (jail1 -> Garkor -> Warehouse Dentures -> Cellar Mould -> East Rope)
            // Bypasses walkPath's WALK_DANGER refusal and liveHunters HOLD in jail corridor.
            const xAt = () => q.pos()?.worldX ?? 0;
            const zAt = () => q.pos()?.worldZ ?? 0;
            const inCell = () => {
                const p = q.pos();
                return !!p && p.level === 0 && p.worldX >= 2770 && p.worldX <= 2776 && p.worldZ >= 2793 && p.worldZ <= 2795;
            };
            const inCellar = () => zAt() > 9000;
            const PFMISS = 13;
            const PFM = 14;
            const prayOn = (idx: number) => !!q.st()?.prayers?.activePrayers?.[idx];
            const ptsNow = () => q.st()?.prayers?.prayerPoints ?? 0;
            let s80EatCool = 0;
            let s80PotCool = 0;
            let s80Quiet = 0;
            let s80ForcePfm = false;
            let s80SustainActive = true;
            let s80PrayCool = 0;
            const ensurePfmOn = async () => {
                s80ForcePfm = true;
                if (ptsNow() <= 0 || prayOn(PFM)) return;
                await q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' });
                await q.waitUntil(() => prayOn(PFM), 4);
            };
            const offS80 = q.s.onTick(() => {
                // Auto-eat Shark/Banana & cure poison continuously while Ape Atoll handler is attached
                if (s80EatCool > 0) s80EatCool--;
                else {
                    const eatLimit = ptsNow() === 0 && zAt() > 9000 ? 55 : 46;
                    const c = selectQuestFood(q.st(), { food: [ID.shark, 1963], eatAt: eatLimit });
                    if (c) {
                        s80EatCool = 2;
                        void q.s.direct({ type: 'useInventoryItem', slot: c.item.slot, optionIndex: c.opIndex, reason: 'SDK' });
                    }
                }
                void checkAndCurePoison(q);
                if (!s80SustainActive) return;
                if (s80PotCool > 0) s80PotCool--;
                else if (ptsNow() <= 8) {
                    const pot = [ID.prayer4, ID.prayer3, ID.prayer2, ID.prayer1].find(id => q.has(id));
                    if (pot !== undefined) {
                        s80PotCool = 4;
                        void q.s.direct({ type: 'useInventoryItem', slot: q.slot(pot)!, optionIndex: 1, reason: 'SDK' });
                    }
                }
                // Auto Protect from Melee / Missiles (2-tick toggle cooldown prevents double-toggle off)
                if (s80PrayCool > 0) {
                    s80PrayCool--;
                    return;
                }
                const p = q.pos();
                if (p && ptsNow() > 0) {
                    const d = (n: any) => Math.max(Math.abs(n.x - p.worldX), Math.abs(n.z - p.worldZ));
                    const npcs = (q.st()?.nearbyNpcs ?? []) as any[];
                    const myCombat = (p as any).combatLevel ?? (q.st()?.player as any)?.combatLevel ?? 3;
                    const selfSlot = (q.s as any).client?.selfSlot;
                    const canAggroMe = (n: any) =>
                        isNpcTargetingMe(q.st(), n, selfSlot) ||
                        typeof n.combatLevel !== 'number' ||
                        n.combatLevel * 2 >= myCombat;
                    let w: number | null = s80ForcePfm ? PFM : null;
                    if (w === null && inCellar()) {
                        if (npcs.some(n => /(spider|snake|scorpion|zombie|skeleton)/i.test(n.name) && d(n) <= 3 && canAggroMe(n))) w = PFM;
                    } else if (w === null) {
                        if (npcs.some(n => /(spider|snake|scorpion)/i.test(n.name) && d(n) <= 2 && canAggroMe(n))) w = PFM;
                        else if (npcs.some(n => /archer/i.test(n.name) && d(n) <= (n.x <= 2731 && n.z <= 2765 ? 15 : 8))) w = PFMISS;
                    }
                    if (w !== null) {
                        s80Quiet = 0;
                        if (!prayOn(w)) {
                            s80PrayCool = 2;
                            void q.s.direct({ type: 'togglePrayer', prayerIndex: w, reason: 'SDK' });
                        }
                        return;
                    }
                    if (++s80Quiet >= 3) {
                        for (const i of [PFM, PFMISS]) {
                            if (prayOn(i)) {
                                s80PrayCool = 2;
                                void q.s.direct({ type: 'togglePrayer', prayerIndex: i, reason: 'SDK' });
                                break;
                            }
                        }
                    }
                }
            });
            const { walkPath, sessionWalker } = await import('../../packages/core/src/walk');
            const s80Walker = await sessionWalker(q.s as any);
            const walkStopS80 = async (label: string, pts: Array<{ x: number; z: number; tol?: number }>, stop: () => boolean) => {
                const g = pts[pts.length - 1]!;
                for (let k = 0; k < 3 && !stop() && Math.max(Math.abs(xAt() - g.x), Math.abs(zAt() - g.z)) > (g.tol ?? 2); k++) {
                    await q.guard(label);
                    await walkPath(s80Walker, k === 0 ? pts : [g], { stop: () => stop() || q.hp() <= 0 || q.T() > 35_000 }).catch(() => {});
                }
            };
            const directWalk = async (label: string, pts: Array<[number, number, number?]>, stop?: () => boolean) => {
                for (const [tx, tz, tol = 2] of pts) {
                    for (let attempt = 0; attempt < 4; attempt++) {
                        if (stop?.()) return;
                        if (Math.max(Math.abs(xAt() - tx), Math.abs(zAt() - tz)) <= tol) break;
                        await q.guard(label);
                        await q.s.direct({ type: 'walkTo', x: tx, z: tz, running: true, reason: 'SDK' });
                        for (let t = 0; t < 25; t++) {
                            if (stop?.() || Math.max(Math.abs(xAt() - tx), Math.abs(zAt() - tz)) <= tol) break;
                            const d: any = q.s.sdk.getDialog();
                            if (d?.isOpen && !d.isWaiting && (d.options ?? []).every((o: any) => /continue/i.test(o.text ?? ''))) {
                                await q.s.sdk.sendClickDialog(0);
                            }
                            await waitTicks(q.s, 1);
                        }
                    }
                }
            };
            try {
                const exitJail = async (label: string) => {
                    for (let retry = 0; retry < 8 && (inCell() || zAt() > 2790); retry++) {
                        if (inCell()) {
                            for (let i = 0; i < 240 && inCell(); i++) {
                                await q.guard(`exitJail ${label}`);
                                const d: any = q.s.sdk.getDialog();
                                if (d?.isOpen && !d.isWaiting) {
                                    await q.s.sdk.sendClickDialog(0);
                                    await waitTicks(q.s, 1);
                                    continue;
                                }
                                const g = ((q.st()?.nearbyNpcs ?? []) as any[]).filter(
                                    n => /^(aberab|trefaji)$/i.test(n.name) && (
                                        Math.max(Math.abs(n.x - 2771), Math.abs(n.z - 2796)) <= 4 ||
                                        (n.x >= 2764 && n.x <= 2774 && n.z >= 2795 && n.z <= 2801)
                                    ),
                                );
                                if (g.length > 0) {
                                    await waitTicks(q.s, 1);
                                    continue;
                                }
                                const door = q.findLoc(l => l.x === 2771 && l.z === 2795 && /jail door/i.test(l.name));
                                if (!door) {
                                    await waitTicks(q.s, 1);
                                    continue;
                                }
                                await q.opLoc(door, q.opIndex(door, /pick|open/i));
                                await q.waitUntil(() => !inCell(), 5);
                            }
                            if (inCell()) throw new Error(`Failed exiting jail (${label})`);
                        }
                        await directWalk(`clear jail ${label}`, [[2772, 2800, 1], [2768, 2799, 1], [2765, 2796, 1], [2765, 2785, 2]], inCell);
                        if (!inCell() && zAt() <= 2790) break;
                    }
                };
                if (!resumeInZooknockWithBar && !resumeAtollFromBank && !resumeOnAtollWithGreegree) {
                // Drop royal_seal (4004) to keep space for dentures/mould
                if (q.has(4004)) {
                    await q.s.direct({ type: 'dropItem', slot: q.slot(4004)!, reason: 'SDK' });
                    await waitTicks(q.s, 1);
                }
                // Walk crash site -> ravine for jail1 (keep PFM on so WALK_DANGER exempts Jungle Spiders)
                if (!inCell()) {
                    await ensurePfmOn();
                    await walkStopS80('s80 to ravine', [{ x: 2721, z: 2757, tol: 2 }], inCell);
                    s80ForcePfm = false;
                    for (let t = 0; t < 350 && !inCell(); t++) {
                        await q.guard('s80 wait jail1');
                        await waitTicks(q.s, 1);
                    }
                }
                if (!inCell()) throw new Error('s80 jail1: no knockout');
                await exitJail('jail1');

                // Talk to Garkor (2806, 2764) using directWalk so liveHunters never stalls under Monkey Archers
                const garkorDone = () => q.sawText(/just go and find my squad mage|working somewhere beneath the Ape Atoll/i);
                for (let tries = 0; tries < 10 && !garkorDone(); tries++) {
                    if (inCell() || zAt() > 2790) await exitJail('garkor');
                    s80ForcePfm = false;
                    await directWalk(
                        's80 to garkor',
                        [
                            [2765, 2786, 2], [2770, 2782, 2], [2770, 2776, 2], [2771, 2770, 1],
                            [2764, 2763, 1], [2784, 2764, 1], [2792, 2767, 1], [2807, 2770, 1], [2807, 2763, 1],
                        ],
                        inCell,
                    );
                    if (inCell()) continue;
                    const garkor = q.npc(/^garkor$/i);
                    console.log('S80_GARKOR_TRY', tries, q.pos()?.worldX, q.pos()?.worldZ, garkor ? `${garkor.x},${garkor.z},reach=${garkor.reachable}` : 'none');
                    if (garkor) {
                        await q.talkTo(garkor);
                        await q.waitUntil(() => q.dialogOpen() || garkorDone(), 15);
                        await q.converse([], () => garkorDone() || !q.dialogOpen(), 80);
                    } else {
                        await waitTicks(q.s, 2);
                    }
                }
                if (!garkorDone()) throw new Error('s80 failed talking to Garkor');
                await closeDlg();

                // Warehouse (2764,2764) -> Dentures (4006) -> Cellar -> Mould (4020) -> East Rope
                for (let wh = 0; wh < 6 && !inCellar(); wh++) {
                    if (inCell() || zAt() > 2790) {
                        await exitJail('warehouse');
                        await directWalk(
                            's80 jail to wh',
                            [[2765, 2786, 2], [2770, 2782, 2], [2770, 2776, 2], [2771, 2770, 2], [2764, 2763, 0]],
                            inCell,
                        );
                    } else {
                        await directWalk(
                            's80 garkor to wh',
                            [[2807, 2770, 1], [2792, 2767, 1], [2784, 2764, 2], [2764, 2763, 0]],
                            inCell,
                        );
                    }
                    if (inCell()) continue;
                    for (let i = 0; i < 6 && zAt() < 2764 && !inCell(); i++) {
                        const wd = q.findLoc(l => l.x === 2764 && l.z === 2764 && /door/i.test(l.name));
                        if (wd) await q.opLoc(wd, q.opIndex(wd, /open/i));
                        await q.waitUntil(() => zAt() >= 2764 || inCell(), 6);
                    }
                    if (inCell() || zAt() < 2764) continue;
                    await directWalk('s80 in wh crates', [[2765, 2765, 0], [2769, 2766, 0], [2769, 2768, 0], [2768, 2769, 0]], inCell);
                    if (inCell()) continue;
                    for (let i = 0; i < 8 && !q.has(4006) && !inCell(); i++) {
                        const dc = q.findLoc(l => l.x === 2767 && l.z === 2769 && /crate/i.test(l.name));
                        if (dc) {
                            await q.opLoc(dc, q.opIndex(dc, /search/i));
                            await q.waitUntil(() => q.dialogOpen() || q.has(4006) || inCell(), 10);
                            if (q.dialogOpen()) await q.converse([/^yes$/i], () => q.has(4006) || !q.dialogOpen(), 25);
                        }
                        await waitTicks(q.s, 1);
                    }
                    if (inCell() || !q.has(4006)) continue;
                    await directWalk('s80 to hole south', [[2770, 2765, 0], [2769, 2764, 0]], inCell);
                    if (inCell()) continue;
                    for (let i = 0; i < 8 && !inCellar() && !inCell(); i++) {
                        const hc = q.findLoc(l => l.x === 2769 && l.z === 2765 && /crate/i.test(l.name));
                        if (hc) {
                            await q.opLoc(hc, q.opIndex(hc, /search/i));
                            await q.waitUntil(() => q.dialogOpen() || inCellar() || inCell(), 10);
                            if (q.dialogOpen()) await q.converse([/^yes, i'm sure/i], () => inCellar() || !q.dialogOpen(), 30);
                        }
                        await waitTicks(q.s, 1);
                    }
                }
                if (!inCellar()) throw new Error('s80 failed entering warehouse cellar');
                await directWalk('s80 to mould crate', [[2782, 9171, 1]]);
                if (q.inv().length >= 28 && q.has(ID.shark)) {
                    await q.s.direct({ type: 'useInventoryItem', slot: q.slot(ID.shark)!, optionIndex: 1, reason: 'SDK' });
                    await waitTicks(q.s, 2);
                }
                for (let i = 0; i < 8 && !q.has(4020); i++) {
                    const mc = q.findLoc(l => l.x === 2782 && l.z === 9172 && /crate/i.test(l.name));
                    if (mc) {
                        await q.opLoc(mc, q.opIndex(mc, /search/i));
                        await q.waitUntil(() => q.dialogOpen() || q.has(4020), 10);
                        if (q.dialogOpen()) await q.converse([/^yes$/i], () => q.has(4020) || !q.dialogOpen(), 25);
                    }
                    await waitTicks(q.s, 1);
                }
                if (!q.has(4020)) throw new Error('s80 failed getting Monkey mould');
                await directWalk('s80 to east rope', [[2797, 9169, 1]]);
                for (let i = 0; i < 6 && zAt() > 6400; i++) {
                    const er = q.findLoc(l => l.x === 2798 && l.z === 9169 && /rope/i.test(l.name));
                    if (er) await q.opLoc(er, q.opIndex(er, /climb/i));
                    await q.waitUntil(() => zAt() < 6400, 8);
                }
                await q.s.direct({ type: 'walkTo', x: 2764, z: 2765, running: true, reason: 'SDK' });
                await q.waitUntil(() => zAt() <= 2766 || inCell(), 4);

                // Cross Ape Atoll to Zooknock's dungeon ladder (2763,2703) so MM_FROM=90 starts inside z > 9000
                for (let br = 0; br < 8 && zAt() < 6400; br++) {
                    if (q.lvl() === 0 && zAt() > 2727) {
                        if (inCell() || zAt() > 2790) await exitJail('zooknock1 bridge');
                        s80ForcePfm = false;
                        await directWalk(
                            's80 to bridge ladder',
                            [
                                [2765, 2786, 2], [2770, 2782, 2], [2770, 2776, 2], [2771, 2770, 2],
                                [2776, 2769, 2], [2779, 2764, 2], [2786, 2758, 2], [2796, 2746, 2],
                                [2803, 2735, 1],
                            ],
                            inCell,
                        );
                        if (inCell()) continue;
                        for (let i = 0; i < 6 && q.lvl() !== 2 && !inCell(); i++) {
                            const lad = q.findLoc(l => l.x === 2803 && l.z === 2734 && /ladder/i.test(l.name));
                            if (lad) await q.opLoc(lad, q.opIndex(lad, /climb/i));
                            await q.waitUntil(() => q.lvl() === 2 || inCell(), 8);
                        }
                    }
                    if (q.lvl() === 2) {
                        await directWalk('s80 bridge', [[2803, 2728, 0]], inCell);
                        if (inCell()) continue;
                        for (let i = 0; i < 6 && q.lvl() === 2 && !inCell(); i++) {
                            const end = q.findLoc(l => l.x === 2803 && l.z === 2727 && /end of bridge/i.test(l.name));
                            if (end) await q.opLoc(end, q.opIndex(end, /jump/i));
                            await q.waitUntil(() => (q.lvl() === 0 && zAt() <= 2725) || inCell(), 8);
                        }
                    }
                    if (q.lvl() === 0 && zAt() <= 2726) {
                        await ensurePfmOn();
                        await walkStopS80('s80 to dungeon ladder', [{ x: 2763, z: 2704, tol: 1 }], () => zAt() > 9000);
                        s80ForcePfm = false;
                        for (let i = 0; i < 6 && zAt() < 9000; i++) {
                            const dLad = q.findLoc(l => l.x === 2763 && l.z === 2703 && /ladder/i.test(l.name));
                            if (dLad) await q.opLoc(dLad, q.opIndex(dLad, /climb/i));
                            await q.waitUntil(() => zAt() > 9000, 8);
                        }
                    }
                }
                if (zAt() <= 9000) throw new Error('s80 failed entering Zooknock dungeon');

                // Part 3: Resume quest-mm from stage 90 -> stop once Enchanted bar (4007) exits dungeon (z < 6400)
                s80SustainActive = false;
                process.env.MM_FROM = '90';
                delete process.env.MM_STOP;
                mmPhase = 3;
                try {
                    await runQuestMM({
                        session: q.s,
                        keepAlive: true,
                        daeroOption: 1,
                        stop: () => mmPhase === 3 && zAt() < 6400 && q.has(4007),
                    });
                } catch (err) {
                    if (!/stopped during/i.test(String(err))) throw err;
                }
                mmPhase = 4;
                } else if (resumeAtollFromBank) {
                    // Resumed from bank holding 4007+4020 / 4022 / 4021: fly Daero -> Waydar -> Lumdo directly to Ape Atoll
                    s80SustainActive = true;
                    if (q.lvl() === 0) {
                        await q.walk('to tree ladder resume', [{ x: 2467, z: 3495, tol: 1 }]);
                        for (let i = 0; i < 6 && q.lvl() < 1; i++) {
                            const lad = q.findLoc(l => /ladder/i.test(l.name) && Math.abs(l.x - 2466) <= 2 && Math.abs(l.z - 3495) <= 2);
                            if (lad) await q.opLoc(lad, q.opIndex(lad, /^climb[- ]up/i) || 1);
                            await q.waitUntil(() => q.lvl() === 1 || q.dialogOpen(), 10);
                            if (q.dialogOpen()) await q.converse([/^climb up/i], () => q.lvl() === 1, 8);
                        }
                    }
                    const talkFlightNpc = async (
                        label: string,
                        findNpc: () => any,
                        pats: RegExp[],
                        ok: () => boolean,
                        home?: [number, number],
                        closedLimit = 14,
                    ) => {
                        for (let attempt = 0; attempt < 6 && !ok(); attempt++) {
                            await q.guard(label);
                            let n = findNpc();
                            if (!n && home) {
                                await q.walk(`${label} approach`, [{ x: home[0], z: home[1], tol: 3 }]);
                                n = findNpc();
                            }
                            if (!n) {
                                await waitTicks(q.s, 2);
                                continue;
                            }
                            await q.talkTo(n);
                            await q.waitUntil(() => q.dialogOpen() || ok(), 20);
                            let closedStreak = 0;
                            let lastSig = '';
                            let lastAt = -9;
                            for (let t = 0; t < 180 && !ok() && !q.stats.died; t++) {
                                const d: any = q.s.sdk.getDialog();
                                if (d?.isOpen) {
                                    closedStreak = 0;
                                    if (!d.isWaiting) {
                                        const opts: string[] = (d.options ?? []).map((o: any) => String(o.text ?? ''));
                                        const sig = opts.join('|') + '#' + String(d.text ?? '');
                                        if (!(sig === lastSig && t - lastAt < 3 && opts.length > 1)) {
                                            lastSig = sig;
                                            lastAt = t;
                                            const real = opts.some(o => !/click here to continue/i.test(o));
                                            const k = real ? opts.findIndex(o => pats.some(re => re.test(o))) : -1;
                                            await q.s.sdk.sendClickDialog(k >= 0 ? (d.options[k].index ?? k + 1) : 0);
                                        }
                                    }
                                } else {
                                    closedStreak++;
                                    if (closedStreak > closedLimit) break;
                                }
                                await waitTicks(q.s, 1);
                            }
                        }
                        if (!ok()) throw new Error(`${label} failed`);
                        await closeDlg();
                    };
                    await talkFlightNpc('daero resume', () => q.npc(/^daero$/i), [/^yes/i], () => zAt() > 4400 && q.lvl() === 0 && !q.dialogOpen(), [2484, 3486], 14);
                    await waitTicks(q.s, 6);
                    await talkFlightNpc('waydar resume', () => q.npc(/^waydar$/i), [/^yes/i], () => q.near(2893, 2725, 10) && !q.dialogOpen(), undefined, 14);
                    if (ptsNow() > 0 && !prayOn(PFM)) {
                        await q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' });
                    }
                    await talkFlightNpc('lumdo resume', () => q.npc(/^lumdo$/i), [], () => q.near(2802, 2707, 8) && !q.dialogOpen(), [2891, 2724], 14);
                    for (let i = 0; i < 4 && prayOn(PFM); i++) {
                        await q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' });
                        await waitTicks(q.s, 1);
                    }
                    if (q.has(4022) && q.has(ID.ballOfWool)) {
                        await q.step('resume string amulet', () => q.useOnItem(ID.ballOfWool, 4022), () => q.has(4021), 6, 3);
                    }
                    mmPhase = 4;
                } else if (resumeInZooknockWithBar) {
                    // Resumed inside Zooknock dungeon holding Enchanted bar (4007), Monkey mould (4020), Ball of wool (1759)
                    s80SustainActive = true;
                    for (let i = 0; i < 4 && q.hp() < 64 && q.has(ID.shark); i++) {
                        const h0 = q.hp();
                        await q.s.direct({ type: 'useInventoryItem', slot: q.slot(ID.shark)!, optionIndex: 1, reason: 'SDK' });
                        await q.waitUntil(() => q.hp() > h0, 3);
                    }
                    await checkAndCurePoison(q);
                    if (ptsNow() <= 10) {
                        const pot = [ID.prayer4, ID.prayer3, ID.prayer2, ID.prayer1].find(id => q.has(id));
                        if (pot !== undefined) {
                            await q.s.direct({ type: 'useInventoryItem', slot: q.slot(pot)!, optionIndex: 1, reason: 'SDK' });
                            await waitTicks(q.s, 1);
                        }
                    }
                    await ensurePfmOn();
                    const DUNGEON_IN_RESUME = '2773,9102 2785,9103 2774,9108 2764,9120 2788,9118 2803,9098 2809,9125 2778,9129 2761,9131 2741,9135 2725,9137 2716,9134 2735,9129 2737,9124 2729,9122 2710,9119 2712,9112 2718,9110 2724,9108 2739,9104 2739,9095 2713,9094 2700,9094 2694,9105 2694,9121 2696,9127 2715,9146 2725,9146'
                        .split(' ')
                        .map(s => {
                            const [px, pz] = s.split(',').map(Number);
                            return { x: px!, z: pz!, tol: 2 };
                        });
                    const DUNGEON_OUT_RESUME = [
                        ...DUNGEON_IN_RESUME.reverse().map(pt =>
                            pt.x === 2700 && pt.z === 9094 ? [pt, { x: 2707, z: 9094, tol: 1 }] : [pt],
                        ).flat(),
                        { x: 2763, z: 9104, tol: 1 },
                    ];
                    for (let outTry = 0; outTry < 4 && zAt() > 9000 && !q.near(2763, 9104, 3); outTry++) {
                        if (outTry > 0 && xAt() < 2740 && zAt() < 9110) {
                            await directWalk('unstuck dungeon bend resume', [[2700, 9095, 1], [2707, 9095, 1], [2715, 9095, 1], [2738, 9095, 2]]);
                        }
                        const rem = xAt() <= 2728
                            ? DUNGEON_OUT_RESUME.filter((_, idx) => idx >= 1)
                            : DUNGEON_OUT_RESUME;
                        await walkStopS80('s90 resume dungeon out', rem, () => zAt() < 6400);
                    }
                    if (!q.near(2763, 9104, 4) && zAt() > 9000) {
                        await walkStopS80('s90 resume ladder approach', [{ x: 2763, z: 9104, tol: 1 }], () => zAt() < 6400);
                    }
                    s80ForcePfm = false;
                    for (let i = 0; i < 6 && zAt() > 9000; i++) {
                        const dLad = q.findLoc(l => l.x === 2763 && l.z === 9103 && /ladder/i.test(l.name));
                        if (dLad) await q.opLoc(dLad, q.opIndex(dLad, /climb/i));
                        await q.waitUntil(() => zAt() < 6400, 8);
                    }
                    if (zAt() > 9000) throw new Error('resumeInZooknockWithBar failed exiting dungeon');
                    mmPhase = 4;
                }

                // Part 4: Stage 105 (jail2 -> temple ladder -> fire room -> M'speak Amulet 4021) without walkAtoll rejail
                const hasAmuletNow = () => q.has(4021) || q.s.sdk.getEquipment().some((e: any) => e?.id === 4021);
                const hasGreegreeNow = () => q.has(4031) || q.s.sdk.getEquipment().some((e: any) => e?.id === 4031);
                s80SustainActive = true;
                for (let br2 = 0; br2 < 6 && q.lvl() === 0 && !hasAmuletNow(); br2++) {
                    if (!inCell() && zAt() < 2730) {
                        await ensurePfmOn();
                        await walkStopS80('s105 to ravine', [{ x: 2721, z: 2757, tol: 2 }], inCell);
                        s80ForcePfm = false;
                        for (let t = 0; t < 350 && !inCell(); t++) {
                            await q.guard('s105 wait jail2');
                            await waitTicks(q.s, 1);
                        }
                    }
                    if (inCell() || zAt() > 2790) await exitJail('temple');
                    s80ForcePfm = false;
                    await directWalk(
                        's105 to temple ladder',
                        [
                            [2765, 2786, 2], [2770, 2782, 2], [2770, 2776, 2], [2771, 2770, 2],
                            [2779, 2764, 2], [2788, 2766, 2], [2794, 2772, 0],
                        ],
                        inCell,
                    );
                    if (inCell()) continue;
                    await ensurePfmOn();
                    for (let i = 0; i < 6 && q.lvl() === 0 && !inCell(); i++) {
                        const tLad = q.findLoc(l => l.x === 2794 && l.z === 2773 && /ladder/i.test(l.name));
                        if (tLad) await q.opLoc(tLad, q.opIndex(tLad, /climb/i));
                        await q.waitUntil(() => q.lvl() === 1 || inCell(), 8);
                    }
                    if (q.lvl() === 1) break;
                }
                if (q.lvl() !== 1 && !hasAmuletNow()) throw new Error('s105 failed climbing temple ladder');
                if (!hasAmuletNow()) {
                    await ensurePfmOn();
                    await directWalk('s105 temple roof', [[2806, 2785, 0]]);
                    for (let i = 0; i < 6 && q.lvl() === 1; i++) {
                        const rLad = q.findLoc(l => l.x === 2805 && l.z === 2785 && /ladder/i.test(l.name));
                        if (rLad) await q.opLoc(rLad, q.opIndex(rLad, /climb/i));
                        await q.waitUntil(() => q.lvl() === 0, 8);
                    }
                    for (let i = 0; i < 6 && zAt() <= 9152; i++) {
                        const td = q.findLoc(l => l.x === 2807 && l.z === 2785 && /trapdoor/i.test(l.name));
                        if (td) {
                            const hasClimb = (td.optionsWithIndex ?? []).some((o: any) => /climb/i.test(o.text));
                            await q.opLoc(td, q.opIndex(td, hasClimb ? /climb/i : /open/i));
                            await q.waitUntil(() => zAt() > 9152, hasClimb ? 10 : 4);
                        } else {
                            await waitTicks(q.s, 1);
                        }
                    }
                    if (zAt() <= 9152) throw new Error('s105 failed entering fire room');
                    for (let i = 0; i < 6 && q.has(4007); i++) {
                        await q.guard('s105 fire');
                        const f = q.findLoc(l => /flame|fire/i.test(l.name) && l.x >= 2809 && l.x <= 2813 && l.z >= 9189 && l.z <= 9193) ?? { id: 4765, x: 2809, z: 9191 };
                        await q.useOnLoc(4007, f);
                        await q.waitUntil(() => q.has(4022), 15);
                    }
                    if (!q.has(4022)) throw new Error('s105 failed forging unstrung amulet');
                    await q.step('s105 string amulet', () => q.useOnItem(ID.ballOfWool, 4022), () => q.has(4021), 6, 3);
                    s80ForcePfm = false;
                }

                // Part 5a..5c: Temple -> Monkey Child -> Talisman (4023); skip if Karamjan greegree (4031) already held
                if (!hasGreegreeNow()) {
                s80SustainActive = false;
                process.env.MM_FROM = '105';
                process.env.MM_STOP = '107';
                mmPhase = 5;
                try {
                    await runQuestMM({
                        session: q.s,
                        keepAlive: true,
                        daeroOption: 1,
                        stop: () =>
                            mmPhase === 5 &&
                            !q.has(4021) &&
                            zAt() < 6400 &&
                            q.lvl() === 0 &&
                            (xAt() <= 2786 || zAt() <= 2774),
                    });
                } catch (err) {
                    if (!/stopped during/i.test(String(err)) && !(/walk to garden/i.test(String(err)) && !q.has(4021) && zAt() < 6400)) {
                        throw err;
                    }
                }
                mmPhase = 6;

                // Part 5b: directWalk safely from Temple exit -> Monkey Child's garden (OUTSIDE 2746,2800)
                s80SustainActive = true;
                for (let gTry = 0; gTry < 6 && !q.near(2746, 2800, 1); gTry++) {
                    if (inCell()) await exitJail('to_garden');
                    if (xAt() > 2788 && zAt() > 2775) {
                        await walkStopS80('s107 exit temple', [{ x: 2785, z: 2778, tol: 2 }], () => xAt() <= 2786 || inCell());
                        if (inCell()) continue;
                    }
                    const gardenRoute: Array<[number, number, number?]> =
                        zAt() >= 2792
                            ? [
                                  [2780, 2800, 2],
                                  [2768, 2801, 2],
                                  [2756, 2800, 2],
                                  [2749, 2800, 1],
                                  [2746, 2800, 0],
                              ]
                            : [
                                  [2788, 2774, 2],
                                  [2778, 2772, 2],
                                  [2768, 2776, 2],
                                  [2765, 2786, 2],
                                  [2751, 2787, 1],
                                  [2751, 2792, 1],
                                  [2749, 2800, 1],
                                  [2746, 2800, 0],
                              ];
                    await directWalk('s107 to garden', gardenRoute, inCell);
                }
                if (!q.near(2746, 2800, 1)) throw new Error('s107 failed reaching garden OUTSIDE');

                // Part 5c: Monkey Child -> 5 bananas -> 100 ticks -> Monkey Talisman (4023)
                s80SustainActive = false;
                process.env.MM_FROM = '107';
                process.env.MM_STOP = '108';
                try {
                    await runQuestMM({
                        session: q.s,
                        keepAlive: true,
                        daeroOption: 1,
                        stop: () => mmPhase === 6 && q.has(4023) && !q.dialogOpen(),
                    });
                } catch (err) {
                    if (!/stopped during/i.test(String(err))) throw err;
                }
                mmPhase = 7;
                } // !q.has(4031)

                // Part 5d: directWalk from garden -> Bridge -> Zooknock dungeon -> Greegree (4031) + Ch.3 Cutscene
                s80SustainActive = true;
                for (let b = 0; b < 15 && q.hp() < 75 && q.has(1963); b++) {
                    const h0 = q.hp();
                    await q.s.direct({ type: 'useInventoryItem', slot: q.slot(1963)!, optionIndex: 1, reason: 'SDK' });
                    await q.waitUntil(() => q.hp() > h0 || !q.has(1963), 3);
                }
                for (let br3 = 0; br3 < 8 && zAt() < 6400 && !hasGreegreeNow(); br3++) {
                    if (q.lvl() === 0 && zAt() > 2727) {
                        if (inCell()) await exitJail('zooknock2 bridge');
                        s80ForcePfm = false;
                        await directWalk(
                            's108 to bridge ladder',
                            [
                                [2749, 2800, 1],
                                [2751, 2792, 1],
                                [2751, 2787, 1],
                                [2765, 2786, 2],
                                [2770, 2782, 2],
                                [2770, 2776, 2],
                                [2771, 2770, 2],
                                [2776, 2769, 2],
                                [2779, 2764, 2],
                                [2786, 2758, 2],
                                [2796, 2746, 2],
                                [2803, 2735, 1],
                            ],
                            inCell,
                        );
                        if (inCell()) continue;
                        for (let i = 0; i < 6 && q.lvl() !== 2 && !inCell(); i++) {
                            const lad = q.findLoc(l => l.x === 2803 && l.z === 2734 && /ladder/i.test(l.name));
                            if (lad) await q.opLoc(lad, q.opIndex(lad, /climb/i));
                            await q.waitUntil(() => q.lvl() === 2 || inCell(), 8);
                        }
                    }
                    if (q.lvl() === 2) {
                        await directWalk('s108 bridge', [[2803, 2728, 0]], inCell);
                        if (inCell()) continue;
                        for (let i = 0; i < 6 && q.lvl() === 2 && !inCell(); i++) {
                            const end = q.findLoc(l => l.x === 2803 && l.z === 2727 && /end of bridge/i.test(l.name));
                            if (end) await q.opLoc(end, q.opIndex(end, /jump/i));
                            await q.waitUntil(() => (q.lvl() === 0 && zAt() <= 2725) || inCell(), 8);
                        }
                    }
                    if (q.lvl() === 0 && zAt() <= 2726) {
                        for (let i = 0; i < 3 && q.hp() < 78 && q.has(ID.shark); i++) {
                            const h0 = q.hp();
                            await q.s.direct({ type: 'useInventoryItem', slot: q.slot(ID.shark)!, optionIndex: 1, reason: 'SDK' });
                            await q.waitUntil(() => q.hp() > h0, 3);
                        }
                        await ensurePfmOn();
                        await walkStopS80('s108 to dungeon ladder', [{ x: 2763, z: 2704, tol: 1 }], () => zAt() > 9000);
                        if (Math.max(Math.abs(xAt() - 2763), Math.abs(zAt() - 2704)) > 2 && zAt() <= 2726) {
                            await directWalk('s108 ladder fallback', [[2788, 2715, 2], [2773, 2708, 2], [2763, 2704, 1]]);
                        }
                        s80ForcePfm = false;
                        for (let i = 0; i < 6 && zAt() < 9000; i++) {
                            const dLad = q.findLoc(l => l.x === 2763 && l.z === 2703 && /ladder/i.test(l.name));
                            if (dLad) await q.opLoc(dLad, q.opIndex(dLad, /climb/i));
                            await q.waitUntil(() => zAt() > 9000, 8);
                        }
                    }
                }
                if (!hasGreegreeNow()) {
                    if (zAt() <= 9000) throw new Error('s108 failed entering Zooknock dungeon 2');
                    await ensurePfmOn();
                    const DUNGEON_IN_2 = '2773,9102 2785,9103 2774,9108 2764,9120 2788,9118 2803,9098 2809,9125 2778,9129 2761,9131 2741,9135 2725,9137 2716,9134 2735,9129 2737,9124 2729,9122 2710,9119 2712,9112 2718,9110 2724,9108 2739,9104 2739,9095 2713,9094 2700,9094 2694,9105 2694,9121 2696,9127 2715,9146 2725,9146 2775,9144 2792,9141 2803,9145'
                        .split(' ')
                        .map(s => {
                            const [px, pz] = s.split(',').map(Number);
                            return { x: px!, z: pz!, tol: 2 };
                        });
                    await walkStopS80('s108 to zooknock', DUNGEON_IN_2.slice(0, -1).concat([{ x: 2803, z: 9145, tol: 1 }]), () => false);
                    for (let i = 0; i < 4 && q.hp() < 48 && q.has(ID.shark); i++) {
                        const h0 = q.hp();
                        await q.s.direct({ type: 'useInventoryItem', slot: q.slot(ID.shark)!, optionIndex: 1, reason: 'SDK' });
                        await q.waitUntil(() => q.hp() > h0, 3);
                    }
                    // Give talisman (4023) to Zooknock -> Greegree (4031) -> Chapter 3 cutscene
                    const giveZk = async (itemId: number) => {
                        for (let i = 0; i < 5 && q.has(itemId); i++) {
                            await q.guard(`zooknock2 ${itemId}`);
                            await closeDlg();
                            const zk = q.npc(/^zooknock$/i);
                            if (!zk) {
                                await directWalk('to zooknock2', [[2804, 9143, 2]]);
                                continue;
                            }
                            await q.useOnNpc(itemId, zk);
                            await q.waitUntil(() => !q.has(itemId) || q.dialogOpen(), 15);
                        }
                        if (q.has(itemId)) throw new Error(`s108 failed giving item ${itemId} to Zooknock`);
                        await q.converse([/be back later/i], () => !q.dialogOpen(), 30);
                    };
                    if (q.has(ID.monkeyBones)) await giveZk(ID.monkeyBones);
                    if (q.has(4023)) await giveZk(4023);
                    if (!q.has(4031)) {
                        for (let attempt = 0; attempt < 4 && !q.has(4031); attempt++) {
                            const zk = q.npc(/^zooknock$/i);
                            if (zk) {
                                await q.talkTo(zk);
                                await q.waitUntil(() => q.dialogOpen() || q.has(4031), 15);
                                await q.converse([/need for the monkey talisman/i, /be back later/i], () => q.has(4031) || !q.dialogOpen(), 50);
                            }
                        }
                    }
                    const inCut3 = () => {
                        const p = q.pos();
                        return !!p && p.worldX >= 2624 && p.worldX < 2688 && p.worldZ >= 4544 && p.worldZ < 4608;
                    };
                    await q.converse([/be back later/i], () => inCut3(), 40);
                    await q.waitUntil(() => inCut3(), 40);
                    let shutCut = 0;
                    for (let t = 0; t < 600 && inCut3(); t++) {
                        await q.guard('ch3 cutscene');
                        const d: any = q.s.sdk.getDialog();
                        shutCut = d?.isOpen ? 0 : shutCut + 1;
                        if (d?.isOpen && !d.isWaiting) await q.s.sdk.sendClickDialog(0);
                        if (shutCut >= 4) {
                            const p = q.pos()!;
                            shutCut = 0;
                            await q.s.direct({ type: 'walkTo', x: p.worldX + 1, z: p.worldZ, running: false, reason: 'SDK' });
                        }
                        await waitTicks(q.s, 1);
                    }
                    await q.waitUntil(() => !inCut3() && zAt() > 9000, 15);
                    await closeDlg();
                    if (!q.has(4031)) throw new Error('s108 failed obtaining Karamjan greegree');

                    // Walk DUNGEON_OUT cleanly and climb ladder up (2763,9103) so MM_FROM=110 starts above ground
                    if (zAt() > 9000) {
                        await ensurePfmOn();
                        const DUNGEON_OUT_2 = [
                            ...DUNGEON_IN_2.slice(0, -1).reverse().map(pt =>
                                pt.x === 2700 && pt.z === 9094 ? [pt, { x: 2707, z: 9094, tol: 1 }] : [pt],
                            ).flat(),
                            { x: 2763, z: 9104, tol: 1 },
                        ];
                        for (let outTry = 0; outTry < 4 && zAt() > 9000 && !q.near(2763, 9104, 3); outTry++) {
                            if (outTry > 0 && xAt() < 2740 && zAt() < 9110) {
                                await directWalk('unstuck dungeon bend', [[2700, 9095, 1], [2707, 9095, 1], [2715, 9095, 1], [2738, 9095, 2]]);
                            }
                            const rem = DUNGEON_OUT_2.filter((_, idx) => outTry === 0 || idx >= Math.floor(DUNGEON_OUT_2.length / 2));
                            await walkStopS80('s108 dungeon out', rem.length > 0 ? rem : [{ x: 2763, z: 9104, tol: 1 }], () => zAt() < 6400);
                        }
                        if (!q.near(2763, 9104, 4) && zAt() > 9000) {
                            await walkStopS80('s108 dungeon ladder approach', [{ x: 2763, z: 9104, tol: 1 }], () => zAt() < 6400);
                        }
                        s80ForcePfm = false;
                        for (let i = 0; i < 6 && zAt() > 9000; i++) {
                            const dLad = q.findLoc(l => l.x === 2763 && l.z === 9103 && /ladder/i.test(l.name));
                            if (dLad) await q.opLoc(dLad, q.opIndex(dLad, /climb/i));
                            await q.waitUntil(() => zAt() < 6400, 8);
                        }
                    }
                    s80ForcePfm = false;
                    if (prayOn(PFM)) {
                        await q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' });
                        await q.waitUntil(() => !prayOn(PFM), 4);
                    }
                    if (zAt() > 9000) throw new Error('s108 failed exiting Zooknock dungeon 2');
                }
            } finally {
                offS80();
            }

            // Helpers shared by Part 5e (Kruk/Awowogei mission) and Part 6b (Zoo restock -> Ch.4 -> Sigil)
            const greegreeOn = () => q.s.sdk.getEquipment().some((e: any) => e.id === 4031);
            const wearGreegree = async (label: string) => {
                for (let i = 0; i < 16 && !greegreeOn(); i++) {
                    await q.guard(label);
                    if (q.has(4031)) {
                        await q.s.direct({ type: 'useInventoryItem', slot: q.slot(4031)!, optionIndex: 2, reason: 'SDK' });
                    }
                    await q.waitUntil(() => greegreeOn(), 3);
                }
                if (!greegreeOn()) throw new Error(`${label}: failed equipping Karamjan greegree`);
            };
            const monkeyWalk = async (label: string, pts: Array<{ x: number; z: number; tol?: number }>) => {
                for (const pt of pts) {
                    const tol = pt.tol ?? 2;
                    for (let attempt = 0; attempt < 3 && Math.max(Math.abs(xAt() - pt.x), Math.abs(zAt() - pt.z)) > tol; attempt++) {
                        await q.guard(label);
                        await q.s.bot.walkTo(pt.x, pt.z, tol, { timeout: 45_000 }).catch(() => {});
                    }
                    if (Math.max(Math.abs(xAt() - pt.x), Math.abs(zAt() - pt.z)) > tol + 1) {
                        await directWalk(`${label} fallback`, [[pt.x, pt.z, tol]]);
                    }
                }
            };
            const openBambooGate = async (label: string) => {
                if (zAt() >= 2768 || (zAt() >= 2767 && xAt() >= 2719)) return;
                const needPfm = !prayOn(PFM) && ptsNow() > 0;
                if (needPfm) {
                    await q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' });
                    await waitTicks(q.s, 1);
                }
                try {
                    await monkeyWalk(`${label} to gate`, [{ x: 2720, z: 2763, tol: 1 }]);
                } finally {
                    for (let i = 0; i < 4 && needPfm && prayOn(PFM); i++) {
                        await q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' });
                        await waitTicks(q.s, 1);
                    }
                }
                for (let i = 0; i < 8 && zAt() < 2768; i++) {
                    await q.guard(`${label} gate`);
                    const g = q.findLoc(l => Math.abs(l.x - 2719) <= 2 && Math.abs(l.z - 2766) <= 2 && /bamboo gate/i.test(l.name));
                    if (g) await q.opLoc(g, q.opIndex(g, /open/i));
                    await q.waitUntil(() => zAt() >= 2768 && !q.dialogOpen(), 12);
                    await closeDlg();
                }
                if (zAt() < 2768) throw new Error(`${label}: failed passing bamboo gate`);
            };
            const elder2Npc = () =>
                ((q.st()?.nearbyNpcs ?? []) as any[])
                    .filter(n => /^elder guard$/i.test(n.name))
                    .sort((a, b) => (Math.abs(a.x - 2801) + Math.abs(a.z - 2757)) - (Math.abs(b.x - 2801) + Math.abs(b.z - 2757)))[0];
            const inThrone = () => q.near(2802, 2762, 3) && zAt() >= 2759;
            const talkSafe = async (
                label: string,
                findNpc: () => any,
                pats: RegExp[],
                ok: () => boolean,
                tries = 5,
                home?: [number, number],
                closedLimit = 12,
            ) => {
                for (let attempt = 0; attempt < tries && !ok(); attempt++) {
                    await q.guard(label);
                    let n = findNpc();
                    if (!n && home) {
                        if (greegreeOn()) {
                            await monkeyWalk(`${label} approach`, [{ x: home[0], z: home[1], tol: 3 }]);
                        } else {
                            await q.walk(`${label} approach`, [{ x: home[0], z: home[1], tol: 3 }]);
                        }
                        n = findNpc();
                    }
                    if (!n) {
                        await waitTicks(q.s, 2);
                        continue;
                    }
                    await q.talkTo(n);
                    await q.waitUntil(() => q.dialogOpen() || ok(), 20);
                    let closedStreak = 0;
                    let lastSig = '';
                    let lastAt = -9;
                    for (let t = 0; t < 180 && !ok() && !q.stats.died; t++) {
                        const d: any = q.s.sdk.getDialog();
                        if (d?.isOpen) {
                            closedStreak = 0;
                            if (!d.isWaiting) {
                                const opts: string[] = (d.options ?? []).map((o: any) => String(o.text ?? ''));
                                const sig = opts.join('|') + '#' + String(d.text ?? '');
                                if (!(sig === lastSig && t - lastAt < 3 && opts.length > 1)) {
                                    lastSig = sig;
                                    lastAt = t;
                                    const real = opts.some(o => !/click here to continue/i.test(o));
                                    const k = real ? opts.findIndex(o => pats.some(re => re.test(o))) : -1;
                                    await q.s.sdk.sendClickDialog(k >= 0 ? (d.options[k].index ?? k + 1) : 0);
                                }
                            }
                        } else {
                            closedStreak++;
                            if (closedStreak > closedLimit) break;
                        }
                        await waitTicks(q.s, 1);
                    }
                }
                if (!ok()) throw new Error(`talk ${label} failed`);
                await closeDlg();
            };

            const talkAwowogei = async (label: string): Promise<'complete' | 'need_monkey'> => {
                if (q.has(4021) && !q.s.sdk.getEquipment().some((e: any) => e?.id === 4021)) {
                    await equipById(q, 4021);
                }
                await wearGreegree(`${label} greegree`);
                let outcome: 'complete' | 'need_monkey' | null = null;
                for (let attempt = 0; attempt < 6 && !outcome; attempt++) {
                    await q.guard(label);
                    if (inThrone() && !q.near(2802, 2764, 1)) {
                        await directWalk(`${label} step to throne`, [[2802, 2764, 0]]);
                    }
                    const aw = q.findLoc(l => Math.abs(l.x - 2802) <= 2 && Math.abs(l.z - 2765) <= 2 && /awowogei/i.test(l.name));
                    if (!aw) {
                        await waitTicks(q.s, 1);
                        continue;
                    }
                    await q.opLoc(aw, q.opIndex(aw, /talk/i) || 1);
                    await q.waitUntil(() => q.dialogOpen(), 10);
                    if (!q.dialogOpen()) continue;
                    let transcript = '';
                    let closedStreak = 0;
                    for (let t = 0; t < 120 && !q.stats.died; t++) {
                        const d: any = q.s.sdk.getDialog();
                        if (d?.isOpen) {
                            closedStreak = 0;
                            const page = [d.text ?? '', ...(d.allComponents ?? []).map((c: any) => c.text ?? '')]
                                .filter(Boolean)
                                .join(' ');
                            if (page) transcript += ` ${page}`;
                            if (!d.isWaiting) {
                                await q.s.sdk.sendClickDialog(0);
                            }
                        } else {
                            closedStreak++;
                            if (closedStreak > 4) break;
                        }
                        await waitTicks(q.s, 1);
                    }
                    if (/we will contact you when we are ready|still pondering your proposition|well done!/i.test(transcript)) {
                        outcome = 'complete';
                    } else if (/with one of the captives|lose my faith in you|no,\s*not yet/i.test(transcript)) {
                        outcome = 'need_monkey';
                    }
                }
                if (!outcome) throw new Error(`${label}: failed classifying Awowogei dialog`);
                await closeDlg();
                return outcome;
            };

            const fullPrayPts = skillLvl(q, 'Prayer');
            let awowogeiState: 'unknown' | 'complete' | 'need_monkey' = 'unknown';
            if (q.has(4035)) {
                awowogeiState = 'complete';
            } else if (q.has(4033)) {
                awowogeiState = 'need_monkey';
            } else if (inThrone()) {
                awowogeiState = await talkAwowogei('resume throne');
            }

            // Part 5e: Stage 110 -> 115 cleanly (avoids to_garkor_m stall at Awowogei's hall door 2802,2759)
            if (awowogeiState === 'unknown') {
                if (q.has(4021) && !q.s.sdk.getEquipment().some((e: any) => e?.id === 4021)) {
                    await equipById(q, 4021);
                }
                await wearGreegree('s110 greegree');
                await openBambooGate('gate1');
                await monkeyWalk('s110 to garkor', [
                    { x: 2775, z: 2775, tol: 3 },
                    { x: 2806, z: 2764, tol: 1 },
                ]);
                await talkSafe('garkor monkey', () => q.npc(/^garkor$/i), [], () => q.sawText(/must win his trust/i) && !q.dialogOpen(), 6, [2805, 2762]);
                await monkeyWalk('s110 to elder', [{ x: 2802, z: 2755, tol: 1 }]);
                await talkSafe('elder kruk', elder2Npc, [], () => q.sawText(/name of kruk/i) && !q.dialogOpen(), 5, [2801, 2757]);
                await monkeyWalk('s110 to west tower', [
                    { x: 2720, z: 2768, tol: 2 },
                    { x: 2695, z: 2770, tol: 3 },
                    { x: 2712, z: 2753, tol: 2 },
                    { x: 2714, z: 2766, tol: 0 },
                ]);
                for (let i = 0; i < 6 && q.lvl() !== 2; i++) {
                    const wl = q.findLoc(l => Math.abs(l.x - 2713) <= 1 && Math.abs(l.z - 2766) <= 1 && /ladder/i.test(l.name));
                    if (wl) await q.opLoc(wl, q.opIndex(wl, /climb/i));
                    await q.waitUntil(() => q.lvl() === 2, 10);
                }
                if (q.lvl() !== 2) throw new Error('s110 failed climbing west tower');
                await monkeyWalk('s110 tower bridge', [{ x: 2728, z: 2766, tol: 0 }]);
                for (let i = 0; i < 6 && q.lvl() !== 0; i++) {
                    const el = q.findLoc(l => Math.abs(l.x - 2729) <= 1 && Math.abs(l.z - 2766) <= 1 && /ladder/i.test(l.name));
                    if (el) await q.opLoc(el, q.opIndex(el, /climb/i));
                    await q.waitUntil(() => q.lvl() === 0, 10);
                }
                if (q.lvl() !== 0) throw new Error('s110 failed climbing east tower down');
                await talkSafe('kruk', () => q.npc(/^kruk$/i), [], () => inThrone() && !q.dialogOpen(), 6, [2728, 2765]);
                awowogeiState = await talkAwowogei('s110 awowogei');
                if (awowogeiState !== 'need_monkey' && awowogeiState !== 'complete') {
                    throw new Error('s110 failed Awowogei mission');
                }
            }

            if (awowogeiState !== 'complete') {
                // Part 6a: Run MM_FROM=115 from Awowogei's throne -> Ardougne Zoo cage (4033) & exit cage
                if (!q.has(4033)) {
                    const inZooCage = () => {
                        const p = q.pos();
                        if (!p) return false;
                        const cx = p.worldX, cz = p.worldZ;
                        return (
                            (cx >= 2598 && cx <= 2600 && cz >= 3274 && cz <= 3278) ||
                            (cx >= 2600 && cx <= 2604 && cz >= 3276 && cz <= 3282) ||
                            (cx >= 2605 && cx <= 2606 && cz >= 3276 && cz <= 3281)
                        );
                    };
                    process.env.MM_FROM = '115';
                    delete process.env.MM_STOP;
                    mmPhase = 8;
                    try {
                        await runQuestMM({
                            session: q.s,
                            keepAlive: true,
                            daeroOption: 1,
                            stop: () => mmPhase === 8 && q.has(4033) && q.near(2602, 3274, 8) && !inZooCage() && !q.dialogOpen(),
                        });
                    } catch (err) {
                        if (!/stopped during/i.test(String(err))) throw err;
                    }
                    mmPhase = 9;
                    ctx.setHpFloor?.(true, q.s);
                }

                // Part 6b: Restock at Ardy Bank only if not already carrying Demon gear -> travel overland (NO teleports/Spirit Trees holding monkey 4033!)
                if (!(hasGreegreeOnSelf && zAt() >= 2690 && zAt() <= 2820 && xAt() >= 2685 && xAt() <= 2825)) {
                    const unequipBeforeDemon = new Set<number>([
                        ID.berserkerHelm,
                        ID.runeFullHelm,
                        ID.blackFullHelm,
                        ID.runePlatebody,
                        ID.blackPlatebody,
                        ID.runePlatelegs,
                        ID.blackPlatelegs,
                    ]);
                    const wornDemonEq = q.s.sdk.getEquipment();
                    const hasBadDemonGear = wornDemonEq.some(
                        (eq: any) => (eq.id >= 2552 && eq.id <= 2566) || unequipBeforeDemon.has(eq.id),
                    );
                    const hasStaffNow = q.has(ID.staffOfFire) || wornDemonEq.some((e: any) => e.id === ID.staffOfFire);
                    const demonCastsNow = q.cnt(ID.blood) + q.cnt(ID.death) + q.cnt(ID.chaos);
                    const hasRangedNow =
                        [ID.magicShortbow, ID.yewShortbow].some(id => q.has(id)) &&
                        [ID.runeArrow, ID.addyArrow, ID.ironArrow].some(id => q.cnt(id) >= 120);
                    const alreadyStockedForDemon =
                        !hasBadDemonGear &&
                        hasStaffNow &&
                        q.cnt(ID.air) >= 400 &&
                        q.cnt(ID.law) >= 3 &&
                        (demonCastsNow >= 120 || hasRangedNow) &&
                        [ID.prayer4, ID.prayer3, ID.prayer2, ID.prayer1].some(id => q.has(id)) &&
                        q.cnt(ID.shark) >= 6 &&
                        q.inv().length <= 23;

                    if (!alreadyStockedForDemon) {
                        await q.walk('zoo to ardy bank', [
                            { x: 2628, z: 3280, tol: 2 },
                            { x: 2655, z: 3283, tol: 2 },
                        ]);
                        // Remove Ring of Dueling AND melee armor (negative Magic/Ranged attack penalty!) before Jungle Demon fight
                        for (const eq of [...q.s.sdk.getEquipment()]) {
                            if ((eq.id >= 2552 && eq.id <= 2566) || unequipBeforeDemon.has(eq.id)) {
                                await q.s.bot.unequipItem(eq);
                                await waitTicks(q.s, 1);
                            }
                        }
                        await openBankChecked(q);
                        // Deposit any leftover clutter & Ring of Dueling (keep monkey 4033, runes, greegree, staff, melee fallback, amulet, sharks!)
                        await depositAllExceptIds(
                            q,
                            new Set([ID.blood, ID.death, ID.chaos, ID.air, ID.fire, ID.law, ID.staffOfFire, ID.dragonLong, ID.excalibur, 4021, 4031, 4033, ID.shark, ID.prayer4, ID.prayer3, ID.prayer2, ID.prayer1]),
                        );
                        if (!q.has(ID.staffOfFire) && !q.s.sdk.getEquipment().some((e: any) => e.id === ID.staffOfFire) && bankCount(ID.staffOfFire) > 0) {
                            await withdrawIds(q, [{ id: ID.staffOfFire, amount: 1 }]);
                        }
                        if (q.cnt(ID.blood) < 150 && bankCount(ID.blood) > 0) {
                            await withdrawIds(q, [{ id: ID.blood, amount: Math.min(200, bankCount(ID.blood)) }]);
                        }
                        if (q.cnt(ID.death) < 150 && bankCount(ID.death) > 0) {
                            await withdrawIds(q, [{ id: ID.death, amount: Math.min(200, bankCount(ID.death)) }]);
                        }
                        if (q.cnt(ID.chaos) < 200 && bankCount(ID.chaos) > 0) {
                            await withdrawIds(q, [{ id: ID.chaos, amount: Math.min(250, bankCount(ID.chaos)) }]);
                        }
                        if (q.cnt(ID.air) < 600 && bankCount(ID.air) > 0) {
                            await withdrawIds(q, [{ id: ID.air, amount: Math.min(800, bankCount(ID.air)) }]);
                        }
                        if (q.cnt(ID.fire) < 10 && bankCount(ID.fire) > 0) {
                            await withdrawIds(q, [{ id: ID.fire, amount: Math.min(20, bankCount(ID.fire)) }]);
                        }
                        if (q.cnt(ID.law) < 3 && bankCount(ID.law) > 0) {
                            await withdrawIds(q, [{ id: ID.law, amount: Math.min(5, bankCount(ID.law)) }]);
                        }
                        const castRunesTotal = q.cnt(ID.blood) + q.cnt(ID.death) + q.cnt(ID.chaos);
                        const demonBowId = castRunesTotal < 120 ? [ID.magicShortbow, ID.yewShortbow].find(id => bankCount(id) > 0) : undefined;
                        const demonArrowId = castRunesTotal < 120 ? [ID.runeArrow, ID.addyArrow, ID.ironArrow].find(id => bankCount(id) > 0) : undefined;
                        if (demonBowId && demonArrowId) {
                            await withdrawIds(q, [
                                { id: demonBowId, amount: 1 },
                                { id: demonArrowId, amount: Math.min(250, bankCount(demonArrowId)) },
                            ]);
                        }
                        if (castRunesTotal < 120 && ![ID.dragonLong, ID.excalibur].some(id => q.has(id))) {
                            const meleeBackupId = [ID.dragonLong, ID.excalibur].find(id => bankCount(id) > 0);
                            if (meleeBackupId) await withdrawIds(q, [{ id: meleeBackupId, amount: 1 }]);
                        }
                        let demonPots = 0;
                        for (const pid of [ID.prayer4, ID.prayer3, ID.prayer2, ID.prayer1]) {
                            const avail = bankCount(pid);
                            if (avail > 0 && demonPots < 2 && q.inv().length < 23) {
                                const take = Math.min(avail, 2 - demonPots, 23 - q.inv().length);
                                await withdrawIds(q, [{ id: pid, amount: take }]);
                                demonPots += take;
                            }
                        }
                        // Leave at least 6 free slots for Sigil (4035) + Narnode reward (coins + diamonds)
                        const sharkRoom = Math.max(0, 22 - q.inv().length);
                        if (sharkRoom > 0 && bankCount(ID.shark) > 0) {
                            await withdrawIds(q, [{ id: ID.shark, amount: Math.min(sharkRoom, 10, bankCount(ID.shark)) }]);
                        }
                        await closeBankChecked(q);
                    }

                    if (!q.has(4033)) throw new Error('Lost backpack monkey 4033 before Stronghold walk');
                    if (ptsNow() < fullPrayPts - 15) {
                        await rechargePrayerOptimal(q, { fallbackAltar: { id: 409, x: 2617, z: 3309, standX: 2617, standZ: 3308 } });
                    }

                    await travelToGnomeStronghold(q, 's14 ch4 to stronghold');
                    if (!q.has(4033)) throw new Error('Lost backpack monkey 4033 during Stronghold travel');
                    await q.walk('stronghold to grand tree ch4', [
                        { x: 2458, z: 3463, tol: 2 },
                        { x: 2465, z: 3490, tol: 1 },
                    ]);
                    for (let i = 0; i < 6 && zAt() < 3493; i++) {
                        const td = q.findLoc(l => /tree door/i.test(l.name) && Math.abs(l.x - 2465) <= 2 && Math.abs(l.z - 3492) <= 2);
                        if (td) await q.opLoc(td, q.opIndex(td, /open/i));
                        await q.waitUntil(() => zAt() >= 3493, 8);
                    }
                    await q.walk('to tree ladder ch4', [
                        { x: 2466, z: 3494, tol: 1 },
                        { x: 2467, z: 3495, tol: 1 },
                    ]);
                    for (let i = 0; i < 6 && q.lvl() < 1; i++) {
                        const lad = q.findLoc(l => /ladder/i.test(l.name) && Math.abs(l.x - 2466) <= 2 && Math.abs(l.z - 3495) <= 2);
                        if (lad) await q.opLoc(lad, q.opIndex(lad, /^climb[- ]up/i) || 1);
                        await q.waitUntil(() => q.lvl() === 1 || q.dialogOpen(), 10);
                        if (q.dialogOpen()) await q.converse([/^climb up/i], () => q.lvl() === 1, 8);
                    }
                    if (!q.has(4033)) throw new Error('Lost backpack monkey 4033 before Daero');
                    await talkSafe('daero ch4', () => q.npc(/^daero$/i), [/^yes/i], () => zAt() > 4400 && q.lvl() === 0 && !q.dialogOpen(), 6, [2484, 3486], 14);
                    await waitTicks(q.s, 6);
                    await talkSafe('waydar ch4', () => q.npc(/^waydar$/i), [/^yes/i], () => q.near(2893, 2725, 10) && !q.dialogOpen(), 6, undefined, 14);
                    // Brief PFM on Crash Island in case scorpions interrupt Lumdo; pause hpFloor strictly for Ape Atoll Ch.4
                    ctx.setHpFloor?.(false, q.s);
                    if (ptsNow() > 0 && !prayOn(PFM)) {
                        await q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' });
                    }
                    await talkSafe('lumdo ch4', () => q.npc(/^lumdo$/i), [], () => q.near(2802, 2707, 8) && !q.dialogOpen(), 6, [2891, 2724], 14);
                    for (let i = 0; i < 4 && prayOn(PFM); i++) {
                        await q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' });
                        await waitTicks(q.s, 1);
                    }
                } else {
                    ctx.setHpFloor?.(false, q.s);
                }

                await wearGreegree('atoll greegree ch4');
                if (!inThrone()) {
                    await openBambooGate('gate2');
                    await monkeyWalk('ch4 to elder', [{ x: 2775, z: 2775, tol: 3 }, { x: 2802, z: 2755, tol: 1 }]);
                    await talkSafe('elder in ch4', elder2Npc, [/speak with awowogei again/i], () => inThrone() && !q.dialogOpen(), 6, [2801, 2757]);
                }
                const ch4Res = await talkAwowogei('ch4 captive');
                if (ch4Res !== 'complete') {
                    throw new Error(`s14 ch4 Awowogei did not complete mission (got ${ch4Res}, has4033=${q.has(4033)})`);
                }
            }

            if (!q.has(4035)) {
                if (inThrone()) {
                    await directWalk('leave hall door', [[2802, 2759, 0]]);
                    await talkSafe('elder leave ch4', elder2Npc, [/leave now/i], () => !inThrone() && !q.dialogOpen(), 6);
                }
                await monkeyWalk('ch4 to garkor 3', [
                    { x: 2805, z: 2757, tol: 1 },
                    { x: 2806, z: 2764, tol: 1 },
                ]);
                const inCut4 = () => {
                    const p = q.pos();
                    return !!p && p.level === 1 && p.worldX >= 2624 && p.worldX < 2688 && p.worldZ >= 4544 && p.worldZ < 4608;
                };
                await talkSafe('garkor ch4', () => q.npc(/^garkor$/i), [], () => inCut4(), 6, [2805, 2762]);
                let shut4 = 0;
                for (let t = 0; t < 600 && inCut4(); t++) {
                    await q.guard('ch4 cutscene');
                    const d: any = q.s.sdk.getDialog();
                    shut4 = d?.isOpen ? 0 : shut4 + 1;
                    if (d?.isOpen && !d.isWaiting) await q.s.sdk.sendClickDialog(0);
                    if (shut4 >= 4) {
                        const p = q.pos()!;
                        shut4 = 0;
                        await q.s.direct({ type: 'walkTo', x: p.worldX + 1, z: p.worldZ, running: false, reason: 'SDK' });
                    }
                    await waitTicks(q.s, 1);
                }
                await q.waitUntil(() => !inCut4() && zAt() < 4000, 15);
                await closeDlg();
                await talkSafe('garkor sigil', () => q.npc(/^garkor$/i), [], () => q.has(4035) && !q.dialogOpen(), 6, [2805, 2762]);
            }
            // If Prayer dropped significantly below full (< fullPrayPts - 10), top up via Temple West doors (2787, 2786) -> Gorilla Statue (4859)
            if ((q.st()?.prayers?.prayerPoints ?? 0) < fullPrayPts - 10) {
                try {
                    await directWalk('sigil to temple west door', [
                        [2807, 2770, 1],
                        [2792, 2767, 1],
                        [2784, 2768, 2],
                        [2785, 2786, 1],
                    ]);
                    for (const door of q.locs().filter(l => (l.id === 3587 || l.id === 3588) && Math.abs(l.x - 2787) <= 1 && Math.abs(l.z - 2786) <= 2)) {
                        if (q.opIndex(door, /open/i) > 0) {
                            await q.opLoc(door, q.opIndex(door, /open/i));
                            await waitTicks(q.s, 1);
                        }
                    }
                    await directWalk('temple door to gorilla altar', [
                        [2793, 2786, 2],
                        [2797, 2791, 1],
                    ]);
                    const gAltar = q.findLoc(l => l.id === 4859 || /gorilla statue/i.test(l.name));
                    if (gAltar) {
                        for (let ga = 0; ga < 3 && (q.st()?.prayers?.prayerPoints ?? 0) < fullPrayPts; ga++) {
                            await q.opLoc(gAltar, q.opIndex(gAltar, /pray/i) || 1);
                            await q.waitUntil(() => (q.st()?.prayers?.prayerPoints ?? 0) >= fullPrayPts, 8);
                        }
                    }
                } catch {
                    // Proceed straight to MM_FROM=120; carried prayer pots cover demon
                }
            }
            if (!q.has(4035)) throw new Error('Failed receiving 10th squad sigil (4035)');

            // Re-enable HP-floor protection BEFORE MM_FROM=120 Jungle Demon fight
            ctx.setHpFloor?.(true, q.s);

            const useRangedDemonFallback =
                q.cnt(ID.blood) + q.cnt(ID.death) + q.cnt(ID.chaos) < 120 &&
                [ID.magicShortbow, ID.yewShortbow].some(id => q.has(id)) &&
                [ID.runeArrow, ID.addyArrow, ID.ironArrow].some(id => q.has(id));

            if (useRangedDemonFallback) {
                const bowId = [ID.magicShortbow, ID.yewShortbow].find(id => q.has(id))!;
                const arrowId = [ID.runeArrow, ID.addyArrow, ID.ironArrow].find(id => q.has(id))!;
                await equipById(q, bowId);
                await equipById(q, arrowId);
                await q.styleOnly('jungle demon bow', 'Ranged');
                const inBattle = () => {
                    const p = q.pos();
                    return !!p && p.level === 1 && p.worldX >= 2688 && p.worldX < 2752 && p.worldZ >= 9152 && p.worldZ < 9216;
                };
                const sigil = q.inv().find((i: any) => i.id === 4035);
                if (sigil && !inBattle()) {
                    await q.step('wear sigil ranged', () => q.s.direct({ type: 'useInventoryItem', slot: sigil.slot, optionIndex: 2, reason: 'SDK' }), inBattle, 40, 2);
                }
                const PFMAGIC = 12;
                const demonNpc = () => q.npc(/^jungle demon$/i);
                const demonAlive = () => {
                    const n = demonNpc();
                    return n && n.hp !== 0 ? n : null;
                };
                const countDemonArrows = () => [ID.runeArrow, ID.addyArrow, ID.ironArrow].reduce((sum, id) => {
                    const eqCount = (q.st()?.equipment ?? []).filter((e: any) => e?.id === id).reduce((s: number, e: any) => s + (e.count ?? 1), 0);
                    return sum + q.cnt(id) + eqCount;
                }, 0);
                const hasDemonMelee = () => [ID.dragonLong, ID.excalibur].some(
                    id => q.has(id) || (q.st()?.equipment ?? []).some((e: any) => e?.id === id),
                );
                const useGuard = hasSessionPrayerGuard(q.s?.sdk);
                const releaseDemonHold = useGuard ? protectSessionPrayer(q.s.sdk, PFMAGIC) : holdSessionPrayer(q.s.sdk);
                const demonFlicker = useGuard ? null : createPrayerFlicker(PFMAGIC);
                let seenDead = 0;
                try {
                    await q.converse([], () => {
                        if (!useGuard && !prayOn(PFMAGIC) && ptsNow() > 0) void q.s.direct({ type: 'togglePrayer', prayerIndex: PFMAGIC, reason: 'SDK' });
                        return !!demonAlive() && (useGuard || prayOn(PFMAGIC));
                    }, 80);
                    let lastStep = -99;
                    let lastDemonAtk = -99;
                    for (let t = 0; t < 1500; t++) {
                        await q.guard('demon ranged');
                        const d: any = q.s.sdk.getDialog();
                        if (d?.isOpen && !d.isWaiting) void q.s.sdk.sendClickDialog(0);
                        if (ptsNow() <= 6) {
                            const pot = [ID.prayer4, ID.prayer3, ID.prayer2, ID.prayer1].find(id => q.has(id));
                            if (pot) await q.s.direct({ type: 'useInventoryItem', slot: q.slot(pot)!, optionIndex: 1, reason: 'SDK' });
                        }
                        const n = demonAlive();
                        if (demonFlicker) await demonFlicker.tick(q, !!n && ptsNow() > 0);
                        if (!n) {
                            if (++seenDead >= 3) break;
                            await waitTicks(q.s, 1);
                            continue;
                        }
                        seenDead = 0;
                        const arrowsLeft = countDemonArrows();
                        if (arrowsLeft === 0 && !hasDemonMelee()) {
                            // Never loop with 0 arrows and no melee weapon: escape with PFMAGIC (12) ON.
                            let escapedDemon = false;
                            for (const [comp, tx, tz] of [
                                ['magic:varrock_teleport', 3213, 3424],
                                ['magic:camelot_teleport', 2757, 3477],
                                ['magic:ardougne_teleport', 2661, 3301],
                                ['magic:lumbridge_teleport', 3222, 3218],
                            ] as const) {
                                const res = await safeTeleWithStaff(q, `jungle demon 0 arrows (${comp})`, comp, tx, tz, { walkFallback: false, required: false });
                                if (res.ok) {
                                    escapedDemon = true;
                                    break;
                                }
                            }
                            if (!escapedDemon) await safeEscapeCombat(q.s);
                            await q.fail('Jungle Demon ranged fallback ran out of arrows with no melee weapon');
                        }
                        const p = q.pos()!;
                        const cx = n.tileX !== undefined ? n.tileX + 1 : n.x;
                        const cz = n.tileZ !== undefined ? n.tileZ + 1 : n.z;
                        const dist = Math.max(Math.abs(p.worldX - cx), Math.abs(p.worldZ - cz));
                        if (arrowsLeft > 0 && dist <= 3 && q.T() - lastStep >= 3) {
                            const dx = Math.sign(p.worldX - cx) || 1;
                            const dz = Math.sign(p.worldZ - cz) || 1;
                            const tx = Math.min(2749, Math.max(2690, p.worldX + 6 * dx));
                            const tz = Math.min(9213, Math.max(9154, p.worldZ + 6 * dz));
                            lastStep = q.T();
                            await q.s.direct({ type: 'walkTo', x: tx, z: tz, running: true, reason: 'SDK' });
                        }
                        await maybeTriggerWeaponSpecial(q, { minEnergy: 550 });
                        const act = await combatCastOrMelee(q, n, {
                            hasRunes: () => false,
                            rangedBows: [ID.magicShortbow, ID.yewShortbow],
                            rangedArrows: [ID.runeArrow, ID.addyArrow, ID.ironArrow],
                            meleeWeapons: [ID.dragonLong, ID.excalibur],
                            nowTick: q.T(),
                            lastAttackTick: lastDemonAtk,
                            attackCooldownTicks: 3,
                            eatAt: 42,
                            foodIds: [ID.shark],
                            prayerIndex: PFMAGIC,
                        });
                        if (act === 'ranged' || act === 'melee') lastDemonAtk = q.T();
                        await waitTicks(q.s, 1);
                    }
                    if (demonFlicker) await demonFlicker.tick(q, false);
                } finally {
                    releaseDemonHold.release();
                }
                if (q.has(ID.staffOfFire)) await equipById(q, ID.staffOfFire);
                process.env.MM_FROM = '140';
                delete process.env.MM_STOP;
                await runQuestMM({ session: q.s, keepAlive: true, daeroOption: 1 });
            } else {
                if (q.has(ID.staffOfFire)) await equipById(q, ID.staffOfFire);
                // Part 7: Resume quest-mm from stage 120 (Sigil -> Jungle Demon -> Varrock Tele -> Narnode -> Daero Option 1)
                process.env.MM_FROM = '120';
                delete process.env.MM_STOP;
                await runQuestMM({ session: q.s, keepAlive: true, daeroOption: 1 });
            }
        } finally {
            if (prevFrom === undefined) delete process.env.MM_FROM;
            else process.env.MM_FROM = prevFrom;
            if (prevStop === undefined) delete process.env.MM_STOP;
            else process.env.MM_STOP = prevStop;
            ctx.setHpFloor?.(true, q.s);
            prepEatActive = true;
        }

        // =====================================================================
        // 6. Verify 5x99 + 141 QP + Clean Bank & Checkpoint
        // =====================================================================
        const mmState = questStateOf(q, 'Monkey Madness');
        const five99 = ['Attack', 'Strength', 'Defence', 'Hitpoints', 'Agility'].map(s => `${s}:${skillLvl(q, s)}`);
        if (mmState !== 'complete') {
            throw new Error(`Expected Monkey Madness complete, got ${mmState}`);
        }
        for (const sk of ['Attack', 'Strength', 'Defence', 'Hitpoints', 'Agility']) {
            if (skillLvl(q, sk) < 99) {
                throw new Error(`Expected 5x99 after Daero Option 1, got ${five99.join(', ')}`);
            }
        }

        // Teleport to Ardougne/Varrock (or Stronghold Spirit Tree -> Khazard -> Ardy) and deposit MM leftovers cleanly
        const endTele1 = await safeTeleWithStaff(q, 'ardy tele end s14', 'magic:ardougne_teleport', 2662, 3305, {
            walkFallback: false,
            required: false,
        });
        if (!endTele1.ok) {
            const endTele2 = await safeTeleWithStaff(q, 'varrock tele end s14', 'magic:varrock_teleport', 3213, 3424, {
                walkFallback: false,
                required: false,
            });
            if (!endTele2.ok && (q.pos()?.worldX ?? 9999) < 2520 && (q.pos()?.worldZ ?? 0) >= 3380) {
                await q.walk('to stronghold spirit tree end s14', [{ x: 2461, z: 3444, tol: 2 }]);
                const tree = q.findLoc(l => /spirit tree/i.test(l.name ?? '') && l.distance <= 10);
                if (tree) {
                    await q.opLoc(tree, q.opIndex(tree, /teleport|talk/i) || 1);
                    await q.waitUntil(() => q.dialogOpen() || q.near(2555, 3260, 10), 10);
                    if (q.dialogOpen()) {
                        await q.converse([/where can i go/i, /battlefield of khazard/i], () => q.near(2555, 3260, 10), 20);
                    }
                    await closeDlg();
                }
            }
        }
        await openNearestBank(q, 'end bank s14');
        await unequipAll();
        await depositAllExceptIds(q, new Set([]));
        await closeBankChecked(q);

        console.log(`SWEEP 14 COMPLETE: ${five99.join(' ')}`);
        logCheckpoint(q, SWEEP, tracker, {
            expectedQp: 141,
            expectedCompleted: ['Monkey Madness'],
            expectedStarted: [],
            expectedMinLevels: {
                Attack: 99,
                Strength: 99,
                Defence: 99,
                Hitpoints: 99,
                Agility: 99,
            },
        });
        await q.end(true, `sweep ${SWEEP} end`);
    } catch (e) {
        await safeEscapeCombat(q.s).catch(() => {});
        recordDiscrepancy(SWEEP, 'Sweep 14 Execution Error', 'Clean completion', String(e), 'bug', q.T());
        await q.fail(String(e));
    } finally {
        offPrepEat();
    }
}

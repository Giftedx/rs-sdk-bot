// Strict Ironman live run, quest sweep 12 (stage module for run-module.ts): its receipt passes at 135 quest points or
// more (stage-receipt.ts).

import { componentId } from '../../packages/core/src/logout';
import { hasSessionPrayerGuard, holdSessionPrayer, protectSessionPrayer } from '../../packages/core/src/prayer-guard';
import { journalText, readQuestJournalStage } from '../../packages/core/src/quest-journal';
import { waitTicks } from '../../packages/core/src/ticks';
import {
    VIKING_DRAUGEN_FIGHT_TICKS,
    VIKING_DRAUGEN_PHASE_TICKS,
    VIKING_DRAUGEN_SPAWNS,
    VIKING_FOOD_IDS,
    VIKING_LOCATE_STEPS,
    VIKING_RESERVED_FOOD,
    shouldAttackDraugen,
} from '../../scripts/generated/quest-viking';
import type { QuestCtx, RunnerContext } from '../ironman-live-test/runner';
import {
    acquireLawRunes,
    batchProcess5PerTick,
    bestOwnedPickaxeId,
    buyShopResilient,
    createOwnKillLootGuard,
    createPrayerFlicker,
    ensureBestPickaxe,
    ensureTransportWarchest,
    equipBestOwned,
    fastCookRange,
    fastKillAndLoot,
    fastMineRock,
    fastThieveKnight,
    fastThreeTickFish,
    isNpcTargetingMe,
    isNpcTargetingOtherPlayer,
    isPlayerTargetingNpc,
    maybeTriggerWeaponSpecial,
    openNearestBank,
    pickupSafeGroundItem,
    rechargePrayerOptimal,
    resolveSelfSlot,
    runecraftRunePack,
    safeSettleSessions,
    safeTeleWithStaff,
    smartTravel,
    threeTickCutCycle,
    TRAVEL_COIN_FLOAT,
    type FixedGroundSpawn,
} from './live-safety';

const SWEEP = 12;

const ID = {
    coins: 995,
    knife: 946,
    tinderbox: 590,
    hammer: 2347,
    runeAxe: 1359,
    adamAxe: 1357,
    mithAxe: 1355,
    steelAxe: 1353,
    bronzeAxe: 1351,
    excalibur: 35,
    dragonMace: 1434,
    dragonLong: 1305,
    runePlatebody: 1127,
    runePlatelegs: 1079,
    berserkerHelm: 3751,
    archerHelm: 3749,
    farseerHelm: 3755,
    amuletPower: 1731,
    amuletStr: 1725,
    shortbow: 841,
    oakShortbow: 843,
    yewShortbow: 857,
    yewShortbowU: 68,
    yewLog: 1515,
    logs: 1511,
    flax: 1779,
    bowString: 1777,
    arrowShaft: 52,
    feather: 314,
    headlessArrow: 53,
    ironArrowtips: 40,
    ironArrow: 884,
    bronzeDagger: 1205,
    bronzeArrow: 882,
    rawShark: 383,
    beer: 1917,
    cabbage: 1965,
    potato: 1942,
    onion: 1957,
    salmon: 329,
    trout: 333,
    tuna: 361,
    lobster: 379,
    swordfish: 373,
    shark: 385,
    cake: 1891,
    cake23: 1893,
    cakeSlice: 1895,
    chocCake: 1901,
    harpoon: 311,
    bronzePickaxe: 1265,
    ironOre: 440,
    coal: 453,
    steelBar: 2353,
    unlitCandle: 36,
    seaweed: 401,
    sodaAsh: 1781,
    bucketSand: 1783,
    staffOfAir: 1381,
    staffOfWater: 1383,
    staffOfFire: 1387,
    nature: 561,
    // Fremennik
    lyreUnstrung: 3688,
    lyreStrung: 3689,
    lyreEnchanted: 3690,
    branch: 3692,
    fleece: 3693,
    wool: 3694,
    rock: 3695,
    talisman: 3696,
    talismanUn: 3697,
    flower: 3698,
    song: 3699,
    boots: 3700,
    huntMap: 3701,
    bowstringVik: 3702,
    fish: 3703,
    fishMap: 3704,
    forecast: 3705,
    token: 3706,
    cocktail: 3707,
    note1: 3708,
    note2: 3709,
    note3: 3710,
    keg: 3711,
    kegLow: 3712,
    cracker: 3713,
    crackerLit: 3714,
    bucket5: 3722,
    bucket4: 3723,
    bucket2: 3725,
    bucket0: 3727,
    jug3: 3729,
    jug2: 3730,
    jug0: 3732,
    vase: 3734,
    vaseWater: 3735,
    lid: 3737,
    vaseLidWater: 3740,
    keyIce: 3741,
    herring: 3742,
    redCoin: 3743,
    plainCoin: 3744,
    vikKey: 3745,
    splat: 3746,
    // Miscellania
    flowers: 2472,
    goldRing: 1635,
    ironBar: 2351,
    silverSickleB: 2963,
    ironSickle: 3899,
    anthemBad: 3894,
    anthemGood: 3895,
    treaty: 3896,
    nib: 3897,
    pen: 3898,
    // Horror
    plank: 960,
    nails: 1539,
    horrorKey: 3848,
    swampTar: 1939,
    moltenGlass: 1775,
    // Ikov
    litCandle: 33,
    limpwurt: 225,
    pendantL: 86,
    pendantA: 87,
    bootsLight: 88,
    bootsLightWorn: 89,
    leverPiece: 83,
    iceArrow: 78,
    // Runes
    air: 556,
    water: 555,
    earth: 557,
    fire: 554,
    mind: 558,
    chaos: 562,
    blood: 565,
    death: 560,
    law: 563,
    // Misc
    summons: 3206,
};

const ALL_FOOD = [ID.shark, ID.swordfish, ID.lobster, ID.salmon, ID.tuna, ID.cake, ID.cake23, ID.trout, ID.cakeSlice, ID.chocCake, 365];

/**
 * Builds the Hobgoblin Limpwurt/Law farm withdrawal pack, including a coin float for
 * boat/overland fallback when Magic Guild Law/elemental rune stock is exhausted.
 */
export function buildHobgoblinFarmWithdrawPack(opts: {
    bankCount: (id: number) => number;
    hasItem: (id: number) => boolean;
    pickFoodPack: (want: number) => Array<{ id: number; amount: number }>;
}): {
    giantGear: number[];
    lawsWithdrawnForFarm: number;
    bankedLawsRemaining: number;
    items: Array<{ id: number; amount: number }>;
} {
    const { bankCount, hasItem, pickFoodPack } = opts;
    const bankedLawsBeforeFarm = bankCount(ID.law);
    const bestBody = bankCount(ID.runePlatebody) > 0 ? ID.runePlatebody : 1125;
    const bestLegs = bankCount(ID.runePlatelegs) > 0 ? ID.runePlatelegs : 1077;
    const bestHelm = bankCount(ID.berserkerHelm) > 0 ? ID.berserkerHelm : 1165;
    const bestGiantWep = bankCount(ID.dragonLong) > 0 ? ID.dragonLong : bankCount(ID.dragonMace) > 0 ? ID.dragonMace : ID.excalibur;
    const bestGiantAmu = [ID.amuletPower, ID.amuletStr, 1478].find(id => bankCount(id) > 0) ?? 1478;
    const giantGear = [bestHelm, bestBody, bestLegs, 1540, 3105, bestGiantAmu, bestGiantWep].filter(id => bankCount(id) > 0 || hasItem(id));
    const needAirStaffLimp = bankCount(ID.air) < 5 && bankedLawsBeforeFarm > 0 && bankCount(ID.staffOfAir) > 0;
    const needWaterStaffLimp = bankCount(ID.water) < 5 && bankCount(ID.staffOfWater) > 0;
    const lawsWithdrawnForFarm = bankedLawsBeforeFarm > 0 ? Math.min(5, bankedLawsBeforeFarm) : 0;
    const bankedLawsRemaining = Math.max(0, bankedLawsBeforeFarm - lawsWithdrawnForFarm);
    const items: Array<{ id: number; amount: number }> = [
        ...giantGear.map(id => ({ id, amount: 1 })),
        ...(bankCount(ID.coins) > 0 ? [{ id: ID.coins, amount: Math.min(TRAVEL_COIN_FLOAT, bankCount(ID.coins)) }] : []),
        ...(lawsWithdrawnForFarm > 0 ? [{ id: ID.law, amount: lawsWithdrawnForFarm }] : []),
        ...(bankCount(ID.air) > 0 ? [{ id: ID.air, amount: Math.min(15, bankCount(ID.air)) }] : []),
        ...(bankCount(ID.water) > 0 ? [{ id: ID.water, amount: Math.min(10, bankCount(ID.water)) }] : []),
        ...(needAirStaffLimp ? [{ id: ID.staffOfAir, amount: 1 }] : []),
        ...(needWaterStaffLimp ? [{ id: ID.staffOfWater, amount: 1 }] : []),
        ...pickFoodPack(1),
    ];
    return { giantGear, lawsWithdrawnForFarm, bankedLawsRemaining, items };
}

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

    const openMainQuest = () => ctx.openQuest({
        cap: 60_000,
        eatAt: 45,
        food: ALL_FOOD,
        reservedFood: {
            ...VIKING_RESERVED_FOOD,
            [ID.cake]: 1,
        },
        burst: true,
        keepAlive: true,
    });
    let q = await openMainQuest();
    const tracker = attachTracker(q);

    // Handle passive Regicide messenger dialog if S11 arrived with %regicide_quest = 0
    let messengerDismissed = false;
    const attachTickHooks = (qc: QuestCtx) => qc.s.onTick(() => {
        tracker.sample();
        if (!messengerDismissed && qc.has(ID.summons)) {
            messengerDismissed = true;
            console.log(`[S12] Regicide messenger arrived at t=${qc.T()}`);
        }
    });
    let offMsg = attachTickHooks(q);

    try {
        const x = () => q.pos()?.worldX ?? 0;
        const z = () => q.pos()?.worldZ ?? 0;
        const lv = () => q.lvl();
        const bankCount = (id: number): number =>
            (q.st()?.bank?.items ?? []).find((b: any) => b.id === id)?.count ?? 0;
        const worn = (id: number) => (q.st()?.equipment ?? []).some((e: any) => e?.id === id);
        const closeDlg = async () => {
            if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 15);
        };
        const msgSince = (re: RegExp, t0: number) =>
            (q.st()?.gameMessages ?? []).some((m: any) => m.tick >= t0 && re.test(m.text));
        const prayerOn = (idx: number) => !!(q.st() as any)?.prayers?.activePrayers?.[idx];
        const setPrayer = async (idx: number, on: boolean) => {
            if (prayerOn(idx) === on) return;
            const pts = q.st()?.prayers?.prayerPoints ?? 0;
            if (on && pts <= 0) return;
            await q.waitUntil(() => !q.dialogOpen(), 6);
            await q.step(
                `prayer ${idx} ${on ? 'on' : 'off'}`,
                () => q.s.direct({ type: 'togglePrayer', prayerIndex: idx, reason: 'SDK' }),
                () => prayerOn(idx) === on,
                5,
                3,
            );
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

        const teleWithStaff = async (
            label: string,
            comp: string,
            tx: number,
            tz: number,
            opts?: Parameters<typeof safeTeleWithStaff>[5],
        ) => safeTeleWithStaff(q, label, comp, tx, tz, opts);
        const pickBankFoodPack = (want: number): Array<{ id: number; amount: number }> => {
            const list: Array<{ id: number; amount: number }> = [];
            let rem = want;
            for (const fid of [ID.shark, ID.swordfish, ID.lobster, ID.salmon, ID.tuna, ID.cake, ID.cake23, ID.trout, ID.cakeSlice, ID.chocCake]) {
                const avail = bankCount(fid);
                if (avail > 0 && rem > 0) {
                    const take = Math.min(avail, rem);
                    list.push({ id: fid, amount: take });
                    rem -= take;
                }
            }
            return list;
        };
        const totalGoodFood = (): number =>
            [ID.shark, ID.swordfish, ID.lobster, ID.salmon, ID.tuna, ID.cake].reduce((s, id) => s + bankCount(id), 0);

        // Read exact Fremennik Trials journal progress before choosing entry/resume actions
        type FremStage = 'not_started' | 'started' | 'manni' | 'olaf' | 'peer' | 'koschei' | 'brundt' | 'complete';
        const parseVikingJournal = (body: string): FremStage | undefined => {
            const text = journalText(body);
            if (!text) return undefined;
            if (/QUEST COMPLETE!/i.test(text)) return 'complete';
            if (/I have seven votes/i.test(text)) return 'brundt';
            if (/I now have the Seer's vote at the council/i.test(text)) return 'koschei';
            if (/I now have the Bard's vote at the council/i.test(text)) return 'peer';
            if (/I now have the Reveller's vote at the council/i.test(text)) return 'olaf';
            if (/I now have the Hunter's vote at the council/i.test(text)) return 'manni';
            if (/I can start this quest/i.test(text)) return 'not_started';
            if (/Fremennik/i.test(text)) return 'started';
            return undefined;
        };
        const fremStage: FremStage = await readQuestJournalStage(q as any, 'viking', /fremennik trials/i, parseVikingJournal);
        console.log(`[sweep12] fremStage=${fremStage}`);

        // Escape underground if chained from Sweep 11 inside Troll Stronghold, or navigate from Varrock East Bank
        if (fremStage === 'not_started') {
            if (z() > 9000) {
                await teleWithStaff('ardy tele from s11', 'magic:ardougne_teleport', 2661, 3301);
            }
            if (q.cheb(2655, 3283) > 80) {
                if (q.cheb(3253, 3420) <= 40) {
                    await q.walk('to varrock east bank s12 start', [{ x: 3253, z: 3420, tol: 2 }]);
                    await openBankChecked(q);
                    await unequipAll();
                    await depositAllExceptIds(q, new Set([ID.coins]));
                    await withdrawIds(q, [
                        { id: ID.law, amount: Math.min(20, bankCount(ID.law)) },
                        { id: ID.air, amount: Math.min(100, bankCount(ID.air)) },
                        { id: ID.water, amount: Math.min(25, bankCount(ID.water)) },
                        { id: ID.fire, amount: Math.min(30, bankCount(ID.fire)) },
                        ...(bankCount(ID.staffOfAir) > 0 ? [{ id: ID.staffOfAir, amount: 1 }] : []),
                        ...pickBankFoodPack(8),
                    ]);
                    await closeBankChecked(q);
                }
                if (q.canCast('magic:ardougne_teleport') || (q.cnt(ID.law) >= 2 && (q.cnt(ID.water) >= 2 || q.has(ID.staffOfWater)))) {
                    await teleWithStaff('ardy tele s12 start', 'magic:ardougne_teleport', 2661, 3301);
                }
            }
        }

        // =====================================================================
        // 0. Pre-Step: Ardy Bank + GP Top-up + East Ardougne Castle Chest x1
        // =====================================================================
        const checkStartAtArdy = async () => {
            if (fremStage !== 'not_started') {
                return false;
            }
            if (q.cheb(2655, 3283) > 80) {
                await openNearestBank(q, 's12 bank check');
                const bankMidFrem = bankCount(ID.kegLow) > 0 && bankCount(ID.lyreEnchanted) > 0;
                const readyLocal = bankCount(ID.coins) + q.cnt(ID.coins) >= 25_000 && (bankCount(ID.rawShark) > 0 || q.has(ID.rawShark));
                await depositAllExceptIds(q, new Set([ID.coins]));
                if (bankMidFrem || readyLocal) {
                    await closeBankChecked(q);
                    return false;
                }
                await closeBankChecked(q);
            }
            return true;
        };
        if (await checkStartAtArdy()) {
        await openNearestBank(q, 's12 start bank');
        await unequipAll();
        await depositAllExceptIds(q, new Set([ID.coins]));

        if (bankCount(ID.coins) + q.cnt(ID.coins) < 25_000) {
            const needCoinsInv = bankCount(ID.coins);
            if (needCoinsInv > 0) await withdrawIds(q, [{ id: ID.coins, amount: needCoinsInv }]);
            await withdrawIds(q, pickBankFoodPack(10));
            await closeBankChecked(q);
            await smartTravel(q, 'to ardy knights gp s12', { x: 2653, z: 3300, tol: 2 });
            await fastThieveKnight(q, {
                targetGp: 28_000,
                knightArea: { x: 2653, z: 3305 },
                foodIds: ALL_FOOD,
                eatAt: 35,
                maxTicks: 1800,
            });
            await openNearestBank(q, 'post gp s12', { depositAll: true, keepIds: new Set([ID.coins, ID.law, ID.air, ID.water]) });
        } else {
            await depositAllExceptIds(q, new Set([ID.coins, ID.law, ID.air, ID.water]));
        }
        // Consolidated post-Troll Stronghold Runecraft-first bulk warchest pass (350+ Law, 200+ Nature, 80+ Cosmic, 200+ Fire/Water/Earth)
        await depositAllExceptIds(q, new Set([]));
        await ensureTransportWarchest(q, {
            minCoins: 40_000,
            targetCoins: 85_000,
            minLaw: 350,
            targetLaw: 360,
            minNature: 200,
            targetNature: 210,
            minCosmic: 80,
            targetCosmic: 90,
            minFire: 200,
            targetFire: 210,
            minWater: 200,
            targetWater: 210,
            minEarth: 200,
            targetEarth: 210,
            ensureStaves: true,
            reopenBank: true,
        });
        await withdrawIds(q, [
            ...(q.cnt(ID.law) < 5 && bankCount(ID.law) > 0 ? [{ id: ID.law, amount: Math.min(5, bankCount(ID.law)) }] : []),
            ...(q.cnt(ID.air) < 25 && bankCount(ID.air) > 0 ? [{ id: ID.air, amount: Math.min(25, bankCount(ID.air)) }] : []),
            ...(q.cnt(ID.water) < 5 && bankCount(ID.water) > 0 ? [{ id: ID.water, amount: Math.min(5, bankCount(ID.water)) }] : []),
            ...(bankCount(ID.staffOfAir) > 0 && !q.has(ID.staffOfAir) ? [{ id: ID.staffOfAir, amount: 1 }] : []),
            ...pickBankFoodPack(3),
        ]);
        await closeBankChecked(q);

        const thievBeforeChest = q.xp('Thieving');
        await smartTravel(q, 'to ardy castle hall', { x: 2574, z: 3295, tol: 1 });
        await q.openDoor('castle stair door', 2573, 3295);
        await q.walk('to castle stairs', [{ x: 2572, z: 3295, tol: 1 }]);
        await q.climb(
            'castle stairs up',
            () => q.findLoc(l => l.x === 2571 && l.z === 3295 && /stair/i.test(l.name ?? '')),
            /climb-up/i,
            () => lv() === 1,
        );
        await q.walk('to castle picklock door', [{ x: 2572, z: 3289, tol: 1 }]);
        for (let i = 0; i < 40 && z() > 3287; i++) {
            await q.guard('picklock castle door');
            await closeDlg();
            const ld = q.findLoc(l => l.id === 2555 && l.x === 2572 && l.z === 3288);
            if (ld) {
                await q.opLoc(ld, 2);
                await q.waitUntil(() => z() <= 3287, 5);
            } else {
                await waitTicks(q.s, 1);
            }
        }
        if (z() > 3287) throw new Error('Failed picking Ardougne Castle door loc_2555');
        await q.walk('to castle south wing door 1', [{ x: 2573, z: 3285, tol: 1 }]);
        await q.openDoor('castle wing door 1', 2574, 3285);
        await q.walk('to castle south wing door 2', [{ x: 2578, z: 3285, tol: 1 }]);
        await q.openDoor('castle wing door 2', 2579, 3285);
        await q.walk('to ardy chest', [{ x: 2583, z: 3286, tol: 1 }, { x: 2587, z: 3291, tol: 1 }]);
        await q.step(
            'search ardy chest',
            () => {
                const c = q.findLoc(l => l.id === 2570 && l.x === 2588 && l.z === 3291) ?? { id: 2570, x: 2588, z: 3291 };
                return q.opLoc(c, q.opIndex(c, /search/i));
            },
            () => q.xp('Thieving') > thievBeforeChest && x() >= 2680,
            15,
            4,
        );
        if (!q.has(ID.rawShark)) {
            recordDiscrepancy(SWEEP, 'Ardougne Castle Chest Raw Shark', '1x Raw shark', `rawShark=${q.cnt(ID.rawShark)}`, 'bug', q.T());
        }
        await teleWithStaff('camelot tele post chest', 'magic:camelot_teleport', 2757, 3477);
        }

        // =====================================================================
        // 1. Leg 1A: Seers Bank -> The Fremennik Trials (+3 QP)
        // =====================================================================
        recordDiscrepancy(
            SWEEP,
            'Sweep 12 Leg 1 Split at Seers Bank (Guide L368/L371-372)',
            'Guide L368 packs Fremennik + Miscellania + Horror together and L372 walks straight from Brundt to Miscellania boat',
            'Peer the Seer banks ALL worn and carried items (viking_peer.rs2:160-215) and Thorvald bans runes/weapons/armour/logs/bows (viking_thorvald.rs2:436-478). Must run Fremennik Trials (Leg 1A) first, then re-gear at Seers Bank (2724,3493) for Miscellania + Horror (Leg 1B)',
            'bug',
            q.T(),
        );

        type FremResumeAt = 'not_started' | 'started' | 'manni' | 'olaf' | 'peer' | 'koschei' | 'brundt';
        let resumeFremAt: FremResumeAt | undefined = fremStage === 'complete' ? undefined : fremStage;

        if (fremStage !== 'complete') {
        if (lv() === 1 && q.near(2667, 3694, 6)) {
            await closeDlg();
            await q.step('balcony down resume', () => {
                const l = q.findLoc(k => k.x === 2667 && k.z === 3694 && k.id === 4189) ?? { id: 4189, x: 2667, z: 3694 };
                return q.opLoc(l, q.opIndex(l, /climb-down/i));
            }, () => lv() === 0, 10, 4);
        }
        if (fremStage === 'koschei' || fremStage === 'brundt') {
            if (q.inv().length > 0 || (q.st()?.equipment ?? []).some((e: any) => e?.id > 0)) {
                await q.walk('to seers bank empty koschei', [{ x: 2724, z: 3493, tol: 2 }]);
                await openBankChecked(q);
                await unequipAll();
                await depositAllExceptIds(q, new Set([]));
                await closeBankChecked(q);
            }
            await q.walk('to rellekka longhall', [{ x: 2659, z: 3666, tol: 2 }]);
        } else if (fremStage === 'manni' || fremStage === 'olaf' || fremStage === 'peer') {
            await q.walk('to seers bank mid frem', [{ x: 2724, z: 3493, tol: 2 }]);
            await openBankChecked(q);
            await unequipAll();
            await depositAllExceptIds(q, new Set([]));
            await withdrawIds(q, [
                ...(fremStage === 'manni' && bankCount(ID.kegLow) > 0 ? [{ id: ID.kegLow, amount: 1 }] : []),
                ...((fremStage === 'manni' || fremStage === 'olaf') && bankCount(ID.lyreEnchanted) > 0 ? [{ id: ID.lyreEnchanted, amount: 1 }] : []),
                ...pickBankFoodPack(6),
            ]);
            await closeBankChecked(q);
            await q.walk('to rellekka longhall', [{ x: 2659, z: 3666, tol: 2 }]);
        } else {
            await q.walk('to seers bank 1a', [{ x: 2724, z: 3493, tol: 2 }]);
            await openBankChecked(q);
            await unequipAll();
            await depositAllExceptIds(q, new Set([]));
        }

        if (fremStage === 'not_started' || fremStage === 'started') {

        // Conditional chain-seam gathering (preserves presets/s12.json speed when already stocked)
        const needLaw = Math.max(0, 45 - bankCount(ID.law));
        const needAir = Math.max(0, 300 - bankCount(ID.air));
        const needWater = Math.max(0, 150 - bankCount(ID.water));
        const needEarth = Math.max(0, 120 - bankCount(ID.earth));
        const needFire = Math.max(0, 120 - bankCount(ID.fire));
        const needBeer = bankCount(ID.beer) === 0;
        const needLogs = bankCount(ID.logs) === 0;
        const needPlanks = Math.max(0, 2 - bankCount(ID.plank));
        const needLitCandle = bankCount(ID.litCandle) === 0;
        const needGoodFood = totalGoodFood() < 25;
        const needRawShark = bankCount(ID.rawShark) === 0;
        const needShortbow = bankCount(ID.shortbow) === 0;
        const needHorrorBow = bankCount(ID.oakShortbow) === 0 && bankCount(ID.shortbow) < 2;
        const needBronzeArrows = Math.max(0, 10 - bankCount(ID.bronzeArrow));
        const needTar = bankCount(ID.swampTar) === 0;
        const needMolten = Math.max(0, 2 - bankCount(ID.moltenGlass));
        const needFeathers = Math.max(0, 220 - bankCount(ID.feather));
        const needIronBar = bankCount(ID.ironBar) === 0;
        const needNails = Math.max(0, 8 - bankCount(ID.nails));

        if (
            needWater > 0 || needEarth > 0 || (bankCount(ID.staffOfAir) === 0 && needAir > 0) || needFire > 0 || needLaw > 0 ||
            needBeer || needLogs || needPlanks > 0 ||
            needLitCandle || needGoodFood || needRawShark || needShortbow || needHorrorBow || needBronzeArrows > 0 ||
            needTar || needMolten > 0 || needFeathers > 0 || needIronBar || needNails > 0
        ) {
            recordDiscrepancy(
                SWEEP,
                'Sweep 12 Entry Chain Seam Acquisition (chain-sweep11.sav vs presets/s12.json)',
                'Guide L368 assumes Beer, Shortbow, Iron bar, Logs, 2x Plank, 8x Nails, Molten glass, Swamp tar, Bronze arrows, Lit candle, 180+ Feathers, runes & food are banked from Sweeps 1-11',
                `Acquiring missing chain-seam supplies: law+${needLaw} water+${needWater} earth+${needEarth} beer=${needBeer} logs=${needLogs} planks+${needPlanks} candle=${needLitCandle} sharks=${needGoodFood} shortbow=${needShortbow} bArrow+${needBronzeArrows} tar=${needTar} glass+${needMolten} feathers+${needFeathers} ironBar=${needIronBar} nails+${needNails}`,
                'detail',
                q.T(),
            );

            // A. Runecraft-first bulk pass if entry runes are still below target
            if (needLaw > 0 || needWater > 0 || needEarth > 0 || (bankCount(ID.staffOfAir) === 0 && needAir > 0) || needFire > 0) {
                await ensureTransportWarchest(q, {
                    minLaw: 350,
                    targetLaw: 360,
                    minNature: 200,
                    targetNature: 210,
                    minCosmic: 80,
                    targetCosmic: 90,
                    minFire: 200,
                    targetFire: 210,
                    minWater: 200,
                    targetWater: 210,
                    minEarth: 200,
                    targetEarth: 210,
                    ensureStaves: true,
                    reopenBank: true,
                });
                await q.walk('to seers bank post warchest s12', [{ x: 2724, z: 3493, tol: 2 }]);
                await openBankChecked(q);
                await depositAllExceptIds(q, new Set([]));
            }

            // B. Seers & Barbarian Outpost: Beer, Logs, 2x Plank
            if (needBeer || needLogs || needPlanks > 0) {
                await withdrawIds(q, [
                    { id: ID.coins, amount: Math.min(200, bankCount(ID.coins)) },
                    ...(needLogs ? [{ id: ID.steelAxe, amount: 1 }] : []),
                ]);
                await closeBankChecked(q);
                if (needBeer) {
                    await q.walk('to forester bartender beer', [{ x: 2692, z: 3493, tol: 2 }]);
                    await q.talk('buy beer s12', /^bartender$/i, [/beer please/i], () => q.has(ID.beer), { x: 2690, z: 3493 }, 60);
                    await closeDlg();
                }
                if (needLogs) {
                    await q.walk('to seers logs prep', [{ x: 2718, z: 3482, tol: 2 }]);
                    for (let i = 0; i < 30 && !q.has(ID.logs); i++) {
                        await q.guard('chop logs prep');
                        const tr = q.findLoc(l => /^tree$/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /chop/i.test(o.text)));
                        if (tr) {
                            await q.s.direct({ type: 'interactLoc', x: tr.x, z: tr.z, locId: tr.id, optionIndex: q.opIndex(tr, /chop/i) || 1, reason: 'SDK fast logs s12' });
                            await q.waitUntil(() => q.has(ID.logs), 10);
                        } else await waitTicks(q.s, 1);
                    }
                    if (!q.has(ID.logs)) throw new Error('Failed to chop Logs for Miscellania');
                }
                if (needPlanks > 0) {
                    const plankGuard = createOwnKillLootGuard();
                    await q.walk('to barb outpost planks', [{ x: 2554, z: 3575, tol: 2 }]);
                    for (let i = 0; i < 60 && q.cnt(ID.plank) < needPlanks; i++) {
                        await q.guard('pick planks s12');
                        const picked = await pickupSafeGroundItem(q, plankGuard, [ID.plank], {
                            maxDistance: 12,
                            timeoutTicks: 8,
                        });
                        if (!picked) await waitTicks(q.s, 4);
                    }
                    if (q.cnt(ID.plank) < needPlanks) throw new Error(`Failed picking ${needPlanks} planks`);
                }
                await q.walk('to seers bank post beer planks', [{ x: 2724, z: 3493, tol: 2 }]);
                await openBankChecked(q);
                await depositAllExceptIds(q, new Set([]));
            }

            // C. Catherby: Candle + Soda ash (Seaweed) + Harpoon + Sharks (keep 1 rawShark if missing)
            if (needLitCandle || needMolten > 0 || needGoodFood || needRawShark) {
                await q.walk('to catherby bank prep', [{ x: 2809, z: 3441, tol: 2 }]);
                await openBankChecked(q);
                const seaweedTake = needMolten > 0 ? Math.min(needMolten, bankCount(ID.seaweed)) : 0;
                const bankHasHarpoon = bankCount(ID.harpoon) > 0;
                await withdrawIds(q, [
                    { id: ID.coins, amount: Math.min(2000, bankCount(ID.coins)) },
                    ...(needLitCandle ? [{ id: ID.tinderbox, amount: 1 }] : []),
                    ...(seaweedTake > 0 ? [{ id: ID.seaweed, amount: seaweedTake }] : []),
                    ...((needGoodFood || needRawShark) && bankHasHarpoon ? [{ id: ID.harpoon, amount: 1 }] : []),
                    ...((needGoodFood || needRawShark) && bankCount(ID.knife) > 0 && bankCount(ID.logs) > 0
                        ? [{ id: ID.knife, amount: 1 }, { id: ID.logs, amount: 1 }]
                        : []),
                ]);
                await closeBankChecked(q);

                if ((needGoodFood || needRawShark) && !q.has(ID.harpoon)) {
                    await q.walk('to harry harpoon', [{ x: 2834, z: 3443, tol: 2 }]);
                    await buyShopResilient(q, /^harry$/i, [
                        { nameOrRe: /^harpoon$/i, id: ID.harpoon, wantTotal: 1, stackable: false },
                    ]);
                    if (!q.has(ID.harpoon)) {
                        await q.walk('to gerrant harpoon fallback', [{ x: 3014, z: 3224, tol: 2 }]);
                        await buyShopResilient(q, /^gerrant$/i, [
                            { nameOrRe: /^harpoon$/i, id: ID.harpoon, wantTotal: 1, stackable: false },
                        ]);
                    }
                    if (!q.has(ID.harpoon)) throw new Error('Failed buying Harpoon from Harry or Gerrant');
                }

                if (needLitCandle) {
                    await q.walk('to candle maker', [{ x: 2799, z: 3439, tol: 2 }]);
                    await buyShopResilient(q, /^candle maker$/i, [
                        { nameOrRe: /candle/i, id: ID.unlitCandle, wantTotal: 1, stackable: false },
                    ]);
                    if (!q.has(ID.unlitCandle)) throw new Error('Failed buying Candle from Candle Maker');
                    await q.step('light candle', () => q.useOnItem(ID.tinderbox, ID.unlitCandle), () => q.has(ID.litCandle), 6, 3);
                    await closeDlg();
                }
                if (seaweedTake > 0) {
                    await q.walk('to catherby range seaweed', [{ x: 2817, z: 3443, tol: 1 }]);
                    for (let tries = 0; tries < 20 && q.has(ID.seaweed); tries++) {
                        await q.guard('cook seaweed');
                        await closeDlg();
                        const range = q.findLoc(l => /range/i.test(l.name) && Math.abs(l.x - 2817) <= 2 && Math.abs(l.z - 3444) <= 2);
                        if (!range) { await waitTicks(q.s, 1); continue; }
                        const b = q.cnt(ID.seaweed);
                        await q.useOnLoc(ID.seaweed, range);
                        await q.waitUntil(() => q.cnt(ID.seaweed) < b || q.dialogOpen(), 8);
                        await closeDlg();
                    }
                }
                if (needGoodFood || needRawShark) {
                    const catchTarget = needGoodFood ? 25 : 1;
                    await fastThreeTickFish(q, {
                        rawId: ID.rawShark,
                        targetCount: catchTarget,
                        spotOpRe: /^harpoon$/i,
                        family: 'delayed',
                        spotWalkPoints: [{ x: 2845, z: 3432 }, { x: 2855, z: 3426 }, { x: 2838, z: 3432 }],
                        maxTicks: 1200,
                        fallbackCatchSharks: true,
                    });
                    const leaveRaw = needRawShark ? 1 : 0;
                    if (q.cnt(ID.rawShark) > leaveRaw) {
                        await q.walk('to catherby range sharks', [{ x: 2817, z: 3443, tol: 1 }]);
                        await fastCookRange(q, ID.rawShark, { x: 2817, z: 3444 }, { leaveRaw, label: 'cook sharks s12' });
                    }
                }
                await q.walk('to catherby bank post prep', [{ x: 2809, z: 3441, tol: 2 }]);
                await openBankChecked(q);
                await depositAllExceptIds(q, new Set([]));
            }

            // D. Varrock + Lumbridge Swamp: Shortbow, Bronze arrows, Swamp tar
            if (needShortbow || needHorrorBow || needBronzeArrows > 0 || needTar) {
                await withdrawIds(q, [
                    { id: ID.coins, amount: bankCount(ID.coins) },
                    { id: ID.law, amount: Math.min(10, bankCount(ID.law)) },
                    { id: ID.air, amount: Math.min(40, bankCount(ID.air)) },
                    { id: ID.fire, amount: Math.min(15, bankCount(ID.fire)) },
                    { id: ID.water, amount: Math.min(10, bankCount(ID.water)) },
                    ...(bankCount(ID.staffOfAir) > 0 ? [{ id: ID.staffOfAir, amount: 1 }] : []),
                ]);
                const bankedShortbowD = bankCount(ID.shortbow);
                await closeBankChecked(q);
                await teleWithStaff('varrock tele prep s12', 'magic:varrock_teleport', 3212, 3424);
                if (needShortbow || needHorrorBow || needBronzeArrows > 0) {
                    await q.walk('to lowe s12', [{ x: 3232, z: 3424, tol: 2 }]);
                    if (needShortbow) {
                        await buyShopResilient(q, /^lowe$/i, [{ nameOrRe: /^shortbow$/i, id: ID.shortbow, wantTotal: 1, stackable: false }]);
                    }
                    if (needHorrorBow) {
                        await buyShopResilient(q, /^lowe$/i, [{ nameOrRe: /^oak shortbow$/i, id: ID.oakShortbow, wantTotal: 1, stackable: false }]);
                        if (!q.has(ID.oakShortbow) && q.cnt(ID.shortbow) + bankedShortbowD < 2) {
                            await buyShopResilient(q, /^lowe$/i, [{ nameOrRe: /^shortbow$/i, id: ID.shortbow, wantTotal: 2, stackable: false }]);
                        }
                    }
                    if (needBronzeArrows > 0) {
                        await buyShopResilient(q, /^lowe$/i, [
                            { id: ID.bronzeArrow, wantTotal: q.cnt(ID.bronzeArrow) + needBronzeArrows, stackable: true },
                            { id: 884, wantTotal: q.cnt(884) + needBronzeArrows, stackable: true },
                        ]);
                    }
                }
                if (needTar) {
                    await q.walk('to lumbridge swamp tar', [
                        { x: 3220, z: 3320, tol: 4 },
                        { x: 3180, z: 3190, tol: 4 },
                    ]);
                    const tarGuard = createOwnKillLootGuard();
                    for (let i = 0; i < 30 && !q.has(ID.swampTar); i++) {
                        await q.guard('pick swamp tar');
                        if (!(await pickupSafeGroundItem(q, tarGuard, ID.swampTar, { stackableIds: new Set([ID.swampTar]), timeoutTicks: 8 }))) {
                            await q.walk('swamp tar spawn 2', [{ x: 3182, z: 3165, tol: 3 }]);
                        }
                    }
                    if (!q.has(ID.swampTar)) throw new Error('Failed picking Swamp tar');
                }
                await teleWithStaff('varrock tele post swamp', 'magic:varrock_teleport', 3212, 3424).catch(() => {});
                await q.walk('to varrock west bank post d', [{ x: 3185, z: 3436, tol: 2 }]);
                await openBankChecked(q);
                await depositAllExceptIds(q, new Set([]));
            }

            // E. Falador Furnace (Molten glass) + Port Sarim Gerrant (Feathers) + Dwarven Mine (Steel/Iron bar) -> Varrock Anvil (Nails)
            const needMoltenPost = Math.max(0, 2 - bankCount(ID.moltenGlass));
            if (needMoltenPost > 0 || needFeathers > 0 || needIronBar || needNails > 0) {
                const needNatures = (needIronBar ? 1 : 0) + Math.ceil(needNails / 2);
                const pickId = bestOwnedPickaxeId(q) ?? ID.bronzePickaxe;
                const takeGlass = needMoltenPost > 0 ? Math.min(needMoltenPost, bankCount(ID.sodaAsh), bankCount(ID.bucketSand)) : 0;
                await withdrawIds(q, [
                    { id: ID.coins, amount: bankCount(ID.coins) },
                    ...(takeGlass > 0 ? [{ id: ID.sodaAsh, amount: takeGlass }, { id: ID.bucketSand, amount: takeGlass }] : []),
                    ...(needIronBar || needNails > 0
                        ? [
                            { id: pickId, amount: 1 },
                            { id: ID.hammer, amount: 1 },
                            ...(bankCount(ID.staffOfFire) > 0 ? [{ id: ID.staffOfFire, amount: 1 }] : [{ id: ID.fire, amount: Math.min((needNatures + 2) * 4, bankCount(ID.fire)) }]),
                            ...(bankCount(ID.nature) > 0 ? [{ id: ID.nature, amount: Math.min(needNatures + 2, bankCount(ID.nature)) }] : []),
                        ]
                        : []),
                    { id: ID.law, amount: Math.min(12, bankCount(ID.law)) },
                    { id: ID.air, amount: Math.min(40, bankCount(ID.air)) },
                    { id: ID.water, amount: Math.min(12, bankCount(ID.water)) },
                    { id: ID.fire, amount: Math.min(20, bankCount(ID.fire)) },
                    ...(bankCount(ID.staffOfAir) > 0 && !q.has(ID.staffOfAir) ? [{ id: ID.staffOfAir, amount: 1 }] : []),
                ]);
                await closeBankChecked(q);
                await teleWithStaff('fally tele prep e', 'magic:falador_teleport', 2965, 3378);
                if (q.has(ID.staffOfFire)) await equipById(q, ID.staffOfFire);

                if (takeGlass > 0) {
                    await q.walk('to fally furnace glass', [{ x: 2974, z: 3369, tol: 2 }]);
                    for (let i = 0; i < 12 && q.has(ID.sodaAsh) && q.has(ID.bucketSand); i++) {
                        const mg0 = q.cnt(ID.moltenGlass);
                        const fur = q.findLoc(l => /furnace/i.test(l.name ?? '')) ?? { id: 2781, x: 2975, z: 3368 };
                        await q.useOnLoc(ID.sodaAsh, fur);
                        await q.waitUntil(() => q.cnt(ID.moltenGlass) > mg0, 8);
                    }
                    if (q.cnt(ID.moltenGlass) < takeGlass) throw new Error(`Smelted moltenGlass=${q.cnt(ID.moltenGlass)}/${takeGlass}`);
                }
                if (needFeathers > 0) {
                    await q.walk('to gerrant feathers', [{ x: 3014, z: 3224, tol: 2 }]);
                    await buyShopResilient(q, /^gerrant$/i, [
                        { nameOrRe: /^feather$/i, id: ID.feather, wantTotal: q.cnt(ID.feather) + needFeathers, stackable: true },
                    ]);
                }
                if (needIronBar || needNails > 0) {
                    const superheat = componentId('magic:superheat_item');
                    await q.walk('to dwarven ladder s12', [{ x: 3019, z: 3451, tol: 1 }]);
                    await q.climb('dwarven down s12', () => q.findLoc(l => /stair|ladder|trapdoor/i.test(l.name ?? '') && l.distance <= 6 && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))), /climb-down/i, () => z() > 9000);
                    if (bestOwnedPickaxeId(q, { includeBank: false }) !== 1275 && q.cnt(ID.coins) >= 32_000) {
                        await ensureBestPickaxe(q, { alreadyInDwarvenMine: true, dropObsolete: true }).catch(() => {});
                    }
                    const mineTo = async (rockIds: number[], item: number, want: number, at: { x: number; z: number }) => {
                        await q.walk(`to rock ${item}`, [{ ...at, tol: 3 }]);
                        const goal = q.cnt(item) + want;
                        await fastMineRock(q, {
                            label: `mine ${item}`,
                            rockFilter: l => rockIds.includes(l.id) && l.reachable !== false,
                            oreId: item,
                            done: () => q.cnt(item) >= goal || q.inv().length >= 28,
                            maxTicks: 400,
                            waitTicksPerSwing: 14,
                        });
                    };
                    const steelNeed = Math.ceil(needNails / 2);
                    const canSuperheat = q.cnt(ID.nature) >= steelNeed + (needIronBar ? 1 : 0);
                    await mineTo([2092, 2093], ID.ironOre, (needIronBar ? 1 : 0) + steelNeed, { x: 3027, z: 9810 });
                    for (let i = 0; i < steelNeed; i++) {
                        await mineTo([2096, 2097, 4985, 4986], ID.coal, 2, { x: 3038, z: 9801 });
                        if (canSuperheat && q.cnt(ID.nature) >= 1) {
                            const sb0 = q.cnt(ID.steelBar);
                            await q.step(`superheat steel ${i}`, () => q.s.direct({ type: 'spellOnItem', slot: q.slot(ID.ironOre)!, spellComponent: superheat, reason: 'SDK' }), () => q.cnt(ID.steelBar) > sb0, 8, 3);
                        }
                    }
                    if (needIronBar && canSuperheat && q.cnt(ID.nature) >= 1) {
                        const ib0 = q.cnt(ID.ironBar);
                        await q.step('superheat iron s12', () => q.s.direct({ type: 'spellOnItem', slot: q.slot(ID.ironOre)!, spellComponent: superheat, reason: 'SDK' }), () => q.cnt(ID.ironBar) > ib0, 8, 3);
                    }
                    await q.walk('to dwarven up s12', [{ x: 3019, z: 9850, tol: 2 }]);
                    await q.climb('dwarven up s12', () => q.findLoc(l => /stair|ladder|trapdoor/i.test(l.name ?? '') && l.distance <= 6 && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => z() < 9000);
                    if (q.has(ID.ironOre)) {
                        await q.walk('to fally furnace ores s12', [{ x: 2974, z: 3369, tol: 2 }]);
                        for (let i = 0; i < 16 && q.has(ID.ironOre); i++) {
                            const o0 = q.cnt(ID.ironOre);
                            const fur = q.findLoc(l => /furnace/i.test(l.name ?? '')) ?? { id: 2781, x: 2975, z: 3368 };
                            await q.useOnLoc(ID.ironOre, fur);
                            await q.waitUntil(() => q.cnt(ID.ironOre) < o0 || q.dialogOpen(), 8);
                            if (q.dialogOpen()) await q.converse([/steel|iron/i], () => q.cnt(ID.ironOre) < o0 || !q.dialogOpen(), 12).catch(() => closeDlg());
                        }
                    }
                }
                if (needNails > 0 && q.has(ID.steelBar)) {
                    await teleWithStaff('varrock tele anvil', 'magic:varrock_teleport', 3213, 3424);
                    await q.walk('to varrock west anvil', [{ x: 3188, z: 3425, tol: 1 }]);
                    const anvil = () => q.findLoc(l => /anvil/i.test(l.name ?? ''));
                    const smithOpen = () => !!((q.st() as any)?.interface?.isOpen);
                    for (let i = 0; i < 16 && q.cnt(ID.nails) < needNails && q.has(ID.steelBar); i++) {
                        if (q.dialogOpen()) { await q.s.direct({ type: 'closeModal', reason: 'SDK' }); await waitTicks(q.s, 1); continue; }
                        if (!smithOpen()) {
                            await q.useOnLoc(ID.steelBar, anvil());
                            await q.waitUntil(smithOpen, 8);
                            continue;
                        }
                        const n0 = q.cnt(ID.nails);
                        await q.s.direct({ type: 'clickComponentWithOption', componentId: 1123, optionIndex: 1, slot: 3, reason: 'SDK' });
                        await q.waitUntil(() => q.cnt(ID.nails) > n0 || q.dialogOpen(), 10);
                    }
                    await q.s.direct({ type: 'closeModal', reason: 'SDK' });
                }
                await teleWithStaff('camelot tele post prep', 'magic:camelot_teleport', 2757, 3477);
                await q.walk('to seers bank post prep', [{ x: 2724, z: 3493, tol: 2 }]);
                await openBankChecked(q);
                await unequipAll();
                await depositAllExceptIds(q, new Set([]));
            }

            if (!q.near(2724, 3493, 25)) {
                await teleWithStaff('camelot tele back to seers', 'magic:camelot_teleport', 2757, 3477).catch(() => {});
                await q.walk('to seers bank final prep', [{ x: 2724, z: 3493, tol: 2 }]);
                await openBankChecked(q);
                await unequipAll();
                await depositAllExceptIds(q, new Set([]));
            }
        }

        const totalCoins1a = bankCount(ID.coins);
        if (totalCoins1a < 6000) {
            throw new Error(`Sweep 12 insufficient gp in bank (${totalCoins1a}) for Fremennik (need 6000)`);
        }
        await withdrawIds(q, [
            { id: ID.coins, amount: 6500 },
            { id: ID.rawShark, amount: 1 },
            { id: ID.beer, amount: 1 },
            { id: ID.cabbage, amount: 1 },
            { id: ID.potato, amount: 1 },
            { id: ID.onion, amount: 1 },
            { id: ID.steelAxe, amount: 1 },
            { id: ID.knife, amount: 1 },
            { id: ID.tinderbox, amount: 1 },
            ...pickBankFoodPack(6),
        ]);
        await closeBankChecked(q);

            // Run The Fremennik Trials
            await q.walk('to rellekka longhall', [{ x: 2659, z: 3666, tol: 2 }]);
        }
        const koscheiRecordDiscrepancy = () => {
            recordDiscrepancy(
                SWEEP,
                'Koschei Form 4 Safe Fake Death vs Session HP Floor',
                'quest-lib planLowHp(true) disables retreat for Koschei Form 4 fake death at 0 HP (viking_thorvald.rs2:391-420)',
                'packages/core/src/hp-floor.ts has no planLowHp pause and triggers stop=hp-floor at 8 HP before @viking_honour_death; pauses hpFloor on Form 4 (1293) only',
                'bug',
                q.T(),
            );
        };
        if (fremStage !== 'brundt') {
            if (fremStage !== 'koschei') {
                await runFremennik(q, setPrayer, koscheiRecordDiscrepancy, active => ctx.setHpFloor?.(active, q.s), resumeFremAt, true);
            }
            // Isolate Koschei Forms 1-4 in a scoped FLEE_GUARD=0 session so @viking_honour_death reaches 0 HP without open.ts flee_guard firing at 28 HP
            offMsg();
            await q.dispose?.().catch(() => {});
            await safeSettleSessions([q.s], true, 'handoff koschei scoped');
            const prevFleeEnv = process.env.FLEE_GUARD;
            try {
                process.env.FLEE_GUARD = '0';
                const qKoschei = await openMainQuest();
                const koscheiSetPrayer = async (idx: number, on: boolean) => {
                    const isOn = () => !!(qKoschei.st() as any)?.prayers?.activePrayers?.[idx];
                    if (isOn() === on) return;
                    const pts = qKoschei.st()?.prayers?.prayerPoints ?? 0;
                    if (on && pts <= 0) return;
                    await qKoschei.waitUntil(() => !qKoschei.dialogOpen(), 6);
                    await qKoschei.step(
                        `koschei prayer ${idx} ${on ? 'on' : 'off'}`,
                        () => qKoschei.s.direct({ type: 'togglePrayer', prayerIndex: idx, reason: 'SDK' }),
                        () => isOn() === on,
                        5,
                        3,
                    );
                };
                try {
                    await runKoscheiOnly(
                        qKoschei,
                        koscheiSetPrayer,
                        koscheiRecordDiscrepancy,
                        active => ctx.setHpFloor?.(active, qKoschei.s),
                    );
                } finally {
                    ctx.setHpFloor?.(true, qKoschei.s);
                    await qKoschei.dispose?.().catch(() => {});
                    await safeSettleSessions([qKoschei.s], true, 'koschei scoped complete');
                }
            } finally {
                if (prevFleeEnv === undefined) delete process.env.FLEE_GUARD;
                else process.env.FLEE_GUARD = prevFleeEnv;
            }
            q = await openMainQuest();
            offMsg = attachTickHooks(q);
        }
        await runFremennik(q, setPrayer, koscheiRecordDiscrepancy, active => ctx.setHpFloor?.(active, q.s), 'brundt');
        }

        // =====================================================================
        // 2. Leg 1B: Seers Bank -> Throne of Miscellania (+1 QP) -> Horror from the Deep (+2 QP)
        // =====================================================================
        type HorrorStage = 'not_started' | 'started' | 'lens' | 'wall' | 'cavern' | 'complete';
        const parseHorrorJournal = (body: string): HorrorStage | undefined => {
            const text = journalText(body);
            if (!text) return undefined;
            if (/QUEST COMPLETE!/i.test(text)) return 'complete';
            if (/defeat these sea monsters/i.test(text)) return 'cavern';
            if (/search this place and find out/i.test(text)) return 'wall';
            if (/fixing the lighthouse lamp|fixed the lighthouse lens|re-tarred|relit/i.test(text)) return 'lens';
            if (/gunnjorn|repair the bridge|enter the lighthouse/i.test(text)) return 'started';
            if (/I can start this quest/i.test(text)) return 'not_started';
            return undefined;
        };
        const jumpBasalt = async (
            label: string,
            list: Array<[number, number, number, (px: number, pz: number) => boolean]>,
            fellBack: (px: number, pz: number) => boolean,
        ) => {
            let idx = 0;
            for (let tries = 0; tries < 25 && idx < list.length; tries++) {
                await q.guard(`${label} ${idx}`);
                if (idx > 0 && fellBack(x(), z())) {
                    idx = 0;
                }
                const [id, lx, lz, landed] = list[idx]!;
                const tJump = q.T();
                const l = q.findLoc(k => k.id === id && k.x === lx && k.z === lz) ?? { id, x: lx, z: lz };
                await q.opLoc(l, 1);
                await q.waitUntil(
                    () => landed(x(), z()) || msgSince(/tide sweeps you back|slip on the slimy/i, tJump),
                    10,
                );
                await waitTicks(q.s, 1);
                if (landed(x(), z())) {
                    idx++;
                } else if (fellBack(x(), z())) {
                    idx = 0;
                }
            }
            if (idx < list.length) {
                throw new Error(`Failed basalt rocks ${label} at step ${idx} (${x()},${z()})`);
            }
        };
        const escapeLighthouseIfInside = async () => {
            if (lv() === 0 && z() >= 4500 && x() >= 2500) {
                const cavernUp = q.findLoc(l => l.id === 4485 && /ladder/i.test(l.name ?? ''))
                    ?? q.findLoc(l => /ladder/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb/i.test(o.text)));
                if (cavernUp) {
                    await q.step('escape horror cavern ladder', () => q.opLoc(cavernUp, 1), () => lv() === 1, 12, 4);
                }
            }
            if (lv() === 1 && z() >= 4628 && z() < 9000 && x() >= 2500) {
                await q.walk('to horror exit wall', [{ x: 2514, z: 4628, tol: 1 }]);
                const exitWall = q.findLoc(l => /strange wall/i.test(l.name ?? '') && l.x <= 2515) ?? { id: 4542, x: 2514, z: 4627 };
                await q.step('open horror exit wall', () => q.opLoc(exitWall, 1), () => z() < 4628, 10, 4);
            }
            if (lv() === 1 && z() >= 4500 && x() >= 2500) {
                if (z() >= 9000) {
                    const ladPre = q.findLoc(l => /ladder/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb/i.test(o.text)));
                    if (ladPre && !q.near(ladPre.x, ladPre.z, 2)) {
                        await q.walk('to horror post ladder', [{ x: ladPre.x, z: ladPre.z, tol: 2 }]);
                    } else if (!ladPre) {
                        await q.walk('to horror post ladder room', [{ x: 2515, z: 10001, tol: 3 }]);
                    }
                } else {
                    await q.walk('to horror basement ladder', [{ x: 2518, z: 4618, tol: 2 }]);
                }
                await q.step('escape horror basement ladder', () => {
                    const lad = q.findLoc(l => /ladder/i.test(l.name ?? '') && (l.z < 4625 || z() >= 9000) && (l.optionsWithIndex ?? []).some((o: any) => /climb/i.test(o.text)));
                    return lad ? q.opLoc(lad, 1) : waitTicks(q.s, 1);
                }, () => lv() === 0 && (x() < 2480 || z() < 4000), 12, 4);
            }
            if (lv() === 0 && z() >= 4500 && x() < 2480) {
                await q.walk('to lighthouse exit door', [{ x: 2445, z: 4596, tol: 1 }]);
                await q.step('exit lighthouse doorway', () => {
                    const d = q.findLoc(l => l.id === 4577 && Math.abs(l.x - 2445) <= 2) ?? { id: 4577, x: 2445, z: 4596 };
                    return q.opLoc(d, 1);
                }, () => z() < 4000, 12, 4);
            }
            if (lv() === 0 && z() >= 3636 && z() < 4000 && x() >= 2504 && x() <= 2515) {
                await q.walk('to lighthouse ground exit door', [{ x: 2509, z: 3637, tol: 1 }]);
                await q.step('exit lighthouse ground doorway', () => {
                    const d = q.findLoc(l => l.id === 4577 && Math.abs(l.x - 2509) <= 2) ?? { id: 4577, x: 2509, z: 3636 };
                    return q.opLoc(d, 1);
                }, () => z() <= 3635, 12, 4);
            }
            if (lv() === 0 && z() >= 3598 && z() <= 3635 && x() <= 2530) {
                await q.walk('to basalt rocks south escape', [{ x: 2514, z: 3620, tol: 2 }]);
                await jumpBasalt('escape horror south', [
                    [4559, 2514, 3619, (_px, pz) => pz <= 3616],
                    [4557, 2514, 3615, (_px, pz) => pz <= 3612],
                    [4555, 2516, 3611, (px) => px >= 2518],
                    [4553, 2522, 3602, (_px, pz) => pz <= 3599],
                    [4551, 2522, 3597, (_px, pz) => pz <= 3594],
                ], (_px, pz) => pz >= 3618);
            }
        };

        await escapeLighthouseIfInside();
        const miscDone = questStateOf(q, 'Throne of Miscellania') === 'complete';
        const horrorStage: HorrorStage = await readQuestJournalStage(q as any, 'horror', /horror from the deep/i, parseHorrorJournal);
        console.log(`[sweep12] miscDone=${miscDone} horrorStage=${horrorStage}`);

        if (!miscDone || horrorStage !== 'complete') {
        await q.walk('to seers bank 1b', [{ x: 2724, z: 3493, tol: 2 }]);
        await openBankChecked(q);
        await unequipAll();
        await depositAllExceptIds(q, new Set([]));
        const needBow1b = miscDone
            ? bankCount(ID.oakShortbow) === 0 && bankCount(ID.shortbow) === 0
            : bankCount(ID.oakShortbow) === 0 && bankCount(ID.shortbow) < 2;
        const needShortbow1b = !miscDone && bankCount(ID.shortbow) === 0;
        const needArrows1b = Math.max(0, 10 - bankCount(ID.bronzeArrow));
        const needFire1b = Math.max(0, 15 - bankCount(ID.fire));
        const needWater1b = Math.max(0, 15 - bankCount(ID.water));
        const needEarth1b = Math.max(0, 15 - bankCount(ID.earth));
        const needAir1b = Math.max(0, 40 - bankCount(ID.air));
        const needRunes1b = needFire1b > 0 || needWater1b > 0 || needEarth1b > 0 || needAir1b > 0;
        if (needRunes1b) {
            await runecraftRunePack(
                q,
                {
                    ...(needFire1b > 0 ? { fire: needFire1b } : {}),
                    ...(needWater1b > 0 ? { water: needWater1b } : {}),
                    ...(needEarth1b > 0 ? { earth: needEarth1b } : {}),
                    ...(needAir1b > 0 ? { air: needAir1b } : {}),
                },
                { reopenBank: true },
            );
            await q.walk('to seers bank 1b post rc', [{ x: 2724, z: 3493, tol: 2 }]);
            await openBankChecked(q);
            await depositAllExceptIds(q, new Set([]));
        }
        const haveEssentialRunes1b = bankCount(ID.fire) >= 5 && bankCount(ID.water) >= 5 && bankCount(ID.earth) >= 5 && bankCount(ID.air) >= 10;
        if (needBow1b || needShortbow1b || needArrows1b > 0 || !haveEssentialRunes1b) {
            await withdrawIds(q, [
                { id: ID.coins, amount: Math.min(25_000, bankCount(ID.coins)) },
                { id: ID.law, amount: Math.min(6, bankCount(ID.law)) },
                { id: ID.air, amount: Math.min(30, bankCount(ID.air)) },
                { id: ID.fire, amount: Math.min(10, bankCount(ID.fire)) },
                { id: ID.water, amount: Math.min(15, bankCount(ID.water)) },
                ...(bankCount(ID.earth) > 0 ? [{ id: ID.earth, amount: Math.min(20, bankCount(ID.earth)) }] : []),
                ...(bankCount(ID.staffOfAir) > 0 ? [{ id: ID.staffOfAir, amount: 1 }] : []),
                ...(bankCount(ID.staffOfFire) > 0 ? [{ id: ID.staffOfFire, amount: 1 }] : []),
                ...(bankCount(ID.dragonLong) > 0 ? [{ id: ID.dragonLong, amount: 1 }] : bankCount(ID.excalibur) > 0 ? [{ id: ID.excalibur, amount: 1 }] : []),
                ...pickBankFoodPack(3),
            ]);
            const bankedShortbow1b = bankCount(ID.shortbow);
            const bankedFire1b = bankCount(ID.fire);
            const bankedWater1b = bankCount(ID.water);
            const bankedEarth1b = bankCount(ID.earth);
            const bankedAir1b = bankCount(ID.air);
            await closeBankChecked(q);
            const stillNeedElem1b = q.cnt(ID.fire) < 15 || q.cnt(ID.water) < 15 || q.cnt(ID.air) < 40 || q.cnt(ID.earth) < 15;
            if (needBow1b || needShortbow1b || needArrows1b > 0 || stillNeedElem1b) {
                await teleWithStaff('varrock tele bow 1b', 'magic:varrock_teleport', 3212, 3424);
                if (x() < 3050) {
                    await q.walk('to varrock walk 1b', [{ x: 3212, z: 3424, tol: 4 }]);
                }
                if (needBow1b || needShortbow1b || needArrows1b > 0) {
                    await q.walk('to lowe bow 1b', [{ x: 3232, z: 3424, tol: 2 }]);
                    if (needShortbow1b) {
                        await buyShopResilient(q, /^lowe$/i, [{ nameOrRe: /^shortbow$/i, id: ID.shortbow, wantTotal: 1, stackable: false }]);
                    }
                    if (needBow1b) {
                        await buyShopResilient(q, /^lowe$/i, [{ nameOrRe: /^oak shortbow$/i, id: ID.oakShortbow, wantTotal: 1, stackable: false }]);
                        if (!q.has(ID.oakShortbow) && q.cnt(ID.shortbow) + bankedShortbow1b < 2) {
                            await buyShopResilient(q, /^lowe$/i, [{ nameOrRe: /^shortbow$/i, id: ID.shortbow, wantTotal: 2, stackable: false }]);
                        }
                    }
                    if (needArrows1b > 0) {
                        await buyShopResilient(q, /^lowe$/i, [
                            { id: ID.bronzeArrow, wantTotal: q.cnt(ID.bronzeArrow) + needArrows1b, stackable: true },
                        ]);
                    }
                }
                for (let dwPass = 0; dwPass < 2 && (q.cnt(ID.fire) < 5 || q.cnt(ID.water) < 5 || q.cnt(ID.earth) < 5 || q.cnt(ID.air) < 10); dwPass++) {
                    await equipBestOwned(q, [ID.dragonLong, ID.dragonMace, ID.excalibur]);
                    const dwGuard = createOwnKillLootGuard();
                    await q.walk(`to dark wizards 1b p${dwPass + 1}`, [{ x: 3228, z: 3369, tol: 3 }]);
                    await fastKillAndLoot(q, {
                        label: `dark-wizards-1b-${dwPass + 1}`,
                        guard: dwGuard,
                        npcFilter: n => /dark wizard/i.test(n.name ?? ''),
                        lootIds: [ID.fire, ID.water, ID.earth, ID.air, ID.blood, ID.nature],
                        stackableIds: new Set([ID.fire, ID.water, ID.earth, ID.air, ID.blood, ID.nature]),
                        done: () => q.cnt(ID.fire) >= 10 && q.cnt(ID.water) >= 10 && q.cnt(ID.earth) >= 10 && q.cnt(ID.air) >= 20,
                        recenter: { x: 3228, z: 3369, radius: 6 },
                        maxTicks: dwPass === 0 ? 900 : 600,
                    });
                }
                if (q.cnt(ID.fire) + bankedFire1b < 1 || q.cnt(ID.water) + bankedWater1b < 1 || q.cnt(ID.earth) + bankedEarth1b < 1 || q.cnt(ID.air) + bankedAir1b < 1) {
                    throw new Error(`Missing Horror wall elemental runes after restock: fire=${q.cnt(ID.fire)} water=${q.cnt(ID.water)} earth=${q.cnt(ID.earth)} air=${q.cnt(ID.air)}`);
                }
            }
            await teleWithStaff('camelot tele post bow 1b', 'magic:camelot_teleport', 2757, 3477);
            await q.walk('to seers bank post bow 1b', [{ x: 2724, z: 3493, tol: 2 }]);
            await openBankChecked(q);
            await depositAllExceptIds(q, new Set([]));
        }
        const bloodAvail = bankCount(ID.blood);
        if (bloodAvail < 30) {
            recordDiscrepancy(
                SWEEP,
                'Sweep 12 Horror Blood Runes',
                'Wave runes available from Sweep 7 Magic Guild',
                `Only ${bloodAvail} Blood runes in bank`,
                'detail',
                q.T(),
            );
        }
        const bestAmu = [ID.amuletPower, ID.amuletStr, 1478].find(id => bankCount(id) > 0) ?? 1478;
        const bestHorrorWep = bankCount(ID.dragonLong) > 0 ? ID.dragonLong : bankCount(ID.dragonMace) > 0 ? ID.dragonMace : ID.excalibur;
        const horrorWear = [2414, 1540, 3105, bestAmu].filter(id => bankCount(id) > 0);
        const needHorrorBridgeLens = horrorStage === 'not_started' || horrorStage === 'started' || horrorStage === 'lens';
        await withdrawIds(q, [
            ...horrorWear.map(id => ({ id, amount: 1 })),
            ...(!miscDone && bankCount(ID.silverSickleB) > 0 ? [{ id: ID.silverSickleB, amount: 1 }] : []),
        ]);
        await closeBankChecked(q);
        for (const gid of horrorWear) await equipById(q, gid);
        if (!miscDone && q.has(ID.silverSickleB)) await equipById(q, ID.silverSickleB);

        await openBankChecked(q);
        const hasOakHorrorBow = bankCount(ID.oakShortbow) > 0;
        const base1b = [
            { id: ID.coins, amount: Math.max(2000, Math.min(240_000, bankCount(ID.coins))) },
            { id: hasOakHorrorBow ? ID.oakShortbow : ID.shortbow, amount: 1 },
            ...(!miscDone && hasOakHorrorBow && bankCount(ID.shortbow) > 0 ? [{ id: ID.shortbow, amount: 1 }] : !miscDone && bankCount(ID.shortbow) >= 2 ? [{ id: ID.shortbow, amount: 1 }] : []),
            ...(!miscDone ? [
                { id: ID.goldRing, amount: 1 },
                { id: ID.ironBar, amount: 1 },
                { id: ID.logs, amount: 1 },
            ] : []),
            ...(needHorrorBridgeLens ? [
                { id: ID.plank, amount: 2 },
                { id: ID.nails, amount: 8 },
                { id: ID.hammer, amount: 1 },
                { id: ID.moltenGlass, amount: 1 },
                { id: ID.swampTar, amount: 1 },
                { id: ID.tinderbox, amount: 1 },
            ] : []),
            ...(horrorStage !== 'cavern' ? [
                { id: ID.bronzeDagger, amount: 1 },
                { id: ID.bronzeArrow, amount: Math.min(20, Math.max(5, bankCount(ID.bronzeArrow))) },
            ] : [{ id: ID.bronzeArrow, amount: Math.min(20, Math.max(5, bankCount(ID.bronzeArrow))) }]),
            { id: bestHorrorWep, amount: 1 },
            { id: ID.air, amount: Math.min(250, bankCount(ID.air)) },
            { id: ID.water, amount: Math.min(120, bankCount(ID.water)) },
            { id: ID.earth, amount: Math.min(200, bankCount(ID.earth)) },
            { id: ID.fire, amount: Math.min(120, bankCount(ID.fire)) },
            ...(bloodAvail > 0 ? [{ id: ID.blood, amount: Math.min(50, bloodAvail) }] : []),
            ...(bankCount(ID.death) > 0 ? [{ id: ID.death, amount: Math.min(100, bankCount(ID.death)) }] : []),
            ...(bankCount(ID.mind) > 0 ? [{ id: ID.mind, amount: Math.min(60, bankCount(ID.mind)) }] : []),
            { id: ID.law, amount: Math.min(4, bankCount(ID.law)) },
            ...(bankCount(ID.staffOfAir) > 0 ? [{ id: ID.staffOfAir, amount: 1 }] : []),
            ...(bankCount(ID.staffOfWater) > 0 ? [{ id: ID.staffOfWater, amount: 1 }] : []),
            ...(bankCount(ID.staffOfFire) > 0 ? [{ id: ID.staffOfFire, amount: 1 }] : []),
        ];
        const used1bSlots = base1b.reduce((acc, it) => acc + (it.id === ID.plank ? it.amount : 1), 0);
        const foodSlots1b = Math.max(2, 27 - used1bSlots);
        await withdrawIds(q, [
            ...base1b,
            ...pickBankFoodPack(foodSlots1b),
        ]);
        await closeBankChecked(q);

        if (!miscDone) {
            // Sail to Miscellania & buy Flowers (2472) from Flower Girl
            await q.walk('to rellekka pier', [{ x: 2629, z: 3692, tol: 2 }]);
            await q.talk('sail to miscellania', /^sailor$/i, [/let's go|yes/i], () => z() >= 3840, { x: 2629, z: 3692 }, 60);
            await closeDlg();
            await q.walk('to flower girl', [{ x: 2514, z: 3865, tol: 3 }]);
            await q.talk(
                'buy flowers',
                /^flower girl$/i,
                [/yes, please/i],
                () => q.has(ID.flowers) && !q.dialogOpen(),
                { x: 2514, z: 3866 },
                60,
            );

            await runMiscellania(q);

            // Sail back to Rellekka
            await q.walk('to miscellania sailor', [{ x: 2581, z: 3847, tol: 2 }]);
            await q.talk('sail back rellekka', /^sailor$/i, [/let's go|yes/i], () => z() <= 3720, { x: 2581, z: 3847 }, 60);
            await waitTicks(q.s, 4);
            await q.s.sdk.sendCloseModal?.().catch(() => {});
            await closeDlg();
        }

        if (horrorStage !== 'complete') {
            if (q.cnt(ID.coins) >= 78_000) {
                const wantHelms = [ID.berserkerHelm, ID.archerHelm, ID.farseerHelm].filter(id => !q.has(id) && !worn(id));
                if (wantHelms.length > 0) {
                    await q.walk('to skulgrimen helms', [{ x: 2663, z: 3694, tol: 2 }]);
                    await buyShopResilient(
                        q,
                        /^skulgrimen$/i,
                        wantHelms.map(id => ({ id, wantTotal: 1, stackable: false })),
                    );
                }
            }

            if (z() < 3620) {
                await q.walk('to horror rocks south', [
                    ...(miscDone ? [] : [{ x: 2655, z: 3600, tol: 3 }]),
                    { x: 2595, z: 3585, tol: 3 },
                    { x: 2522, z: 3594, tol: 1 },
                ]);
                await jumpBasalt('pre-horror north', [
                    [4550, 2522, 3595, (_px, pz) => pz >= 3598],
                    [4552, 2522, 3600, (_px, pz) => pz >= 3603],
                    [4554, 2518, 3611, (px) => px <= 2515],
                    [4556, 2514, 3613, (_px, pz) => pz >= 3616],
                    [4558, 2514, 3617, (_px, pz) => pz >= 3620],
                ], (_px, pz) => pz <= 3596);
            }
            await q.walk('to lighthouse', [{ x: 2508, z: 3635, tol: 2 }]);
            await equipBestOwned(q, [ID.dragonLong, ID.dragonMace, ID.excalibur]);
            await runHorror(q, horrorStage);
        }

        // =====================================================================
        // 3. Seers Yew Shortbow Craft + 20x Limpwurt Root + Temple of Ikov (+1 QP)
        // =====================================================================
        await teleWithStaff('camelot tele post horror', 'magic:camelot_teleport', 2757, 3477);
        await escapeLighthouseIfInside();
        }
        const parseIkovJournal = (body: string): IkovStage | undefined => {
            const text = journalText(body);
            if (!text) return undefined;
            if (/QUEST COMPLETE!/i.test(text)) return 'complete';
            if (/help the Guardians of Armadyl/i.test(text)) return 'guardian_done';
            if (/Winelda teleported me across/i.test(text)) return 'winelda_paid';
            if (/twenty limpwurt roots/i.test(text)) return 'winelda_spoken';
            if (/arrows made of ice and my trusty bow/i.test(text)) return 'warrior_done';
            if (/found some arrows made of ice/i.test(text)) return 'lever_done';
            if (/Lucien has asked me to retrieve/i.test(text)) return 'started';
            if (/I can start this quest/i.test(text)) return 'not_started';
            return undefined;
        };
        const ikovDoneQuick = questStateOf(q, 'Temple of Ikov') === 'complete';
        const ikovStage: IkovStage = ikovDoneQuick
            ? 'complete'
            : await readQuestJournalStage(q as any, 'ikov', /temple of ikov/i, parseIkovJournal);
        console.log(`[sweep12] ikovStage=${ikovStage}`);

        if (ikovStage !== 'complete') {
        const walkNearestPreIkovBank = async () => {
            if (lv() !== 0) {
                await smartTravel(q, 'descend to seers bank pre ikov', { x: 2724, z: 3493, level: 0, tol: 2 });
                return { x: 2724, z: 3493 };
            }
            if (q.cheb(2724, 3493) <= 90) {
                await q.walk('to seers bank post horror', [{ x: 2724, z: 3493, tol: 2 }]);
                return { x: 2724, z: 3493 };
            }
            if (q.cheb(2655, 3283) <= 90) {
                await q.walk('to ardy south bank pre ikov check', [{ x: 2655, z: 3283, tol: 2 }]);
                return { x: 2655, z: 3283 };
            }
            if (q.cheb(3185, 3436) <= 90) {
                await q.walk('to varrock west bank pre ikov check', [{ x: 3185, z: 3436, tol: 2 }]);
                return { x: 3185, z: 3436 };
            }
            if (q.cheb(2947, 3368) <= 60) {
                await q.walk('to fally west bank pre ikov check', [{ x: 2947, z: 3368, tol: 2 }]);
                return { x: 2947, z: 3368 };
            }
            if (q.cheb(3092, 3245) <= 145) {
                await q.walk('to draynor bank death recover', [{ x: 3092, z: 3245, tol: 2 }]);
                return { x: 3092, z: 3245 };
            }
            await teleWithStaff('camelot tele pre ikov', 'magic:camelot_teleport', 2757, 3477);
            await q.walk('to seers bank post horror', [{ x: 2724, z: 3493, tol: 2 }]);
            return { x: 2724, z: 3493 };
        };

        const acquireKnifeNear = async () => {
            if (q.has(ID.knife)) return;
            const knifeGuard = createOwnKillLootGuard();
            if (q.cheb(3224, 3202) <= 180) {
                await q.walk('to lumbridge kitchen knife', [{ x: 3224, z: 3202, tol: 2 }]);
                await pickupSafeGroundItem(q, knifeGuard, [ID.knife], {
                    extraAllowlist: [{ id: ID.knife, x: 3224, z: 3202, level: 0, radius: 2 }],
                    maxDistance: 8,
                    timeoutTicks: 15,
                });
                if (!q.has(ID.knife)) {
                    await q.walk('to lumbridge cellar ladder knife', [{ x: 3210, z: 3216, tol: 1 }]);
                    await q.climb('lumbridge cellar down', () => q.findLoc(l => /trapdoor|ladder/i.test(l.name ?? '') && l.distance <= 6), /climb-down/i, () => z() > 9000);
                    await q.walk('to lumbridge basement knife', [{ x: 3215, z: 9625, tol: 2 }]);
                    await pickupSafeGroundItem(q, knifeGuard, [ID.knife], {
                        extraAllowlist: [{ id: ID.knife, x: 3215, z: 9625, level: 0, radius: 2 }],
                        maxDistance: 8,
                        timeoutTicks: 15,
                    });
                    await q.walk('to lumbridge cellar up', [{ x: 3209, z: 9616, tol: 1 }]);
                    await q.climb('lumbridge cellar up', () => q.findLoc(l => /ladder/i.test(l.name ?? '') && l.distance <= 6), /climb-up/i, () => z() < 9000);
                }
            } else {
                await q.walk('to seers knife door', [{ x: 2701, z: 3477, tol: 1 }]);
                await q.openDoor('seers knife door', 2701, 3477);
                await q.walk('to seers knife spawn', [{ x: 2704, z: 3475, tol: 1 }]);
                await pickupSafeGroundItem(q, knifeGuard, [ID.knife], {
                    extraAllowlist: [{ id: ID.knife, x: 2704, z: 3475, level: 0, radius: 2 }],
                    maxDistance: 8,
                    timeoutTicks: 15,
                });
            }
            if (!q.has(ID.knife)) throw new Error('Failed re-acquiring Knife (946) for Sweep 12 recovery');
        };

        await walkNearestPreIkovBank();
        await openBankChecked(q);
        await unequipAll();
        await depositAllExceptIds(q, new Set([]));

        const haveBootsAtBank = bankCount(ID.bootsLight) > 0 || bankCount(ID.bootsLightWorn) > 0;
        const needBridgeBoots = !haveBootsAtBank && (ikovStage === 'not_started' || ikovStage === 'started' || ikovStage === 'lever_done');
        const needYewBow1c = bankCount(ID.yewShortbow) === 0 || skillLvl(q, 'Fletching') < 65;
        const needKnifeRecovery = bankCount(ID.knife) === 0 && (needYewBow1c || needBridgeBoots);
        const needAirStaffRecovery = bankCount(ID.staffOfAir) === 0 && bankCount(ID.air) < 10 && bankCount(ID.coins) >= 1500;
        const needAxeRecovery = needYewBow1c && ![ID.runeAxe, ID.adamAxe, ID.mithAxe, ID.steelAxe, ID.bronzeAxe].some(id => bankCount(id) > 0);

        if (needAirStaffRecovery || needKnifeRecovery || needAxeRecovery || (needBridgeBoots && bankCount(ID.litCandle) === 0)) {
            const hasLitCandleBanked = bankCount(ID.litCandle) > 0;
            await withdrawIds(q, [
                ...(bankCount(ID.coins) > 0 ? [{ id: ID.coins, amount: Math.min(10_000, bankCount(ID.coins)) }] : []),
                ...(bankCount(ID.law) > 0 ? [{ id: ID.law, amount: Math.min(10, bankCount(ID.law)) }] : []),
                ...(bankCount(ID.air) > 0 ? [{ id: ID.air, amount: Math.min(30, bankCount(ID.air)) }] : []),
                ...(bankCount(ID.fire) > 0 ? [{ id: ID.fire, amount: Math.min(10, bankCount(ID.fire)) }] : []),
                ...(bankCount(ID.water) > 0 ? [{ id: ID.water, amount: Math.min(10, bankCount(ID.water)) }] : []),
                ...(bankCount(ID.staffOfWater) > 0 ? [{ id: ID.staffOfWater, amount: 1 }] : []),
                ...(bankCount(ID.staffOfFire) > 0 ? [{ id: ID.staffOfFire, amount: 1 }] : []),
                ...(needBridgeBoots && !hasLitCandleBanked && bankCount(ID.tinderbox) > 0 ? [{ id: ID.tinderbox, amount: 1 }] : []),
            ]);
            await closeBankChecked(q);

            if (needAirStaffRecovery) {
                await teleWithStaff('varrock tele zaff staff', 'magic:varrock_teleport', 3212, 3424);
                await q.walk('to zaff staff of air', [{ x: 3202, z: 3434, tol: 2 }]);
                await buyShopResilient(q, /^zaff$/i, [
                    { nameOrRe: /staff of air/i, id: ID.staffOfAir, wantTotal: 1, stackable: false },
                ]);
            }
            if (needKnifeRecovery) {
                await acquireKnifeNear();
            }
            if (needAxeRecovery) {
                if (q.cheb(3230, 3203) > 120) {
                    await teleWithStaff('lumby tele bob axe', 'magic:lumbridge_teleport', 3222, 3218);
                }
                await q.walk('to bob axes', [{ x: 3230, z: 3203, tol: 2 }]);
                await buyShopResilient(q, /^bob$/i, [
                    { id: ID.steelAxe, wantTotal: 1, stackable: false },
                ]);
                if (!q.has(ID.steelAxe)) {
                    await buyShopResilient(q, /^bob$/i, [
                        { id: ID.bronzeAxe, wantTotal: 1, stackable: false },
                    ]);
                }
            }
            if (needBridgeBoots && !hasLitCandleBanked && !q.has(ID.litCandle)) {
                await teleWithStaff('camelot tele candle recover', 'magic:camelot_teleport', 2757, 3477);
                if (!q.has(ID.tinderbox)) {
                    await q.walk('to ardy aemad tinderbox', [{ x: 2613, z: 3294, tol: 2 }]);
                    await buyShopResilient(q, /^aemad|kortan$/i, [{ id: ID.tinderbox, wantTotal: 1, stackable: false }]);
                }
                await q.walk('to candle maker recover', [{ x: 2799, z: 3439, tol: 2 }]);
                await buyShopResilient(q, /^candle maker$/i, [
                    { nameOrRe: /candle/i, id: ID.unlitCandle, wantTotal: 1, stackable: false },
                ]);
                if (!q.has(ID.unlitCandle)) throw new Error('Failed buying Candle from Candle Maker during recovery');
                await q.step('light candle recover', () => q.useOnItem(ID.tinderbox, ID.unlitCandle), () => q.has(ID.litCandle), 6, 3);
                await closeDlg();
            }

            await walkNearestPreIkovBank();
            await openBankChecked(q);
            await depositAllExceptIds(q, new Set([]));
        }

        if (needYewBow1c) {
        if (q.cheb(2724, 3493) > 90) {
            await withdrawIds(q, [
                ...(bankCount(ID.law) > 0 ? [{ id: ID.law, amount: Math.min(5, bankCount(ID.law)) }] : []),
                ...(bankCount(ID.air) > 0 ? [{ id: ID.air, amount: Math.min(20, bankCount(ID.air)) }] : []),
                ...(bankCount(ID.staffOfAir) > 0 ? [{ id: ID.staffOfAir, amount: 1 }] : []),
            ]);
            await closeBankChecked(q);
            await teleWithStaff('camelot tele yew bow', 'magic:camelot_teleport', 2757, 3477);
            await q.walk('to seers bank yew bow', [{ x: 2724, z: 3493, tol: 2 }]);
            await openBankChecked(q);
            await depositAllExceptIds(q, new Set([]));
        }
        const feathersAvail = bankCount(ID.feather);
        const headlessArrowBank = bankCount(ID.headlessArrow);
        const ironArrowsBank = bankCount(ID.ironArrow);
        const wantTips = Math.max(0, 180 - ironArrowsBank);
        const bestWcAxe = [ID.runeAxe, ID.adamAxe, ID.mithAxe, ID.steelAxe, ID.bronzeAxe].find(id => bankCount(id) > 0);
        await withdrawIds(q, [
            ...(bankCount(ID.coins) > 0 ? [{ id: ID.coins, amount: Math.min(4000, bankCount(ID.coins)) }] : []),
            ...(bestWcAxe ? [{ id: bestWcAxe, amount: 1 }] : []),
            ...(bankCount(ID.knife) > 0 ? [{ id: ID.knife, amount: 1 }] : []),
            ...(bankCount(ID.excalibur) > 0 ? [{ id: ID.excalibur, amount: 1 }] : []),
            ...(ironArrowsBank > 0 ? [{ id: ID.ironArrow, amount: Math.min(180, ironArrowsBank) }] : []),
            ...(feathersAvail > 0 ? [{ id: ID.feather, amount: Math.min(wantTips > 0 ? wantTips : 180, feathersAvail) }] : []),
            ...(bankCount(ID.arrowShaft) > 0 ? [{ id: ID.arrowShaft, amount: Math.min(500, bankCount(ID.arrowShaft)) }] : []),
            ...(bankCount(ID.ironArrowtips) > 0 ? [{ id: ID.ironArrowtips, amount: Math.min(180, bankCount(ID.ironArrowtips)) }] : []),
            ...(bankCount(ID.flax) > 0 ? [{ id: ID.flax, amount: 1 }] : []),
            { id: ID.law, amount: Math.min(10, bankCount(ID.law)) },
            { id: ID.air, amount: Math.min(30, bankCount(ID.air)) },
            { id: ID.fire, amount: Math.min(10, bankCount(ID.fire)) },
            { id: ID.water, amount: Math.min(10, bankCount(ID.water)) },
            ...(bankCount(ID.staffOfAir) > 0 ? [{ id: ID.staffOfAir, amount: 1 }] : []),
            ...pickBankFoodPack(4),
        ]);
        await closeBankChecked(q);

        // Catherby Hickton: 180x Iron arrowtips (note catherby.inv has NO feathers!)
        recordDiscrepancy(
            SWEEP,
            'Hickton Stock vs Feathers (Guide L368)',
            'Guide L368 lists 180x Feathers + 180x Iron arrowtips at Hickton (catherby.inv)',
            'archeryshop2 in catherby.inv stocks 800 Iron arrowtips but 0 Feathers; Feathers come from leftover Sweep 5/7 stock (or Gerrant/Shilo)',
            'detail',
            q.T(),
        );
        const buyTipsNeed = (skillLvl(q, 'Fletching') < 65 || feathersAvail > 0 || headlessArrowBank > 0) && q.cnt(ID.coins) >= 500
            ? Math.max(0, 180 - q.cnt(ID.ironArrow) - q.cnt(ID.ironArrowtips))
            : 0;
        if (buyTipsNeed > 0) {
            await q.walk('to hickton', [{ x: 2822, z: 3442, tol: 2 }]);
            await buyShopResilient(q, /^hickton$/i, [
                { nameOrRe: /iron arrowtips/i, id: ID.ironArrowtips, wantTotal: q.cnt(ID.ironArrowtips) + buyTipsNeed, stackable: true },
            ]);
        }

        // Seers: chop logs -> Fletching >= 65 (+ Iron arrows while Feathers remain) -> chop 1x Yew log -> spin Flax -> Yew shortbow
        await q.walk('to seers trees', [{ x: 2718, z: 3482, tol: 2 }]);
        for (let fIter = 0; fIter < 120; fIter++) {
            const needFletchLv = skillLvl(q, 'Fletching') < 65;
            const canMakeMoreArrows = q.cnt(ID.ironArrow) < 180
                && q.has(ID.ironArrowtips)
                && (q.has(ID.headlessArrow) || q.has(ID.feather));
            if (!needFletchLv && !canMakeMoreArrows) break;
            await q.guard('fletch iron arrows');
            if (!q.has(ID.logs) && (needFletchLv || (!q.has(ID.arrowShaft) && !q.has(ID.headlessArrow)))) {
                const tr = q.findLoc(l => /^tree$/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /chop/i.test(o.text)));
                if (tr) {
                    const l0 = q.cnt(ID.logs);
                    await q.opLoc(tr, q.opIndex(tr, /chop/i));
                    await q.waitUntil(() => q.cnt(ID.logs) > l0, 12);
                } else {
                    await waitTicks(q.s, 2);
                }
            }
            if (q.has(ID.logs)) {
                const s0 = q.cnt(ID.arrowShaft);
                await q.useOnItem(ID.knife, ID.logs);
                await q.waitUntil(() => q.dialogOpen() || q.cnt(ID.arrowShaft) > s0, 8);
                if (q.dialogOpen()) {
                    await q.converse([/arrow shaft/i], () => q.cnt(ID.arrowShaft) > s0 && !q.dialogOpen(), 12);
                }
            }
            if (q.has(ID.arrowShaft) && q.has(ID.feather)) {
                const pairs = Math.max(1, Math.ceil(Math.min(q.cnt(ID.arrowShaft), q.cnt(ID.feather)) / 15));
                await batchProcess5PerTick(q, Array.from({ length: pairs }), async () => {
                    if (!q.has(ID.arrowShaft) || !q.has(ID.feather)) return;
                    await q.useOnItem(ID.feather, ID.arrowShaft);
                });
                await waitTicks(q.s, 1);
                await closeDlg();
            }
            if (q.has(ID.headlessArrow) && q.has(ID.ironArrowtips)) {
                const pairs = Math.max(1, Math.ceil(Math.min(q.cnt(ID.headlessArrow), q.cnt(ID.ironArrowtips)) / 15));
                await batchProcess5PerTick(q, Array.from({ length: pairs }), async () => {
                    if (!q.has(ID.headlessArrow) || !q.has(ID.ironArrowtips)) return;
                    await q.useOnItem(ID.ironArrowtips, ID.headlessArrow);
                });
                await waitTicks(q.s, 1);
                await closeDlg();
            }
        }

        // Chop 1x Yew log at Seers Churchyard (2705,3459) — 3t knife-cut when knife+logs present
        await q.walk('to seers yew', [{ x: 2706, z: 3461, tol: 2 }]);
        for (let i = 0; i < 60 && !q.has(ID.yewLog); i++) {
            await q.guard('chop yew');
            const yew = q.findLoc(l => l.id === 1309 || /^yew$/i.test(l.name ?? ''));
            if (yew) {
                const chopOp = q.opIndex(yew, /chop/i) || 1;
                const px = q.pos()?.worldX ?? 0;
                const pz = q.pos()?.worldZ ?? 0;
                if (q.has(ID.knife) && q.has(ID.logs) && Math.max(Math.abs(px - yew.x), Math.abs(pz - yew.z)) <= 1) {
                    await threeTickCutCycle(q, {
                        family: 'delayed',
                        interact: () => q.s.direct({ type: 'interactLoc', x: yew.x, z: yew.z, locId: yew.id, optionIndex: chopOp, reason: 'SDK 3t yew s12' }),
                    });
                } else {
                    await q.s.direct({ type: 'interactLoc', x: yew.x, z: yew.z, locId: yew.id, optionIndex: chopOp, reason: 'SDK fast yew s12' });
                    await q.waitUntil(() => q.has(ID.yewLog), 12);
                }
            } else {
                await waitTicks(q.s, 1);
            }
        }
        if (!q.has(ID.yewLog)) throw new Error('Failed to chop Yew log');

        // Fletch Yew shortbow (u)
        await q.step(
            'fletch yew shortbow u',
            async () => {
                await q.useOnItem(ID.knife, ID.yewLog);
                await q.waitUntil(() => q.dialogOpen(), 8);
                await q.converse([/yew short\s*bow/i], () => q.has(ID.yewShortbowU) && !q.dialogOpen(), 15);
            },
            () => q.has(ID.yewShortbowU),
            15,
            3,
        );

        // Spin Flax -> Bow string at Seers wheel (2715,3470 -> 2711,3471,1)
        if (!q.has(ID.flax) && !q.has(ID.bowString)) {
            await q.walk('to seers flax', [{ x: 2740, z: 3444, tol: 3 }]);
            const fx = q.findLoc(l => /^flax$/i.test(l.name ?? ''));
            if (fx) {
                await q.opLoc(fx, q.opIndex(fx, /pick/i));
                await q.waitUntil(() => q.has(ID.flax), 10);
            }
        }
        if (!q.has(ID.bowString)) {
            await q.walk('to wheel house', [{ x: 2717, z: 3472, tol: 0 }]);
            await q.openDoor('wheel house door', 2716, 3472);
            await q.walk('to wheel ladder', [{ x: 2715, z: 3471, tol: 1 }]);
            await q.climb('wheel ladder up', () => q.findLoc(l => l.x === 2715 && l.z === 3470 && /ladder/i.test(l.name ?? '')), /climb-up/i, () => lv() === 1);
            await q.step(
                'spin bowstring',
                () => q.useOnLoc(ID.flax, q.findLoc(l => l.id === 2644 && l.x === 2711 && l.z === 3471) ?? { id: 2644, x: 2711, z: 3471 }),
                () => q.has(ID.bowString),
                12,
                3,
            );
            await q.climb('wheel ladder down', () => q.findLoc(l => l.x === 2715 && l.z === 3470 && /ladder/i.test(l.name ?? '')), /climb-down/i, () => lv() === 0);
            await q.openDoor('wheel house door out', 2716, 3472);
        }
        await q.step('string yew shortbow', () => q.useOnItem(ID.bowString, ID.yewShortbowU), () => q.has(ID.yewShortbow), 8, 3);
        await closeDlg();
        await walkNearestPreIkovBank();
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([]));
        }

        // Farm 20x Limpwurt root at Asgarnia Peninsula Hobgoblins + >= 5 Law runes
        recordDiscrepancy(
            SWEEP,
            'Temple of Ikov Missing 20x Limpwurt Roots (Guide L368/L376)',
            'Guide L368/L376 enters Temple of Ikov with Yew shortbow, Pendant of Lucien, Lit candle, 4x Cake and zero Limpwurt roots',
            'winelda.rs2:4 requires 20x Limpwurt roots (225) to teleport across the lava; no prior sweep farms them. Must farm 20x Limpwurt roots (e.g. Asgarnia Peninsula Hobgoblins 2908,3288 at 22/128 drop or Edgeville Hill Giants 11/128)',
            'bug',
            q.T(),
        );

        // Ensure Runecraft-first transport warchest before Ikov (0-tick skip if already stocked)
        await ensureTransportWarchest(q, {
            minCoins: 35_000,
            targetCoins: 85_000,
            minLaw: 100,
            targetLaw: 300,
            ensureStaves: true,
            reopenBank: true,
        });
        if (bankCount(ID.law) + q.cnt(ID.law) < 10) {
            await acquireLawRunes(q, {
                minLaw: 10,
                targetLaw: 150,
                skipMagicGuild: true,
                reopenBank: true,
            });
        }

        const needWineldaRoots = ikovStage !== 'winelda_paid' && ikovStage !== 'guardian_done';
        const bankedLimpsBeforeFarm = bankCount(ID.limpwurt);
        const bankedLawsBeforeFarm = bankCount(ID.law);
        const limpsTotalBeforeDeposit = bankedLimpsBeforeFarm + q.cnt(ID.limpwurt);
        const needLimpCount = () => needWineldaRoots ? Math.max(0, 20 - Math.max(bankedLimpsBeforeFarm, limpsTotalBeforeDeposit)) : 0;
        if (needWineldaRoots && limpsTotalBeforeDeposit < 20) {
            const { giantGear, lawsWithdrawnForFarm, items } = buildHobgoblinFarmWithdrawPack({
                bankCount,
                hasItem: id => q.has(id),
                pickFoodPack: pickBankFoodPack,
            });
            await withdrawIds(q, items);
            await closeBankChecked(q);
            for (const gid of giantGear) {
                if (q.has(gid)) await equipById(q, gid);
            }

            const fallyTele = lawsWithdrawnForFarm > 0
                ? await teleWithStaff('falador tele limpwurt', 'magic:falador_teleport', 2964, 3379, { required: false, walkFallback: false })
                : { ok: false, mode: 'skipped' as const };
            if (fallyTele.ok) {
                await q.walk('to hobgoblins peninsula', [
                    { x: 2948, z: 3340, tol: 3 },
                    { x: 2928, z: 3312, tol: 3 },
                    { x: 2908, z: 3288, tol: 2 },
                ]);
            } else {
                await smartTravel(q, 'overland to hobgoblins peninsula', { x: 2908, z: 3288, level: 0, tol: 3 }, { maxTicks: 1200 });
            }
            await equipBestOwned(q, [ID.dragonLong, ID.dragonMace, ID.excalibur]);
            const hobGuard = createOwnKillLootGuard();
            const hobAnchor = { x: 2910, z: 3284, radius: 14 };
            const targetLimps = needLimpCount();
            for (let leg = 0; leg < 20 && q.cnt(ID.limpwurt) < targetLimps; leg++) {
                console.log(`[sweep12][hobgoblins] leg=${leg} limps=${q.cnt(ID.limpwurt)}/${targetLimps} laws=${q.cnt(ID.law) + bankedLawsBeforeFarm}`);
                if (!q.near(hobAnchor.x, hobAnchor.z, hobAnchor.radius)) {
                    await q.walk(`hobgoblin peninsula ${leg}`, [{ x: hobAnchor.x, z: hobAnchor.z, tol: 4 }]);
                }
                const bonusHobRunes = [
                    ...(q.has(ID.coins) || q.inv().length < 24 ? [ID.coins] : []),
                    ...(q.inv().length < 24 ? [561, ID.water, ID.fire, ID.chaos, 564] : []),
                ];
                await fastKillAndLoot(q, {
                    label: `hobgoblins-limpwurt-${leg}`,
                    guard: hobGuard,
                    npcFilter: n => (n.id === 122 || n.id === 123 || /^hobgoblin$/i.test(n.name ?? '')) && !isNpcTargetingOtherPlayer(q.st(), n, resolveSelfSlot(q.st(), q.s?.client)),
                    lootIds: [ID.limpwurt, ID.law, ...bonusHobRunes],
                    stackableIds: new Set([ID.law, ID.coins, 561, ID.water, ID.fire, ID.chaos, 564]),
                    done: () => q.cnt(ID.limpwurt) >= targetLimps,
                    recenter: hobAnchor,
                    maxLootDist: 14,
                    maxTicks: 3000,
                    onBeforeTick: async () => {
                        if (q.inv().length >= 27) {
                            const eatFood = q.inv().find((i: any) => ALL_FOOD.includes(i.id));
                            if (eatFood) {
                                await q.s.direct({ type: 'useInventoryItem', slot: eatFood.slot, optionIndex: 1, reason: 'SDK hob slot for limpwurt' }).catch(() => {});
                            }
                        }
                    },
                });
            }
            if (needWineldaRoots && q.cnt(ID.limpwurt) + bankedLimpsBeforeFarm < 20) {
                throw new Error(`Only collected ${q.cnt(ID.limpwurt) + bankedLimpsBeforeFarm}/20 limpwurt roots`);
            }

            // Teleport to Ardougne, bank cleanly, recharge Prayer at Monastery, then Temple of Ikov!
            const ardyTele = await teleWithStaff('ardy tele post limpwurt', 'magic:ardougne_teleport', 2661, 3301, {
                required: false,
                walkFallback: false,
            });
            if (!ardyTele.ok) {
                await smartTravel(q, 'overland to ardy south bank post limpwurt', { x: 2655, z: 3283, level: 0, tol: 2 }, { maxTicks: 1200 });
            }
        } else {
            const needArdyTravel = q.cheb(2655, 3283) > 60;
            if (needArdyTravel) {
                const canArdyTele = bankCount(ID.law) >= 2 && (bankCount(ID.water) >= 2 || bankCount(ID.staffOfWater) > 0);
                await withdrawIds(q, [
                    ...(bankCount(ID.coins) > 0 ? [{ id: ID.coins, amount: Math.min(TRAVEL_COIN_FLOAT, bankCount(ID.coins)) }] : []),
                    ...(canArdyTele ? [
                        { id: ID.law, amount: Math.min(2, bankCount(ID.law)) },
                        ...(bankCount(ID.water) > 0 ? [{ id: ID.water, amount: Math.min(2, bankCount(ID.water)) }] : []),
                        ...(bankCount(ID.water) < 2 && bankCount(ID.staffOfWater) > 0 ? [{ id: ID.staffOfWater, amount: 1 }] : []),
                    ] : []),
                ]);
            }
            await closeBankChecked(q);
            if (needArdyTravel) {
                const ardyTeleBank = await teleWithStaff('ardy tele to ikov bank', 'magic:ardougne_teleport', 2661, 3301, {
                    required: false,
                    walkFallback: false,
                });
                if (!ardyTeleBank.ok) {
                    await smartTravel(q, 'overland to ardy south bank pre ikov', { x: 2655, z: 3283, level: 0, tol: 2 }, { maxTicks: 1200 });
                }
            }
        }
        await q.walk('to ardy south bank pre ikov', [{ x: 2655, z: 3283, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([ID.limpwurt]));
        await unequipAll();
        await depositAllExceptIds(q, new Set([ID.limpwurt]));
        if (q.s.sdk.getEquipment().length > 0) {
            throw new Error(`Equipment still worn pre-Ikov: ${q.s.sdk.getEquipment().map((e: any) => e.id).join(',')}`);
        }
        const hasBootsBanked = bankCount(ID.bootsLight) > 0 || bankCount(ID.bootsLightWorn) > 0;
        const hasPendantLBanked = bankCount(ID.pendantL) > 0;
        const hasPendantABanked = bankCount(ID.pendantA) > 0;
        await withdrawIds(q, [
            ...(hasPendantLBanked ? [{ id: ID.pendantL, amount: 1 }] : []),
            ...(hasPendantABanked ? [{ id: ID.pendantA, amount: 1 }] : []),
            ...(bankCount(ID.yewShortbow) > 0 ? [{ id: ID.yewShortbow, amount: 1 }] : []),
            ...(bankCount(ID.bootsLight) > 0 ? [{ id: ID.bootsLight, amount: 1 }] : bankCount(ID.bootsLightWorn) > 0 ? [{ id: ID.bootsLightWorn, amount: 1 }] : []),
        ]);
        await closeBankChecked(q);
        if (q.has(ID.pendantL) && ikovStage !== 'guardian_done') await equipById(q, ID.pendantL);
        if (q.has(ID.yewShortbow)) await equipById(q, ID.yewShortbow);
        if (q.has(ID.bootsLight)) await equipById(q, ID.bootsLight);
        else if (q.has(ID.bootsLightWorn)) await equipById(q, ID.bootsLightWorn);

        await openBankChecked(q);
        const needIkovStaffAir = q.cnt(ID.air) + bankCount(ID.air) < 15 && bankCount(ID.staffOfAir) > 0;
        const needIkovStaffWater = q.cnt(ID.water) + bankCount(ID.water) < 5 && bankCount(ID.staffOfWater) > 0;
        const needIkovStaffFire = q.cnt(ID.fire) + bankCount(ID.fire) < 5 && bankCount(ID.staffOfFire) > 0;
        const takeIkovLimp = needWineldaRoots ? Math.max(0, 20 - q.cnt(ID.limpwurt)) : 0;
        await withdrawIds(q, [
            ...(takeIkovLimp > 0 ? [{ id: ID.limpwurt, amount: takeIkovLimp }] : []),
            ...(!hasBootsBanked && bankCount(ID.litCandle) > 0 ? [{ id: ID.litCandle, amount: 1 }] : []),
            ...(!hasBootsBanked && bankCount(ID.knife) > 0 ? [{ id: ID.knife, amount: 1 }] : []),
            ...(q.cnt(ID.law) + bankCount(ID.law) > 0 ? [{ id: ID.law, amount: Math.min(10, q.cnt(ID.law) + bankCount(ID.law)) }] : []),
            ...(q.cnt(ID.air) + bankCount(ID.air) > 0 ? [{ id: ID.air, amount: Math.min(30, q.cnt(ID.air) + bankCount(ID.air)) }] : []),
            ...(q.cnt(ID.fire) + bankCount(ID.fire) > 0 ? [{ id: ID.fire, amount: Math.min(10, q.cnt(ID.fire) + bankCount(ID.fire)) }] : []),
            ...(q.cnt(ID.water) + bankCount(ID.water) > 0 ? [{ id: ID.water, amount: Math.min(10, q.cnt(ID.water) + bankCount(ID.water)) }] : []),
            ...(needIkovStaffAir ? [{ id: ID.staffOfAir, amount: 1 }] : []),
            ...(needIkovStaffWater && !needIkovStaffAir ? [{ id: ID.staffOfWater, amount: 1 }] : []),
            ...(needIkovStaffFire && !needIkovStaffAir && !needIkovStaffWater ? [{ id: ID.staffOfFire, amount: 1 }] : []),
        ]);
        await closeBankChecked(q);

        await rechargePrayerOptimal(q, { fallbackAltar: { id: 409, x: 2617, z: 3309, standX: 2617, standZ: 3308 } });
        await runIkov(q, ikovStage);
        }

        // Bank cleanly at East Ardougne South Bank
        await teleWithStaff('ardy tele end s12', 'magic:ardougne_teleport', 2661, 3301);
        await q.walk('to ardy south bank end s12', [{ x: 2655, z: 3283, tol: 2 }]);
        await openBankChecked(q);
        await unequipAll();
        await depositAllExceptIds(q, new Set([]));
        await closeBankChecked(q);

        logCheckpoint(q, SWEEP, tracker, {
            expectedQp: 135,
            expectedCompleted: [
                'The Fremennik Trials',
                'Throne of Miscellania',
                'Horror from the Deep',
                'Temple of Ikov',
            ],
            expectedStarted: [],
            expectedMinLevels: {
                Defence: 99,
                Agility: 93,
                Magic: 91,
                Fishing: 90,
                Crafting: 90,
                Ranged: 87,
                Hitpoints: 84,
                Fletching: 81,
                Thieving: 79,
                Woodcutting: 73,
            },
        });

        await q.end(true, `Sweep 12 complete ticks=${q.T()}`);
    } catch (e) {
        recordDiscrepancy(SWEEP, 'Sweep 12 Execution Error', 'Clean completion', String(e), 'bug', q.T());
        await q.fail(String(e));
    } finally {
        offMsg();
    }
}

// =============================================================================
// Sub-runners adapted from scripts/generated/quest-{viking,misc,horror,ikov}.ts
// =============================================================================

async function runFremennik(
    q: QuestCtx,
    setPrayer: (idx: number, on: boolean) => Promise<void>,
    beforeKoschei: () => void,
    setHpFloor?: (active: boolean) => void,
    resumeAt?: 'not_started' | 'started' | 'manni' | 'olaf' | 'peer' | 'koschei' | 'brundt',
    stopBeforeKoschei = false,
): Promise<void> {
    const NPC = {
        brundt: { re: /^brundt the chieftain$/i, at: { x: 2659, z: 3669 } },
        manni: { re: /^manni the reveller$/i, at: { x: 2660, z: 3673 } },
        thora: { re: /^thora the barkeep$/i, at: { x: 2662, z: 3673 } },
        askel: { re: /^askeladden$/i, at: { x: 2658, z: 3660 } },
        sigli: { re: /^sigli the huntsman$/i, at: { x: 2660, z: 3653 } },
        swensen: { re: /^swensen the navigator$/i, at: { x: 2646, z: 3660 }, door: { out: { x: 2645, z: 3664 }, x: 2645, z: 3663, in: { x: 2645, z: 3661 } } },
        peer: { re: /^peer the seer$/i, at: { x: 2634, z: 3668 } },
        yrsa: { re: /^yrsa$/i, at: { x: 2625, z: 3675 }, door: { via: { x: 2636, z: 3672 }, out: { x: 2628, z: 3675 }, x: 2627, z: 3675, in: { x: 2625, z: 3675 } } },
        sigmund: { re: /^sigmund the merchant$/i, at: { x: 2641, z: 3680 } },
        sailor: { re: /^sailor$/i, at: { x: 2629, z: 3693 } },
        fisherman: { re: /^fisherman$/i, at: { x: 2641, z: 3699 } },
        skul: { re: /^skulgrimen$/i, at: { x: 2663, z: 3694 } },
        thorvald: { re: /^thorvald the warrior$/i, at: { x: 2666, z: 3693 } },
        olaf: { re: /^olaf the bard$/i, at: { x: 2673, z: 3683 } },
        lalli: { re: /^lalli$/i, at: { x: 2770, z: 3622 } },
        workman: { re: /^council workman$/i, at: { x: 2655, z: 3592 } },
        salesman: { re: /^poison salesman$/i, at: { x: 2737, z: 3491 } },
    };
    type Who = keyof typeof NPC;
    type Door = { via?: { x: number; z: number }; out: { x: number; z: number }; x: number; z: number; in: { x: number; z: number } };
    const LOC = {
        mazeTop: { id: 4158, x: 2644, z: 3657 },
        mazeExit: { id: 4160, x: 2665, z: 10037 },
        tree: { id: 4142, x: 2738, z: 3638 },
        cauldron: { id: 4149, x: 2772, z: 3623 },
        wheel: { id: 2644, x: 2711, z: 3471 },
        altar: { id: 4141, x: 2626, z: 3598 },
        pipe: { id: 4162, x: 2663, z: 3674 },
        backstage: { id: 4148, x: 2667, z: 3683 },
        warriorLadder: { id: 4187, x: 2667, z: 3694 },
        warriorDown: { id: 4189, x: 2667, z: 3694 },
        door1: { id: 4165, x: 2631, z: 3667 },
        door2: { id: 4166, x: 2636, z: 3667 },
        upLadder: { id: 4163, x: 2631, z: 3663 },
        downLadder: { id: 4164, x: 2636, z: 3663 },
        cupboard: { id: 4177, x: 2629, z: 3660 },
        tap: { id: 4176, x: 2629, z: 3661 },
        drain: { id: 4175, x: 2629, z: 3662 },
        range: { id: 4172, x: 2629, z: 3663 },
        unicorn: { id: 4181, x: 2632, z: 3660 },
        bull: { id: 4182, x: 2634, z: 3660 },
        scales: { id: 4170, x: 2632, z: 3665 },
        bookcase: { id: 4171, x: 2634, z: 3665 },
        chest: { id: 4167, x: 2635, z: 3660 },
        frozen: { id: 4169, x: 2638, z: 3665 },
        trapdoor: { id: 4174, x: 2636, z: 3663 },
        mural: { id: 4179, x: 2634, z: 3663 },
    };
    const PORTALS = [
        { id: 4150, x: 2631, z: 10002 }, { id: 4151, x: 2639, z: 10015 }, { id: 4152, x: 2656, z: 10004 },
        { id: 4153, x: 2665, z: 10018 }, { id: 4154, x: 2630, z: 10023 }, { id: 4155, x: 2656, z: 10037 },
        { id: 4156, x: 2666, z: 10029 },
    ];
    const LANDS = [
        { x: 2642, z: 10017 }, { x: 2651, z: 10004 }, { x: 2667, z: 10015 }, { x: 2630, z: 10028 },
        { x: 2653, z: 10035 }, { x: 2668, z: 10026 }, { x: 2665, z: 10038 },
    ];
    const RIDDLES: Array<[RegExp, number[]]> = [
        [/first is in mage/i, [12, 8, 13, 3]],
        [/first is in tar/i, [19, 17, 4, 4]],
        [/first is in the well/i, [11, 8, 5, 4]],
        [/first is in fish/i, [5, 8, 17, 4]],
        [/first is in water/i, [19, 8, 12, 4]],
        [/first is in wizard/i, [22, 8, 13, 3]],
    ];
    const DRAUGEN = 1279;
    const DIRS: Record<string, [number, number]> = {
        'north-west': [-1, 1], 'north-east': [1, 1], 'south-west': [-1, -1], 'south-east': [1, -1],
        north: [0, 1], south: [0, -1], east: [1, 0], west: [-1, 0],
    };

    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    const lv = () => q.lvl();
    const msgs = (re: RegExp) => q.msgCount(re);
    const loc = (l: { id: number; x: number; z: number }) =>
        q.findLoc((k: any) => k.id === l.id && Math.abs(k.x - l.x) <= 1 && Math.abs(k.z - l.z) <= 1) ?? q.locAt(l.x, l.z) ?? l;
    const opNo = (l: any, re: RegExp, def = 1) =>
        (l?.optionsWithIndex ?? []).find((o: any) => re.test(o.text))?.opIndex ?? def;
    const closeDlg = async () => { if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 20); };
    const op = async (label: string, l: { id: number; x: number; z: number }, re: RegExp, done: () => boolean, ticks = 15, tries = 4) => {
        await q.step(label, async () => { if (q.dialogOpen()) await closeDlg(); const k = loc(l); return q.opLoc(k, opNo(k, re)); }, done, ticks, tries);
    };
    const useItem = async (label: string, a: number, b: number, done: () => boolean, ticks = 6) => {
        await q.step(label, async () => { if (q.dialogOpen()) await closeDlg(); return q.useOnItem(a, b); }, done, ticks, 4);
        await closeDlg();
    };
    const useLoc = async (label: string, item: number, l: { id: number; x: number; z: number }, done: () => boolean, ticks = 15) => {
        await q.step(label, async () => { if (q.dialogOpen()) await closeDlg(); return q.useOnLoc(item, loc(l)); }, done, ticks, 4);
        await closeDlg();
    };
    const invOp = (id: number, re: RegExp) => {
        const it: any = q.inv().find((i: any) => i.id === id);
        const n = (it?.optionsWithIndex ?? []).find((o: any) => re.test(o.text))?.opIndex ?? 1;
        return q.s.direct({ type: 'useInventoryItem', slot: it?.slot ?? 0, optionIndex: n, reason: 'SDK' });
    };
    const enter = async (label: string, d: Door) => {
        if (q.near(d.in.x, d.in.z, 2)) return;
        await q.walk(`${label} door`, [...(d.via ? [{ x: d.via.x, z: d.via.z, tol: 2 }] : []), { x: d.out.x, z: d.out.z, tol: 0 }]);
        await q.openDoor(`${label} door`, d.x, d.z);
        await q.walk(`${label} in`, [{ x: d.in.x, z: d.in.z, tol: 1 }]);
    };
    const talk = async (label: string, who: Who, pats: RegExp[], ok: () => boolean, maxTicks = 120) => {
        await closeDlg();
        const d = (NPC[who] as any).door as Door | undefined;
        if (d) await enter(label, d);
        await q.talk(label, NPC[who].re, pats, ok, NPC[who].at, maxTicks);
        await closeDlg();
    };
    const MERCHANT = /merchant's trial/i;
    const BECOME = /becoming a fremennik/i;
    const YES = /^yes\.?$/i;
    const merchant = (label: string, who: Who, ok: () => boolean) => talk(`m ${label}`, who, [MERCHANT, YES], ok);
    const got = (id: number) => () => q.has(id);

    q.blockDoor(0, LOC.door1.x, LOC.door1.z);
    q.blockDoor(0, LOC.door2.x, LOC.door2.z);

    let questDone = false;
    const t0Sub = q.T();
    const off = q.s.onTick(() => {
        if ((q.st()?.gameMessages ?? []).some((m: any) => m.tick >= t0Sub && /quest complete|completed the\s+trials/i.test(m.text))) questDone = true;
    });

    try {
        if (lv() === 1 && q.near(LOC.warriorDown.x, LOC.warriorDown.z, 6)) {
            await closeDlg();
            await op('balcony down', LOC.warriorDown, /climb-down/i, () => lv() === 0, 10);
        }
        if (resumeAt === undefined || resumeAt === 'not_started' || resumeAt === 'started') {
            await talk('brundt start', 'brundt', [/do you have any quests/i, /yes, i am interested/i, /i want to become a fremennik/i], () => q.sawText(/where and how do i start/i));
        await talk('manni start', 'manni', [YES], () => q.sawText(/set them up, and i'll knock them back/i));
        await talk('sigli start', 'sigli', [/what's a draugen/i, YES], got(ID.talismanUn));
        await talk('swensen start', 'swensen', [YES], () => q.sawText(/sure, it sounds simple enough/i));
        await op('maze ladder', LOC.mazeTop, /climb/i, () => z() > 9000, 15);
        for (let i = 0; i < PORTALS.length; i++) {
            const p = PORTALS[i]!;
            const land = LANDS[i]!;
            const arrived = () => q.near(land.x, land.z, 2);
            for (let k = 0; k < 4 && !arrived(); k++) {
                await q.guard(`portal ${i + 1}`);
                await q.opLoc(loc(p), 1);
                await q.waitUntil(arrived, 20);
            }
            await waitTicks(q.s, 2);
            if (!arrived()) await q.fail(`portal ${i + 1}`);
        }
        await q.step('maze exit', () => q.opLoc(loc(LOC.mazeExit), 1), () => z() < 4000, 15, 4);
        await q.waitUntil(() => q.sawText(/finished my maze/i), 6);
        await closeDlg();

        await talk('olaf start', 'olaf', [YES], () => q.sawText(/i'll have your vote in no time/i));
        await talk('thorvald start', 'thorvald', [YES], () => q.sawText(/what combat's all about/i));
        await q.walk('to tree', [{ x: LOC.tree.x, z: LOC.tree.z - 1, tol: 2 }]);
        await op('tree', LOC.tree, /cut/i, got(ID.branch), 12);
        await useItem('lyre', ID.knife, ID.branch, got(ID.lyreUnstrung));
        await talk('lalli 1', 'lalli', [/other human/i], () => q.sawText(/human call itself askeladden/i));
        await talk('askeladden rock', 'askel', [BECOME], got(ID.rock));

        await talk('sigmund start', 'sigmund', [YES], () => q.sawText(/where to start looking for this flower/i));
        await merchant('sailor', 'sailor', () => q.sawText(/musical bone in my entire body/i));
        await merchant('olaf', 'olaf', () => q.sawText(/sturdy boots to replace/i));
        await merchant('yrsa', 'yrsa', () => q.sawText(/sturdy boots for olaf/i));
        await merchant('brundt', 'brundt', () => q.sawText(/let the entire tribe know/i));
        await merchant('sigli', 'sigli', () => q.sawText(/custom bowstring, balanced/i));
        await merchant('skulgrimen', 'skul', () => q.sawText(/this fish is unique/i));
        await merchant('fisherman', 'fisherman', () => q.sawText(/secret map of the/i));
        await merchant('swensen', 'swensen', () => q.sawText(/no less than a weather forecast/i));
        await merchant('peer', 'peer', () => q.sawText(/require a bodyguard/i));
        await merchant('thorvald', 'thorvald', () => q.sawText(/give up their champions/i));
        await merchant('manni', 'manni', () => q.sawText(/she might change her mind/i));
        await merchant('thora', 'thora', () => q.sawText(/nothing but a pest/i));
        await merchant('askeladden', 'askel', got(ID.note2));
        await merchant('thora cocktail', 'thora', got(ID.cocktail));
        await merchant('manni token', 'manni', got(ID.token));
        await merchant('thorvald note', 'thorvald', got(ID.note3));
        await merchant('peer forecast', 'peer', got(ID.forecast));
        await merchant('swensen map', 'swensen', got(ID.fishMap));
        await merchant('fisherman fish', 'fisherman', got(ID.fish));
        await merchant('skulgrimen string', 'skul', got(ID.bowstringVik));
        await merchant('sigli map', 'sigli', got(ID.huntMap));
        await merchant('brundt note', 'brundt', got(ID.note1));
        await merchant('yrsa boots', 'yrsa', got(ID.boots));
        await merchant('olaf song', 'olaf', got(ID.song));
        await merchant('sailor flower', 'sailor', got(ID.flower));
        await talk('sigmund vote', 'sigmund', [], () => !q.has(ID.flower));

        await q.walk('to cauldron', [{ x: LOC.cauldron.x - 1, z: LOC.cauldron.z, tol: 2 }]);
        for (const id of [ID.rock, ID.cabbage, ID.potato, ID.onion]) {
            await useLoc(`stew ${id}`, id, LOC.cauldron, () => !q.has(id));
        }
        await talk('lalli fleece', 'lalli', [], got(ID.fleece));
        await talk('salesman keg', 'salesman', [/fremennik trials/i, YES], got(ID.kegLow), 200);
        await enter('wheel house', { out: { x: 2717, z: 3472 }, x: 2716, z: 3472, in: { x: 2715, z: 3471 } });
        await op('wheel ladder', { id: 1747, x: 2715, z: 3470 }, /climb-up/i, () => lv() === 1, 10);
        await useLoc('spin', ID.fleece, LOC.wheel, got(ID.wool), 12);
        await useItem('string lyre', ID.wool, ID.lyreUnstrung, got(ID.lyreStrung));
        await op('wheel ladder down', { id: 1746, x: 2715, z: 3470 }, /climb-down/i, () => lv() === 0, 10);
        await q.openDoor('wheel house door', 2716, 3472);
        await q.step('workman', async () => {
            const n = q.npc(NPC.workman.re);
            if (!n) return q.walk('to workman', [{ x: NPC.workman.at.x, z: NPC.workman.at.z + 1, tol: 3 }]);
            return q.useOnNpc(ID.beer, n);
        }, got(ID.cracker), 20, 4);
        await closeDlg();
        await q.walk('to altar', [{ x: LOC.altar.x, z: LOC.altar.z + 1, tol: 1 }]);
        await useLoc('altar', ID.rawShark, LOC.altar, got(ID.lyreEnchanted));

        // Draugen hunt
        await closeDlg();
        await q.strengthStyle('draugen');
        const dr = () => (q.st()?.nearbyNpcs ?? []).find((n: any) => n.id === DRAUGEN);
        const draugenT0 = q.T();
        let hop = [14, 14], prev: [number, number] | undefined, stuck = 0, locateSteps = 0, spawns = 0;
        while (!q.has(ID.talisman) && locateSteps < VIKING_LOCATE_STEPS && spawns < VIKING_DRAUGEN_SPAWNS && q.T() - draugenT0 < VIKING_DRAUGEN_PHASE_TICKS) {
            await q.guard('draugen');
            await closeDlg();
            const d = dr();
            if (d) {
                spawns++;
                let fightTicks = 0, lastDrIdx = -1, lastAtk = -99;
                while (!q.has(ID.talisman) && fightTicks < VIKING_DRAUGEN_FIGHT_TICKS) {
                    await q.guard('draugen fight');
                    const cur = dr();
                    if (!cur) break;
                    const inCombat = isPlayerTargetingNpc(q.st(), cur.index);
                    if (shouldAttackDraugen(cur.index, q.T(), lastDrIdx, lastAtk, inCombat)) {
                        lastDrIdx = cur.index; lastAtk = q.T();
                        await q.attack(cur);
                    }
                    await waitTicks(q.s, 1);
                    fightTicks++;
                }
                if (!q.has(ID.talisman) && !dr()) { hop = [14, 14]; prev = undefined; stuck = 0; }
                continue;
            }
            locateSteps++;
            const moved0 = msgs(/moved elsewhere/i);
            const m0 = msgs(/talisman guides you|draugen is here|moved elsewhere/i);
            await invOp(ID.talismanUn, /locate/i);
            await q.waitUntil(() => msgs(/talisman guides you|draugen is here|moved elsewhere/i) > m0 || !!dr(), 4);
            await waitTicks(q.s, 1);
            const m = (q.st()?.gameMessages ?? []).filter((g: any) => g.type === 0).map((g: any) => g.text).reverse().find((t: string) => /talisman guides you|draugen is here/i.test(t)) ?? '';
            if (/draugen is here/i.test(m) || dr()) { await q.waitUntil(() => !!dr(), 5); continue; }
            if (msgs(/moved elsewhere/i) > moved0) { hop = [14, 14]; prev = undefined; }
            const g = m.match(/guides you ([a-z-]+)/i)?.[1]?.toLowerCase();
            const v = g ? DIRS[g] : undefined;
            if (!v) { await waitTicks(q.s, 2); continue; }
            hop = hop.map((h, a) => { const s = (prev?.[a] ?? 0) * v[a]!; return v[a] === 0 ? 2 : s < 0 ? Math.max(2, h >> 1) : s > 0 ? Math.min(14, h * 2) : h; });
            prev = v;
            const hx = x() + v[0] * hop[0]!, hz = z() + v[1] * hop[1]!, from0 = `${x()},${z()}`;
            await q.s.direct({ type: 'walkTo', x: hx, z: hz, running: true, reason: 'SDK' });
            let still = 0, at0 = '';
            await q.waitUntil(() => { const at = `${x()},${z()}`; still = at === at0 ? still + 1 : 0; at0 = at; return q.near(hx, hz, 1) || still >= 3 || !!dr(); }, 30);
            stuck = `${x()},${z()}` === from0 ? stuck + 1 : 0;
            if (stuck >= 2 && !dr()) { await q.walk('draugen open ground', [{ x: 2660, z: 3620, tol: 4 }]); stuck = 0; hop = [14, 14]; prev = undefined; }
        }
        if (!q.has(ID.talisman)) await q.fail('draugen');
        await talk('sigli vote', 'sigli', [], () => !q.has(ID.talisman));

        await q.walk('to pipe', [{ x: LOC.pipe.x + 1, z: LOC.pipe.z, tol: 1 }]);
        await useItem('light cracker', ID.tinderbox, ID.cracker, got(ID.crackerLit));
        await op('pipe', LOC.pipe, /put/i, () => !q.has(ID.crackerLit), 12);
        await closeDlg();
        }
        if (resumeAt !== 'olaf' && resumeAt !== 'peer' && resumeAt !== 'koschei' && resumeAt !== 'brundt') {
        const kegGuard = createOwnKillLootGuard();
        await q.walk('to keg', [{ x: 2660, z: 3675, tol: 1 }]);
        for (let attempt = 0; attempt < 5 && !q.has(ID.keg); attempt++) {
            const picked = await pickupSafeGroundItem(q, kegGuard, [ID.keg], {
                extraAllowlist: [{ id: ID.keg, x: 2660, z: 3676, level: 0 }],
                allowUnreachable: true,
                timeoutTicks: 10,
            });
            if (!picked && !q.has(ID.keg)) await waitTicks(q.s, 4);
        }
        if (!q.has(ID.keg)) await q.fail('take keg');
        await useItem('swap keg', ID.keg, ID.kegLow, () => !q.has(ID.kegLow), 8);
        await talk('manni contest', 'manni', [YES], () => q.sawText(/mighty fine drinking legs|you can probably outdrink me/i), 160);
        }

        if (resumeAt !== 'peer' && resumeAt !== 'koschei' && resumeAt !== 'brundt') {
        await q.walk('to backstage', [{ x: LOC.backstage.x, z: LOC.backstage.z, tol: 0 }]);
        await op('backstage door', LOC.backstage, /open/i, () => x() < LOC.backstage.x, 10);
        await closeDlg();
        await q.walk('to stage', [{ x: 2660, z: 3683, tol: 1 }]);
        await q.step('play', () => invOp(ID.lyreEnchanted, /play/i), () => msgs(/completed the bard's trial/i) > 0, 40, 3);
        await closeDlg();
        await q.walk('to backstage out', [{ x: LOC.backstage.x - 1, z: LOC.backstage.z, tol: 0 }]);
        await op('backstage door out', LOC.backstage, /open/i, () => x() >= LOC.backstage.x, 10);
        await closeDlg();
        }

        if (resumeAt !== 'koschei' && resumeAt !== 'brundt') {
        // Peer (banks everything)
        for (let i = 0; i < 4 && q.hp() < 80; i++) {
            const foodId = VIKING_FOOD_IDS.find(id => q.has(id));
            if (!foodId) break;
            await q.s.direct({ type: 'useInventoryItem', slot: q.slot(foodId)!, optionIndex: 1, reason: 'SDK' });
            await waitTicks(q.s, 3);
        }
        await talk('peer start', 'peer', [BECOME, YES], () => q.inv().length === 0 && !(q.st()?.equipment ?? []).some((e: any) => e?.id > 0));
        await q.walk('to seer door', [{ x: LOC.door1.x, z: LOC.door1.z, tol: 0 }]);
        const btn = (n: number) => q.s.direct({ type: 'clickComponent', componentId: componentId(`combolockdoor:com_${n}`), reason: 'SDK' });
        for (let k = 0; k < 3 && msgs(/solved the riddle/i) === 0; k++) {
            await q.guard('riddle');
            await q.opLoc(loc(LOC.door1), 1);
            await q.waitUntil(() => q.dialogOpen(), 10);
            await q.converse([/read the riddle/i], () => !q.dialogOpen() && q.sawText(/what am i/i), 30);
            await waitTicks(q.s, 2);
            const r = RIDDLES.find(([re]) => q.sawText(re));
            if (!r) continue;
            for (let lock = 0; lock < 4; lock++) {
                const t = r[1][lock]!;
                const up = t <= 13;
                for (let i = 0; i < (up ? t : 26 - t); i++) { await btn(47 + lock * 2 + (up ? 1 : 0)); await waitTicks(q.s, 1); }
            }
            await btn(57);
            await q.waitUntil(() => msgs(/solved the riddle|failed to solve/i) > 0, 4);
        }
        if (msgs(/solved the riddle/i) === 0) await q.fail('riddle');
        await op('seer door in', LOC.door1, /open/i, () => z() <= 3666, 10);
        await op('seer ladder up', LOC.upLadder, /climb/i, () => lv() === 2, 10);
        await op('unicorn', LOC.unicorn, /study/i, got(ID.redCoin), 10);
        await op('bull', LOC.bull, /study/i, got(ID.plainCoin), 10);
        await op('bookcase', LOC.bookcase, /search/i, got(ID.herring), 10);
        await useLoc('herring', ID.herring, LOC.range, got(ID.splat));
        await useItem('red coin', ID.splat, ID.plainCoin, () => q.cnt(ID.redCoin) >= 2);
        await op('chest open', LOC.chest, /open/i, () => !!q.findLoc((l: any) => l.x === LOC.chest.x && l.z === LOC.chest.z && /search/i.test((l.options ?? []).join(' '))), 10);
        await op('chest search', LOC.chest, /search/i, got(ID.jug0), 10);
        await op('cupboard open', LOC.cupboard, /open/i, () => !!q.findLoc((l: any) => l.x === LOC.cupboard.x && l.z === LOC.cupboard.z && /search/i.test((l.options ?? []).join(' '))), 10);
        await op('cupboard search', LOC.cupboard, /search/i, got(ID.bucket0), 10);
        await useLoc('fill bucket', ID.bucket0, LOC.tap, got(ID.bucket5));
        await useItem('bucket to jug', ID.bucket5, ID.jug0, got(ID.bucket2));
        await useLoc('empty jug', ID.jug3, LOC.drain, got(ID.jug0));
        await useItem('bucket to jug 2', ID.bucket2, ID.jug0, got(ID.jug2));
        await useLoc('fill bucket 2', ID.bucket0, LOC.tap, got(ID.bucket5));
        await useItem('bucket to jug 3', ID.bucket5, ID.jug2, got(ID.bucket4));
        await useLoc('scales', ID.bucket4, LOC.scales, got(ID.vase));
        await useLoc('fill vase', ID.vase, LOC.tap, got(ID.vaseWater));
        await op('trapdoor open', LOC.trapdoor, /open/i, () => !!q.findLoc((l: any) => l.x === LOC.trapdoor.x && l.z === LOC.trapdoor.z && /climb/i.test((l.options ?? []).join(' '))), 10);
        await op('trapdoor down', LOC.trapdoor, /climb/i, () => lv() === 0, 10);
        await useLoc('mural 1', ID.redCoin, LOC.mural, () => q.cnt(ID.redCoin) <= 1);
        await useLoc('mural 2', ID.redCoin, LOC.mural, got(ID.lid));
        await op('seer ladder up 2', LOC.downLadder, /climb/i, () => lv() === 2, 10);
        await useItem('lid', ID.lid, ID.vaseWater, got(ID.vaseLidWater));
        await useLoc('freeze', ID.vaseLidWater, LOC.frozen, got(ID.keyIce));
        await useLoc('thaw', ID.keyIce, LOC.range, got(ID.vikKey));
        await op('trapdoor open 2', LOC.trapdoor, /open|climb/i, () => lv() === 0 || !!q.findLoc((l: any) => l.x === LOC.trapdoor.x && l.z === LOC.trapdoor.z && /climb/i.test((l.options ?? []).join(' '))), 10);
        if (lv() !== 0) await op('trapdoor down 2', LOC.trapdoor, /climb/i, () => lv() === 0, 10);
        await q.walk('to seer door 2', [{ x: LOC.door2.x, z: LOC.door2.z - 1, tol: 0 }]);
        await useLoc('seer door out', ID.vikKey, LOC.door2, () => z() >= LOC.door2.z, 10);
        await closeDlg();
        }
        if (stopBeforeKoschei) return;

        if (resumeAt !== 'brundt') {
            await runKoscheiOnly(q, setPrayer, beforeKoschei, setHpFloor);
        }

        await talk('brundt end', 'brundt', [], () => questDone, 60);
        await q.waitUntil(() => questDone, 10);
    } finally {
        off();
        q.planLowHp(false);
        setHpFloor?.(true);
    }
}

async function runKoscheiOnly(
    q: QuestCtx,
    setPrayer: (idx: number, on: boolean) => Promise<void>,
    beforeKoschei: () => void,
    setHpFloor?: (active: boolean) => void,
): Promise<void> {
    const z = () => q.pos()?.worldZ ?? 0;
    const lv = () => q.lvl();
    const closeDlg = async () => {
        if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 15);
    };
    const loc = (p: { id: number; x: number; z: number }) => q.findLoc(l => l.x === p.x && l.z === p.z && l.id === p.id) ?? p;
    const op = (label: string, p: { id: number; x: number; z: number }, re: RegExp, ok: () => boolean, ticks = 10) =>
        q.step(label, () => { const l = loc(p); return q.opLoc(l, q.opIndex(l, re)); }, ok, ticks, 4);
    const LOC = {
        warriorLadder: { id: 4187, x: 2667, z: 3694 },
        warriorDown: { id: 4189, x: 2667, z: 3694 },
    };
    const KOSCHEI = [1290, 1291, 1292, 1293];

    try {
        // Koschei (Forms 1-3 with Protect from Melee; Form 4 drains prayer & triggers safe fake death @viking_honour_death)
        beforeKoschei();
        if ((q.s.sdk.getSkill('Defence')?.baseLevel ?? 1) === 1) {
            await q.strengthStyle('koschei');
        }
        if (z() < 9000) {
            if (!q.near(2667, 3693, 60)) {
                await q.walk('to rellekka warrior', [{ x: 2659, z: 3666, tol: 4 }]);
            }
            await q.walk('to warrior ladder', [{ x: LOC.warriorLadder.x, z: LOC.warriorLadder.z - 1, tol: 1 }]);
            await op('warrior ladder', LOC.warriorLadder, /climb-down/i, () => z() > 9000, 12);
        }
        const koscheiFlicker = createPrayerFlicker(14);
        const ko = () => (q.st()?.nearbyNpcs ?? []).find((n: any) => KOSCHEI.includes(n.id));
        const t1 = q.T();
        let lastId = 0, lastHit = -99, blind = false, gone = 0, tries = 0;
        // Only disable hpFloor right when Koschei Form 4 (1293) spawns so Forms 1-3 & later quests remain protected
        let hpFloorPausedForForm4 = false;
        while (z() > 9000 && q.T() - t1 < 18000) {
            await q.guard('koschei');
            await closeDlg();
            const n = ko();
            if (n && n.id === 1293 && !hpFloorPausedForForm4) {
                hpFloorPausedForForm4 = true;
                setHpFloor?.(false);
            }
            await koscheiFlicker.tick(q, !!n && n.id !== 1293 && (q.st()?.prayers?.prayerPoints ?? 0) > 0);
            if (!n) {
                if (lastId !== 0 && ++gone > 30 && tries < 8) {
                    tries++; gone = 0; lastId = 0; blind = false; lastHit = -99;
                    const up = () => q.findLoc((l: any) => /ladder/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text)));
                    if (!up()) await q.walk('to arena ladder', [{ x: 2671, z: 10098, tol: 3 }]);
                    await q.step('arena ladder up', () => { const l = up(); return l ? q.opLoc(l, q.opIndex(l, /climb-up/i)) : waitTicks(q.s, 1); }, () => z() < 9000, 15, 4);
                    await q.walk('to warrior ladder again', [{ x: LOC.warriorLadder.x, z: LOC.warriorLadder.z - 1, tol: 1 }]);
                    await op('warrior ladder again', LOC.warriorLadder, /climb-down/i, () => z() > 9000, 12);
                    await koscheiFlicker.tick(q, true);
                }
                await waitTicks(q.s, 1);
                continue;
            }
            if (n.id === 1293) q.planLowHp(true);
            gone = 0;
            const live = (n as any).hp !== 0;
            if (n.id !== lastId || q.T() - lastHit >= 6 || (blind && live)) {
                blind = !live;
                lastId = n.id; lastHit = q.T();
                await maybeTriggerWeaponSpecial(q);
                await q.attack(n);
            }
            await waitTicks(q.s, 1);
        }
        await koscheiFlicker.tick(q, false);
        if (z() > 9000) await q.fail('koschei');
        await waitTicks(q.s, 4);
        q.planLowHp(false);
        await closeDlg();
        if (lv() === 1) await op('balcony down', LOC.warriorDown, /climb-down/i, () => lv() === 0, 10);
    } finally {
        q.planLowHp(false);
        setHpFloor?.(true);
    }
}

async function runMiscellania(q: QuestCtx): Promise<void> {
    const KING = { x: 2501, z: 3859 };
    const ASTRID = { x: 2502, z: 3868 };
    const BRAND = { x: 2502, z: 3852 };
    const GHRIM = { x: 2499, z: 3857 };
    const DOOR_S = { x: 2506, z: 3857 };
    const DOOR_N = { x: 2506, z: 3863 };
    const STAIRS_N = { id: 1742, x: 2505, z: 3871 };
    const STAIRS_S = { id: 1742, x: 2505, z: 3848 };
    const SIGRID = { x: 2612, z: 3877 };
    const SIG_STAIRS = { id: 1738, x: 2613, z: 3867 };
    const SIG_DOOR = { x: 2615, z: 3870 };
    const DERRIK = { x: 2551, z: 3897 };
    const HERBS = [4677, 4678, 4679];
    const EMOTE = { dance: 'controls:com_18', kiss: 'controls:com_45' };
    const NEED = 64;

    let questDone = false;
    const t0Sub = q.T();
    const seen = new Set<string>();
    let weeded = 0;
    const off = q.s.onTick(() => {
        if ((q.st()?.gameMessages ?? []).some((m: any) => m.tick >= t0Sub && /quest complete/i.test(m.text))) questDone = true;
        for (const m of (q.st()?.gameMessages ?? [])) {
            if (m.type !== 0 || m.tick < t0Sub || !/weed some herbs/i.test(m.text)) continue;
            const k = `${m.tick}:${m.text}`;
            if (!seen.has(k)) { seen.add(k); weeded++; }
        }
    });

    try {
        const z = () => q.pos()?.worldZ ?? 0;
        const lv = () => q.lvl();
        const closeDlg = async () => { if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 20); };
        const stairs = (l: { id: number; x: number; z: number }) =>
            q.findLoc((k: any) => Math.abs(k.x - l.x) <= 1 && Math.abs(k.z - l.z) <= 1 && /stair/i.test(k.name)) ?? l;
        const climb = async (label: string, l: { id: number; x: number; z: number }, re: RegExp, toLevel: number) => {
            await q.climb(label, () => stairs(l), re, () => lv() === toLevel, 5);
            await waitTicks(q.s, 1);
        };
        const inRoom = () => lv() === 1 && z() >= 3857 && z() <= 3863;
        const pass = async (label: string, d: { x: number; z: number }, side: () => boolean) => {
            const inner = d.z;
            const outer = d.z === DOOR_N.z ? d.z + 1 : d.z - 1;
            await q.walk(`${label} approach`, [{ x: d.x, z: inRoom() ? inner : outer, tol: 0 }]);
            await q.step(label, async () => { await closeDlg(); const l = q.locAt(d.x, d.z); return l ? q.opLoc(l, q.opIndex(l, /open/i)) : waitTicks(q.s, 1); }, side, 8, 6);
        };
        const throne = async () => {
            await up();
            if (inRoom()) return;
            if (z() >= 3864) await pass('throne door n', DOOR_N, inRoom);
            else await pass('throne door s', DOOR_S, inRoom);
        };
        const leave = async (north: boolean) => {
            if (!inRoom()) return;
            if (north) await pass('out door n', DOOR_N, () => z() >= 3864);
            else await pass('out door s', DOOR_S, () => z() <= 3856);
        };
        const down = async () => {
            if (lv() === 0) return;
            await leave(true);
            await q.walk('to stairs n', [{ x: STAIRS_N.x - 1, z: STAIRS_N.z, tol: 1 }]);
            await climb('stairs down', STAIRS_N, /climb-down/i, 0);
        };
        const up = async () => {
            if (lv() === 1) return;
            await q.walk('to stairs n', [{ x: STAIRS_N.x - 1, z: STAIRS_N.z, tol: 1 }]);
            await climb('stairs up', STAIRS_N, /climb-up/i, 1);
        };
        const king = async (label: string, pats: RegExp[], ok: () => boolean) => {
            await throne();
            await q.talk(label, /king vargas/i, pats, ok, KING, 120);
            await closeDlg();
        };
        const sigrid = async (label: string, pats: RegExp[], ok: () => boolean) => {
            await down();
            await q.walk('to etceteria', [{ x: 2560, z: 3870, tol: 3 }, { x: 2590, z: 3878, tol: 3 }, { x: SIG_STAIRS.x - 1, z: SIG_STAIRS.z, tol: 1 }]);
            await climb('sigrid stairs up', SIG_STAIRS, /climb-up/i, 1);
            await q.walk('sigrid door', [{ ...SIG_DOOR, tol: 0 }]);
            await q.openDoor('sigrid door', SIG_DOOR.x, SIG_DOOR.z);
            await q.walk('sigrid room', [{ x: SIG_DOOR.x, z: SIG_DOOR.z + 1, tol: 0 }]);
            await q.talk(label, /queen sigrid/i, pats, ok, SIGRID, 120);
            await closeDlg();
            await q.walk('sigrid door out', [{ x: SIG_DOOR.x, z: SIG_DOOR.z + 1, tol: 0 }]);
            await q.openDoor('sigrid door out', SIG_DOOR.x, SIG_DOOR.z);
            await q.walk('sigrid landing', [{ ...SIG_DOOR, tol: 0 }]);
            await climb('sigrid stairs down', { id: 1740, x: 2614, z: 3867 }, /climb-down/i, 0);
        };
        const emote = async (label: string, comp: string, reply: RegExp) => {
            await q.walk(`${label} spot`, [{ x: 2501, z: 3868, tol: 1 }]);
            await q.step(label, async () => { await closeDlg(); return q.s.direct({ type: 'clickComponent', componentId: componentId(comp), reason: 'SDK' }); }, () => q.sawText(reply), 6, 4);
            await closeDlg();
        };
        const give = async (label: string, item: number, reply: RegExp) => {
            await q.step(label, async () => { await closeDlg(); const n = q.npc(/princess astrid/i); return n ? q.useOnNpc(item, n) : q.walk('astrid', [{ ...ASTRID, tol: 2 }]); },
                () => q.dialogOpen() || !q.has(item), 10, 4);
            await q.converse([/^yes$/i], () => !q.has(item) && q.sawText(reply) && !q.dialogOpen(), 30);
            if (q.has(item)) await q.fail(label);
            await closeDlg();
        };
        const astrid = async (label: string, pats: RegExp[], ok: () => boolean) => {
            await q.talk(label, /princess astrid/i, pats, ok, ASTRID, 80);
            await closeDlg();
        };
        const astridSet = async (n: number, pats: RegExp[], replies: RegExp[], end?: RegExp) => {
            for (const r of replies) await astrid(`astrid ${n} ${r.source}`, pats, () => q.sawText(r));
            if (end) await astrid(`astrid ${n} end`, pats, () => q.sawText(end));
        };

        await up();
        await q.walk('to throne door', [{ x: DOOR_N.x, z: DOOR_N.z + 1, tol: 0 }]);
        for (let i = 0; i < 4 && !q.sawText(/then you may pass/i); i++) {
            await q.guard('door guard');
            const d = q.locAt(DOOR_N.x, DOOR_N.z);
            if (d) await q.opLoc(d, q.opIndex(d, /open/i));
            await q.waitUntil(() => q.dialogOpen(), 10);
            await q.converse([], () => q.sawText(/then you may pass/i) && !q.dialogOpen(), 60);
        }
        await throne();
        await king('king 1', [/if i may be so bold/i], () => q.sawText(/convince my daughter/i));
        await leave(true);
        await q.walk('to astrid', [{ ...ASTRID, tol: 2 }]);
        await astrid('astrid start', [], () => q.sawText(/if you impress me enough/i));
        await give('flowers', ID.flowers, /they're lovely/i);
        await emote('dance', EMOTE.dance, /you dance well/i);
        await astridSet(1, [/archery is a noble art/i, /^hahahaha!?$/i, /he's been very helpful/i],
            [/glad you agree/i, /wouldn't hit you as well/i, /wise decision/i], /call me 'princess'/i);
        await give('bow', ID.shortbow, /it's lovely/i);
        await astridSet(2, [/quite fond of it myself/i, /sounds like a good idea/i, /what happened next/i],
            [/shares my interests/i, /that sounds like a good idea/i, /neither of us have an army/i], /onto the shortlist/i);
        await emote('kiss', EMOTE.kiss, /you flatter me/i);
        await astridSet(3, [/what a great bard he makes/i, /much opportunity to/i, /lovely little country/i],
            [/quite the bard, he is/i, /take me with you sometime/i, /glad you like it/i]);
        await give('ring', ID.goldRing, /thought you'd never ask/i);
        await down();

        await q.walk('to herbs', [{ x: 2527, z: 3852, tol: 1 }]);
        const t1 = q.T();
        let target = -1, idle = 0, lastCount = weeded;
        while (weeded < NEED && q.T() - t1 < 1200) {
            await q.guard('weeding');
            if (q.dialogOpen()) { await closeDlg(); continue; }
            if (weeded !== lastCount) { lastCount = weeded; target = -1; idle = 0; }
            const herb = q.findLoc((l: any) => HERBS.includes(l.id) && l.distance <= 12 && l.reachable !== false);
            if (!herb) { await q.walk('herbs', [{ x: 2527, z: 3851, tol: 2 }]); continue; }
            if (target === -1 || ++idle > 12) {
                idle = 0; target = herb.id;
                await q.opLoc(herb, q.opIndex(herb, /weed|clear|pick/i));
            }
            await waitTicks(q.s, 1);
        }
        if (weeded < NEED) await q.fail('weeding');

        await sigrid('sigrid 1', [], () => q.sawText(/officially recognise etceteria/i));
        await king('king 2', [], () => q.sawText(/better anthems/i));
        await sigrid('sigrid 2', [], () => q.sawText(/find a bard/i));
        await q.walk('to stairs s', [{ x: STAIRS_S.x - 1, z: STAIRS_S.z, tol: 1 }]);
        await climb('stairs s up', STAIRS_S, /climb-up/i, 1);
        await q.walk('brand landing', [{ x: 2506, z: 3851, tol: 0 }]);
        await q.openDoor('brand landing door', 2506, 3851);
        await q.walk('brand corridor', [{ x: 2505, z: 3853, tol: 0 }]);
        await q.openDoor('brand door', 2504, 3853);
        await q.walk('brand room', [{ x: 2504, z: 3853, tol: 0 }]);
        await q.talk('brand', /prince brand/i, [], () => q.has(ID.anthemBad) && q.sawText(/don't mention it/i), BRAND, 120);
        await closeDlg();
        await q.walk('brand door out', [{ x: 2504, z: 3853, tol: 0 }]);
        await q.openDoor('brand door out', 2504, 3853);
        await q.walk('brand corridor out', [{ x: 2505, z: 3853, tol: 0 }]);
        await throne();
        await q.talk('ghrim', /advisor ghrim/i, [/what am i meant to be doing/i], () => q.has(ID.anthemGood) && q.sawText(/negotiating peace/i), GHRIM, 120);
        await closeDlg();
        await sigrid('sigrid 3', [], () => q.has(ID.treaty));
        await king('king 3', [], () => !q.has(ID.treaty) && q.sawText(/pen large enough/i));
        await down();
        await q.walk('to derrik', [{ x: DERRIK.x, z: DERRIK.z - 2, tol: 2 }]);
        await q.talk('derrik', /derrik/i, [/slightly strange request/i], () => q.has(ID.nib), DERRIK, 80);
        await closeDlg();
        await q.step('pen', async () => { await closeDlg(); return q.useOnItem(ID.nib, ID.logs); }, () => q.has(ID.pen), 6, 4);
        await king('king 4', [], () => questDone);
        await q.waitUntil(() => questDone, 10);
        await down();
    } finally {
        off();
    }
}

async function runHorror(q: QuestCtx, horrorStage?: string): Promise<void> {
    const LARRISSA = { x: 2508, z: 3635 };
    const GUNNJORN = { x: 2540, z: 3548 };
    const PIPE = { id: 2287, x: 2552, z: 3559 };
    const DOOR = { id: 4577, x: 2509, z: 3636 };
    const BRIDGE_L = { id: 4615, x: 2596, z: 3608 };
    const BRIDGE_R = { id: 4616, x: 2598, z: 3608 };
    const SOUTH: Array<[number, number, number, (x: number, z: number) => boolean]> = [
        [4559, 2514, 3619, (_x, z) => z <= 3616], [4557, 2514, 3615, (x, z) => z <= 3612 && x >= 2514],
        [4555, 2516, 3611, (x) => x >= 2518], [4553, 2522, 3602, (_x, z) => z <= 3599], [4551, 2522, 3597, (_x, z) => z <= 3594],
    ];
    const NORTH: Array<[number, number, number, (x: number, z: number) => boolean]> = [
        [4550, 2522, 3595, (_x, z) => z >= 3598], [4552, 2522, 3600, (_x, z) => z >= 3603], [4554, 2518, 3611, (x) => x <= 2515],
        [4556, 2514, 3613, (_x, z) => z >= 3616], [4558, 2514, 3617, (_x, z) => z >= 3620],
    ];
    const STAIRS_BASE = { id: 4568, x: 2442, z: 4600 };
    const STAIRS_MID = { id: 4569, x: 2442, z: 4600 };
    const STAIRS_TOP = { id: 4570, x: 2506, z: 3641 };
    const COG = { id: 4588, x: 2443, z: 4599 };
    const LADDER = { id: 4383, x: 2445, z: 4604 };
    const WALL_MID = { id: 4543, x: 2514, z: 4627 };
    const WALL_OPEN = { id: 4545, x: 2516, z: 4627 };
    const LADDER2 = { id: 4485, x: 2515, z: 4630 };
    const JOSSIK = { x: 2518, z: 4633 };
    const NPC = { junior: 1347, air: 1351, water: 1352, fire: 1353, earth: 1354, ranged: 1355, melee: 1356 };
    const WAVE_SPELL: Record<number, string> = {
        [NPC.air]: 'magic:wind_wave',
        [NPC.water]: 'magic:water_wave',
        [NPC.earth]: 'magic:earth_wave',
        [NPC.fire]: 'magic:fire_wave',
    };
    const BLAST_SPELL: Record<number, string> = {
        [NPC.air]: 'magic:wind_blast',
        [NPC.water]: 'magic:water_blast',
        [NPC.earth]: 'magic:earth_blast',
        [NPC.fire]: 'magic:fire_blast',
    };
    const STRIKE_SPELL: Record<number, string> = {
        [NPC.air]: 'magic:wind_strike',
        [NPC.water]: 'magic:water_strike',
        [NPC.earth]: 'magic:earth_strike',
        [NPC.fire]: 'magic:fire_strike',
    };
    const hasStaff = (id: number) => q.has(id) || (q.st()?.equipment ?? []).some((e: any) => e?.id === id);
    const hasMagicRunes = (spellName: string): boolean => {
        const isWave = /wave/.test(spellName);
        const isBlast = /blast/.test(spellName);
        const airNeed = isWave ? 5 : isBlast ? 3 : 2;
        const castNeed = isWave ? q.cnt(ID.blood) >= 1 : isBlast ? q.cnt(ID.death) >= 1 : q.cnt(ID.mind) >= 1;
        if (!castNeed) return false;
        const elemNeed = isWave || isBlast ? 5 : 3;
        const hasAir = hasStaff(ID.staffOfAir) || q.cnt(ID.air) >= airNeed;
        if (/wind/.test(spellName)) return hasAir;
        if (!hasAir) return false;
        if (/water/.test(spellName)) return hasStaff(ID.staffOfWater) || q.cnt(ID.water) >= elemNeed;
        if (/earth/.test(spellName)) return q.cnt(ID.earth) >= elemNeed;
        if (/fire/.test(spellName)) return hasStaff(ID.staffOfFire) || q.cnt(ID.fire) >= elemNeed;
        return true;
    };
    const PROTECT_MISSILES = 13;
    const PROTECT_MELEE = 14;

    let questDone = false;
    const t0Sub = q.T();
    const off = q.s.onTick(() => {
        if ((q.st()?.gameMessages ?? []).some((m: any) => m.tick >= t0Sub && /quest complete/i.test(m.text))) questDone = true;
    });
    try {
        const x = () => q.pos()?.worldX ?? 0;
        const z = () => q.pos()?.worldZ ?? 0;
        const lvl = () => q.pos()?.level ?? 0;
        const closeDlg = async () => { if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 12); };
        const loc = (l: { id: number; x: number; z: number }) => q.findLoc((k: any) => k.id === l.id && k.x === l.x && k.z === l.z) ?? l;
        const msgSince = (re: RegExp, t0: number) => (q.st()?.gameMessages ?? []).some((m: any) => m.tick >= t0 && re.test(m.text));
        const jump = async (label: string, list: typeof SOUTH) => {
            const fellBack = list === SOUTH
                ? (_px: number, pz: number) => pz >= 3618
                : (_px: number, pz: number) => pz <= 3596;
            let idx = 0;
            for (let tries = 0; tries < 25 && idx < list.length; tries++) {
                await q.guard(`${label} ${idx}`);
                if (idx > 0 && fellBack(x(), z())) idx = 0;
                const [id, lx, lz, landed] = list[idx]!;
                const tJump = q.T();
                await q.opLoc(loc({ id, x: lx, z: lz }), 1);
                await q.waitUntil(() => landed(x(), z()) || msgSince(/tide sweeps you back|slip on the slimy/i, tJump), 10);
                await waitTicks(q.s, 1);
                if (landed(x(), z())) idx++;
                else if (fellBack(x(), z())) idx = 0;
            }
            if (idx < list.length) await q.fail(`jump ${label} step=${idx}`);
        };
        const useOn = async (label: string, item: number, l: { id: number; x: number; z: number }, ok: () => boolean) => {
            await q.step(label, () => q.useOnLoc(item, loc(l)), ok, 10, 3);
            await closeDlg();
        };
        const prayer = async (on: boolean, idx = PROTECT_MISSILES) => {
            const active = () => !!(q.st() as any)?.prayers?.activePrayers?.[idx];
            if (active() === on) return;
            await q.waitUntil(() => !q.dialogOpen(), 6);
            await q.step(`protect ${idx} ${on}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: idx, reason: 'SDK' }), () => active() === on, 6, 4);
        };
        let lastMotherSwapTick = -1;
        const swapMotherPrayer = () => {
            const st = q.st() as any;
            if ((st?.prayers?.prayerPoints ?? 0) <= 0 || q.dialogOpen()) return;
            const now = q.T();
            if (now === lastMotherSwapTick) return;
            lastMotherSwapTick = now;
            const nextIdx = st?.prayers?.activePrayers?.[PROTECT_MISSILES] ? PROTECT_MELEE : PROTECT_MISSILES;
            void q.s.direct({ type: 'togglePrayer', prayerIndex: nextIdx, reason: 'SDK mother 1t overhead swap' }).catch(() => {});
        };

        const skipToWall = horrorStage === 'wall' || horrorStage === 'cavern';
        if (!skipToWall) {
            await q.talk('larrissa', /^larrissa$/i, [/^with what/i, /but how can i help/i, /okay, i'll help/i, /i'll see what i can do/i], () => q.sawText(/thank you so much! i know my darling/i), LARRISSA, 60);
            await jump('rocks south', SOUTH);
            const gate = async (label: string, through: () => boolean) => {
                await q.step(label, () => { const g = q.findLoc((l: any) => l.x === 2545 && l.z === 3569) ?? { id: 2116, x: 2545, z: 3569 }; return q.opLoc(g, 1); }, through, 8, 5);
            };
            await q.walk('to outpost gate', [{ x: 2544, z: 3569, tol: 1 }]);
            await gate('gate out', () => (q.pos()?.worldX ?? 0) >= 2546);
            await q.dash('pipe stand', PIPE.x, PIPE.z + 2, 0, 16);
            await q.step('pipe in', () => q.opLoc(loc(PIPE), 1), () => z() <= PIPE.z - 1, 14, 4);
            await q.talk('gunnjorn', /^gunnjorn$/i, [], () => q.has(ID.horrorKey), GUNNJORN, 40);
            await q.walk('to pipe back', [{ x: PIPE.x, z: PIPE.z - 1, tol: 1 }]);
            await q.step('pipe out', () => q.opLoc(loc(PIPE), 1), () => z() >= PIPE.z + 2, 14, 4);
            await q.dash('gate yard', 2546, 3569, 1, 16);
            await gate('gate in', () => (q.pos()?.worldX ?? 9999) <= 2545);
            await q.walk('to rocks', [{ x: 2522, z: 3594, tol: 1 }]);
            await jump('rocks north', NORTH);

            await q.walk('to bridge', [{ x: BRIDGE_L.x - 1, z: BRIDGE_L.z, tol: 0 }]);
            await useOn('plank west', ID.plank, BRIDGE_L, () => q.cnt(ID.plank) === 1 || q.sawText(/half a makeshift walkway/i));
            await q.step('cross gap', () => q.opLoc(loc(BRIDGE_L), 1), () => x() >= 2599, 14, 6);
            await waitTicks(q.s, 1);
            await useOn('plank east', ID.plank, BRIDGE_R, () => !q.has(ID.plank) || q.sawText(/now made a makeshift walkway/i));
            await q.step('bridge back', () => q.opLoc(loc(BRIDGE_R), 1), () => x() <= 2595, 14, 6);

            await q.walk('to door', [{ x: DOOR.x, z: DOOR.z - 1, tol: 0 }]);
            await q.step('unlock door', () => q.opLoc(loc(DOOR), 1), () => !q.has(ID.horrorKey), 10, 3);
            await q.step('enter lighthouse', () => q.opLoc(loc(DOOR), 1), () => z() > 4500, 10, 4);

            await q.step('stairs up 1', () => q.opLoc(loc(STAIRS_BASE), 1), () => lvl() === 1, 6, 6);
            await q.step('stairs up 2', () => q.opLoc(loc(STAIRS_MID), 2), () => lvl() === 2, 6, 6);
            const t2 = q.s.tick();
            await useOn('tar', ID.swampTar, COG, () => !q.has(ID.swampTar));
            await useOn('light', ID.tinderbox, COG, () => msgSince(/light the torch|already lit/i, t2));
            await useOn('glass', ID.moltenGlass, COG, () => !q.has(ID.moltenGlass) && z() < 4000);
            await q.step('stairs down 1', () => q.opLoc(loc(STAIRS_TOP), 1), () => lvl() === 1 && z() > 4500, 6, 6);
            await q.step('stairs down 2', () => q.opLoc(loc(STAIRS_MID), 3), () => lvl() === 0, 6, 6);
        } else {
            if (z() < 4500) {
                await q.walk('to door resume', [{ x: DOOR.x, z: DOOR.z - 1, tol: 0 }]);
                await q.step('enter lighthouse resume', () => q.opLoc(loc(DOOR), 1), () => z() > 4500, 10, 4);
            }
        }
        if (lvl() === 0 && z() > 4500 && x() < 2480) {
            await q.step('basement ladder', () => q.opLoc(loc(LADDER), 1), () => lvl() === 1 && x() > 2500, 12, 4);
        }

        if (horrorStage !== 'cavern') {
            await q.walk('to wall', [{ x: WALL_MID.x, z: WALL_MID.z - 1, tol: 0 }]);
            for (const [name, id] of [['fire', ID.fire], ['water', ID.water], ['earth', ID.earth], ['air', ID.air], ['dagger', ID.bronzeDagger], ['arrow', ID.bronzeArrow]] as const) {
                const t3 = q.s.tick();
                const n0 = q.cnt(id);
                const placed = () => q.cnt(id) < n0 || msgSince(/no space to put/i, t3 + 1);
                for (let i = 0; i < 3 && !placed(); i++) {
                    await q.guard(`wall ${name}`);
                    await q.useOnLoc(id, loc(WALL_MID));
                    await q.converse([/yes/i], placed, 12);
                }
                if (!placed()) await q.fail(`wall ${name}`);
                await q.waitUntil(() => !q.dialogOpen(), 3);
            }
        }
        await q.walk('to open wall', [{ x: WALL_OPEN.x, z: WALL_OPEN.z - 1, tol: 0 }]);
        await q.step('open wall', () => q.opLoc(loc(WALL_OPEN), 1), () => z() >= WALL_OPEN.z, 10, 4);
        await q.step('cavern ladder', () => q.opLoc(loc(LADDER2), 1), () => lvl() === 0, 12, 4);

        const npcId = (ids: number[]) => (q.st()?.nearbyNpcs ?? []).find((n: any) => ids.includes(n.id));
        await q.talk('jossik', /^jossik$/i, [], () => q.sawText(/back any minute now/i), JOSSIK, 80);
        await q.waitUntil(() => !!npcId([NPC.junior, 1344, 1345, 1346]), 12);
        await prayer(true);
        for (let k = 0; k < 60 && npcId([NPC.junior, 1344, 1345, 1346]); k++) {
            await q.guard('junior');
            const n = npcId([NPC.junior]);
            if (n && !q.dialogOpen()) await q.attack(n);
            await q.waitUntil(() => !npcId([NPC.junior, 1344, 1345, 1346]), 6);
        }
        const MOTHER = [NPC.air, NPC.water, NPC.fire, NPC.earth, NPC.ranged, NPC.melee, 1348, 1349, 1350];
        await q.converse([], () => !!npcId(MOTHER) && !q.dialogOpen(), 60);
        if (!npcId(MOTHER) && !q.near(2519, 4642, 4)) {
            await q.walk('mother arena center', [{ x: 2519, z: 4642, tol: 2 }]);
        }
        let lastCast = -10, meleeOn = -1, lastMeleeAt = -10, absent = 0, recalls = 0, casts = 0;
        for (let k = 0; k < 900 && !questDone; k++) {
            await q.guard('mother');
            swapMotherPrayer();
            if (q.dialogOpen()) { await closeDlg(); continue; }
            const n: any = npcId(MOTHER);
            if (!n) {
                if (!q.near(2519, 4642, 4)) {
                    await q.walk('mother search center', [{ x: 2519, z: 4642, tol: 2 }]);
                    continue;
                }
                await waitTicks(q.s, 1);
                if (++absent < 15 || questDone) continue;
                if (++recalls > 3) break;
                const j = q.npc(/^jossik$/i);
                if (j) await q.talkTo(j);
                await q.waitUntil(() => q.dialogOpen(), 10);
                await q.converse([], () => !q.dialogOpen(), 40);
                absent = 0;
                continue;
            }
            absent = 0;
            const magicLv = q.s.sdk.getSkill('Magic')?.baseLevel ?? 1;
            const waveName = WAVE_SPELL[n.id];
            const blastName = BLAST_SPELL[n.id];
            const strikeName = STRIKE_SPELL[n.id];
            const spell = (waveName && magicLv >= 75 && hasMagicRunes(waveName))
                ? waveName
                : (blastName && magicLv >= 41 && hasMagicRunes(blastName))
                    ? blastName
                    : (strikeName && hasMagicRunes(strikeName))
                        ? strikeName
                        : undefined;
            if (spell && q.T() - lastCast >= 5) {
                if (/wind/.test(spell) && q.cnt(ID.air) < 5 && hasStaff(ID.staffOfAir)) {
                    await equipBestOwned(q, [ID.staffOfAir]);
                } else if (/water/.test(spell) && q.cnt(ID.water) < 5 && hasStaff(ID.staffOfWater)) {
                    await equipBestOwned(q, [ID.staffOfWater]);
                } else if (/fire/.test(spell) && q.cnt(ID.fire) < 5 && hasStaff(ID.staffOfFire)) {
                    await equipBestOwned(q, [ID.staffOfFire]);
                }
                lastCast = q.T(); meleeOn = -1; casts++;
                await q.s.direct({ type: 'spellOnNpc', npcIndex: n.index, spellComponent: componentId(spell), reason: 'SDK' });
            } else if (n.id === NPC.ranged) {
                await equipBestOwned(q, [ID.oakShortbow, ID.shortbow]);
                await equipBestOwned(q, [ID.bronzeArrow, ID.ironArrow]);
                await maybeTriggerWeaponSpecial(q, { minEnergy: 550 });
                const engaged = isPlayerTargetingNpc(q.st(), n.index);
                if (meleeOn !== n.index || (!engaged && q.T() - lastMeleeAt >= 4)) {
                    meleeOn = n.index; lastMeleeAt = q.T();
                    await q.attack(n);
                }
            } else if (n.id === NPC.melee || ((waveName || blastName) && !spell)) {
                await equipBestOwned(q, [ID.dragonLong, ID.dragonMace, ID.excalibur]);
                await maybeTriggerWeaponSpecial(q);
                const engaged = isPlayerTargetingNpc(q.st(), n.index);
                if (meleeOn !== n.index || (!engaged && q.T() - lastMeleeAt >= 4)) {
                    meleeOn = n.index; lastMeleeAt = q.T();
                    await q.attack(n);
                }
            }
            await waitTicks(q.s, 1);
        }
        await prayer(false, PROTECT_MISSILES);
        await prayer(false, PROTECT_MELEE);
        await q.converse([], () => questDone, 20);
        await q.waitUntil(() => questDone, 10);
        if (!questDone) await q.fail(`horror not complete casts=${casts} recalls=${recalls}`);
    } finally {
        off();
    }
}

type IkovStage = 'not_started' | 'started' | 'lever_done' | 'warrior_done' | 'winelda_spoken' | 'winelda_paid' | 'guardian_done' | 'complete';

async function runIkov(q: QuestCtx, ikovStage: IkovStage = 'not_started'): Promise<void> {
    const CELLAR = { id: 1754, x: 2677, z: 3405 };
    const DARK_DOWN = { id: 98, x: 2651, z: 9808 };
    const DARK_UP = { id: 96, x: 2638, z: 9763 };
    const BOOTS = { x: 2654, z: 9767 };
    const WEB = { id: 733, x: 2654, z: 9766 };
    const FEAR = { id: 94, x: 2662, z: 9815 };
    const LEVER_PIECE = { x: 2637, z: 9819 };
    const BRACKET = { id: 86, x: 2671, z: 9804 };
    const GATE_S = { id: 89, x: 2662, z: 9803 };
    // Each chest sits in a 3-walled alcove; approach its single open tile [cx, cz, ax, az].
    const CHESTS: Array<[number, number, number, number]> = [
        [2710, 9850, 2710, 9849],
        [2729, 9850, 2729, 9849],
        [2747, 9848, 2746, 9848],
        [2738, 9835, 2739, 9835],
        [2745, 9821, 2745, 9822],
        [2719, 9838, 2719, 9839],
    ];
    const TRAP_LEVER = { id: 91, x: 2665, z: 9855 };
    const TRAP_DOOR = { id: 92, x: 2648, z: 9857 };
    const FW_DOOR = { id: 93, x: 2646, z: 9870 };
    const WINELDA = { x: 2656, z: 9875 };
    const SECRET = { id: 1586, x: 2643, z: 9892 };
    const LUCIEN1 = { x: 2573, z: 3321 };
    const LUCIEN2 = { x: 3176, z: 3476 };
    const LUCIEN_DOOR = { id: 102, x: 3176, z: 3481 };
    const PROTECT_MAGIC = 12;

    let questDone = false;
    const t0Sub = q.T();
    const off = q.s.onTick(() => {
        if ((q.st()?.gameMessages ?? []).some((m: any) => m.tick >= t0Sub && /quest complete/i.test(m.text))) questDone = true;
    });
    try {
        const x = () => q.pos()?.worldX ?? 0;
        const z = () => q.pos()?.worldZ ?? 0;
        const closeDlg = async () => { if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 12); };
        const worn = (id: number) => (q.st()?.equipment ?? []).some((e: any) => e?.id === id);
        const wornCount = (id: number) => (q.st()?.equipment ?? []).filter((e: any) => e?.id === id).reduce((n: number, e: any) => n + (e.count ?? 1), 0);
        const hasBoots = () => q.has(ID.bootsLight) || q.has(ID.bootsLightWorn) || worn(ID.bootsLight) || worn(ID.bootsLightWorn);
        const use = (id: number, op: number) => q.s.direct({ type: 'useInventoryItem', slot: q.slot(id)!, optionIndex: op, reason: 'SDK' });
        const wear = async (id: number, wornId = id) => {
            if (worn(wornId) && !q.has(id)) return;
            if (!q.has(id)) return;
            const op = (q.inv().find((i: any) => i.id === id)?.optionsWithIndex ?? []).find((o: any) => /wield|wear/i.test(o.text))?.opIndex ?? 2;
            await q.step(`wear ${id}`, () => use(id, op), () => worn(wornId) && !q.has(id), 4, 3);
        };
        const remove = async (id: number) => {
            const e = (q.st()?.equipment ?? []).find((k: any) => k?.id === id);
            if (!e) return;
            await q.step(`remove ${id}`, () => q.s.direct({ type: 'useEquipmentItem', slot: e.slot, optionIndex: 1, reason: 'SDK' }), () => !worn(id), 4, 3);
        };
        const loc = (l: { id: number; x: number; z: number }) => q.findLoc((k: any) => k.id === l.id && k.x === l.x && k.z === l.z) ?? l;
        const ikovGuard = createOwnKillLootGuard();
        const IKOV_SPAWNS: readonly FixedGroundSpawn[] = [
            { id: ID.bootsLight, x: BOOTS.x, z: BOOTS.z, level: 0, radius: 4, playerPrivate: true, label: 'ikov_boots' },
            { id: ID.leverPiece, x: LEVER_PIECE.x, z: LEVER_PIECE.z, level: 0, radius: 4, playerPrivate: true, label: 'ikov_lever' },
        ];
        const ground = (id: number): any => {
            ikovGuard.observe(q.st(), q.T());
            return ikovGuard.findSafeLoot(q.st(), id, q.T(), { extraAllowlist: IKOV_SPAWNS });
        };
        const pickup = async (label: string, id: number, _gx: number, _gz: number) => {
            const n0 = q.cnt(id);
            for (let i = 0; i < 12 && q.cnt(id) <= n0; i++) {
                await q.guard(label);
                if (i % 3 === 0) await pickupSafeGroundItem(q, ikovGuard, id, { extraAllowlist: IKOV_SPAWNS, timeoutTicks: 4 });
                await waitTicks(q.s, 2);
            }
            if (q.cnt(id) <= n0) await q.fail(`pickup ${label}`);
        };
        const prayer = async (on: boolean) => {
            const active = () => !!(q.st() as any)?.prayers?.activePrayers?.[PROTECT_MAGIC];
            if (active() === on) return;
            await q.step(`protect magic ${on}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: PROTECT_MAGIC, reason: 'SDK' }), () => active() === on, 3, 3);
        };
        const door = async (label: string, l: { id: number; x: number; z: number }, arrived: () => boolean) => {
            await q.step(label, () => q.opLoc(loc(l), 1), arrived, 12, 4);
            await waitTicks(q.s, 1);
            await closeDlg();
        };
        const fearNorth = () => door('fear door north', FEAR, () => z() >= 9815);
        const fearSouth = () => door('fear door south', FEAR, () => z() <= 9814);
        const talkLucienInn = async (label: string, pats: RegExp[]) => {
            for (const [dx, dz] of [[2576, 3320], [2571, 3322], [2569, 3322]] as const) {
                if (!q.shutAt(dx, dz)) continue;
                await q.walk(`to inn door ${dx},${dz}`, [{ x: dx === 2576 ? 2575 : dx === 2571 ? 2572 : 2570, z: dz, tol: 0 }]);
                await q.openDoor(`inn door ${dx},${dz}`, dx, dz);
            }
            await q.talk(label, /^lucien$/i, pats, () => q.has(ID.pendantL) || worn(ID.pendantL), LUCIEN1, 60);
        };
        const ensureLightWeight = async (label: string) => {
            if (!hasBoots()) {
                await q.fail(`${label}: Boots of lightness required for Ikov bridge (< 0g)`);
            }
            const IKOV_GRAM_WEIGHTS: Readonly<Record<number, number>> = {
                [ID.bootsLight]: -4540,
                [ID.bootsLightWorn]: -4540,
                [ID.staffOfAir]: 2268,
                [ID.staffOfWater]: 2268,
                [ID.staffOfFire]: 2268,
                [ID.dragonMace]: 1814,
                [ID.dragonLong]: 1814,
                [ID.excalibur]: 1814,
                [ID.yewShortbow]: 1361,
                [ID.shark]: 650,
                373: 450, // Swordfish
                379: 350, // Lobster
                [ID.knife]: 454,
                [ID.leverPiece]: 56,
                [ID.litCandle]: 28,
                [ID.pendantL]: 10,
                [ID.pendantA]: 10,
                [ID.limpwurt]: 7,
            };
            const IKOV_STACKABLE_IDS = new Set<number>([
                ID.law, ID.air, ID.fire, ID.water, ID.earth, ID.iceArrow, ID.ironArrow, ID.bronzeArrow, ID.coins,
            ]);
            const clientWeightKg = () => (q.pos() as { runWeight?: number } | undefined)?.runWeight ?? 0;
            const estimateGrams = () => {
                let grams = 0;
                for (const item of [...q.inv(), ...(q.st()?.equipment ?? [])]) {
                    if (!item || typeof item.id !== 'number') continue;
                    if (IKOV_STACKABLE_IDS.has(item.id) || (item.count ?? 1) > 1) continue;
                    grams += IKOV_GRAM_WEIGHTS[item.id] ?? 1000;
                }
                return grams;
            };
            // Client UpdateRunWeight truncates server grams to whole kg (`Math.trunc(grams / 1000)`),
            // so valid negative server weights like -275 g .. -757 g read as runWeight=0 on the client.
            for (const id of [ID.shark, 373, 379, ID.dragonMace, ID.dragonLong, ID.excalibur, ID.knife, ID.litCandle]) {
                if (clientWeightKg() <= 0 && estimateGrams() < 0) break;
                while ((clientWeightKg() > 0 || estimateGrams() >= 0) && (q.has(id) || worn(id))) {
                    if (worn(id)) {
                        const eq = (q.st()?.equipment ?? []).find((e: any) => e?.id === id);
                        if (eq) {
                            await q.s.bot.unequipItem(eq);
                            await waitTicks(q.s, 1);
                        }
                    }
                    const dropSlot = q.slot(id);
                    if (dropSlot === undefined) break;
                    await q.s.direct({ type: 'dropItem', slot: dropSlot, reason: 'SDK' });
                    await waitTicks(q.s, 2);
                }
            }
            if (clientWeightKg() > 0 || estimateGrams() >= 0) {
                await q.fail(`${label}: bridge requires weight < 0g (runWeightKg=${clientWeightKg()} estGrams=${estimateGrams()})`);
            }
        };

        const skipToLucien2 = (ikovStage === 'guardian_done' || ikovStage === 'complete') && (q.has(ID.pendantA) || worn(ID.pendantA));
        const pastFireWarrior = ikovStage === 'warrior_done' || ikovStage === 'winelda_spoken' || ikovStage === 'winelda_paid';
        if (!skipToLucien2) {
            if (ikovStage === 'not_started') {
                await talkLucienInn('lucien start ikov', [/i'm a mighty hero/i, /that sounds like a laugh/i]);
            } else if (ikovStage !== 'guardian_done' && !q.has(ID.pendantL) && !worn(ID.pendantL)) {
                await talkLucienInn('lucien reclaim pendant', []);
            }
            if (q.has(ID.pendantL)) await wear(ID.pendantL);
            if (q.has(ID.yewShortbow)) await wear(ID.yewShortbow);

            if (z() < 9000) {
                await q.walk('to hemenster cellar', [{ x: CELLAR.x, z: CELLAR.z + 1, tol: 1 }]);
                await q.climb('cellar', () => q.locAt(CELLAR.x, CELLAR.z) ?? CELLAR, /climb-down|^climb/i, () => z() > 9000);
            }

            if (!hasBoots()) {
                await door('dark stairs down', DARK_DOWN, () => z() >= 9750 && z() < 9790);
                await q.walk('to web', [{ x: WEB.x, z: WEB.z - 1, tol: 0 }]);
                for (let i = 0; i < 12 && q.findLoc((k: any) => k.id === WEB.id && k.x === WEB.x && k.z === WEB.z); i++) {
                    await q.guard('web');
                    await q.useOnLoc(ID.knife, loc(WEB));
                    await waitTicks(q.s, 4);
                }
                await pickup('boots', ID.bootsLight, BOOTS.x, BOOTS.z);
                await wear(ID.bootsLight, ID.bootsLightWorn);
                await door('dark stairs up', DARK_UP, () => z() > 9790);
            } else {
                await wear(ID.bootsLight, ID.bootsLightWorn);
            }

            const totalIceArrows = () => q.cnt(ID.iceArrow) + wornCount(ID.iceArrow);
            if (!pastFireWarrior && totalIceArrows() < 45) {
                await q.walk('to south gate check', [{ x: GATE_S.x, z: GATE_S.z, tol: 0 }]);
                await q.opLoc(loc(GATE_S), 1);
                await q.waitUntil(() => z() <= 9802, 5);
                await closeDlg();

                if (z() > 9802) {
                    // Lava bridge requires weight < 0
                    await q.walk('to fear door', [{ x: FEAR.x, z: FEAR.z - 1, tol: 0 }]);
                    await fearNorth();
                    await q.walk('to bridge', [{ x: 2651, z: 9828, tol: 0 }]);
                    await ensureLightWeight('bridge west');
                    await q.step('bridge west', () => q.s.direct({ type: 'walkTo', x: 2649, z: 9828, running: false, reason: 'SDK' }), () => x() <= 2647, 10, 4);
                    await waitTicks(q.s, 1);
                    await q.walk('to lever piece', [{ x: LEVER_PIECE.x, z: LEVER_PIECE.z + 1, tol: 1 }]);
                    await pickup('lever piece', ID.leverPiece, LEVER_PIECE.x, LEVER_PIECE.z);
                    await q.walk('to bridge back', [{ x: 2647, z: 9828, tol: 0 }]);
                    await ensureLightWeight('bridge east');
                    await q.step('bridge east', () => q.s.direct({ type: 'walkTo', x: 2649, z: 9828, running: false, reason: 'SDK' }), () => x() >= 2651, 10, 4);
                    await waitTicks(q.s, 1);
                    await q.walk('to fear door back', [{ x: FEAR.x, z: FEAR.z, tol: 0 }]);
                    await fearSouth();

                    await q.walk('to bracket', [{ x: BRACKET.x, z: BRACKET.z + 1, tol: 1 }]);
                    await q.step('fit lever', () => q.useOnLoc(ID.leverPiece, loc(BRACKET)), () => !q.has(ID.leverPiece), 10, 3);
                    await closeDlg();
                    await q.step('pull lever', () => { const l = q.findLoc((k: any) => k.id === 87 && k.x === BRACKET.x && k.z === BRACKET.z); return l ? q.opLoc(l, 1) : waitTicks(q.s, 1); }, () => q.sawText(/clunking of some hidden machinery/i), 10, 4);
                    await closeDlg();
                    await q.walk('to south gate', [{ x: GATE_S.x, z: GATE_S.z, tol: 0 }]);
                    await door('south gate', GATE_S, () => z() <= 9802);
                }

                for (let i = 0; i < 130 && totalIceArrows() < 45; i++) {
                    await q.guard('ice arrows');
                    const [cx, cz, ax, az] = CHESTS[i % CHESTS.length]!;
                    if (!q.near(cx, cz, 8)) await q.walk(`to chest ${cx},${cz}`, [{ x: ax, z: az, tol: 1 }]);
                    const shut = () => q.findLoc((k: any) => k.id === 103 && k.x === cx && k.z === cz);
                    const open = () => q.findLoc((k: any) => k.id === 104 && k.x === cx && k.z === cz);
                    if (!open()) await q.step(`open chest ${cx},${cz}`, () => q.opLoc(shut() ?? { id: 103, x: cx, z: cz }, 1), () => !!open(), 10, 3);
                    const a0 = q.cnt(ID.iceArrow), t0 = q.s.tick();
                    await q.opLoc(open() ?? { id: 104, x: cx, z: cz }, 1);
                    await q.waitUntil(() => q.cnt(ID.iceArrow) > a0 || (q.st()?.gameMessages ?? []).some((m: any) => m.tick >= t0 && /find nothing/i.test(m.text)), 10);
                    await closeDlg();
                }
                if (totalIceArrows() < 20) await q.fail(`ice arrows ${totalIceArrows()}`);
                await wear(ID.iceArrow);

                if (z() <= 9802) {
                    await q.walk('to south gate back', [{ x: GATE_S.x, z: GATE_S.z - 1, tol: 0 }]);
                    await door('south gate back', GATE_S, () => z() >= 9803);
                }
            } else if (q.has(ID.iceArrow)) {
                await wear(ID.iceArrow);
            }

            if (z() < 9815) {
                await q.walk('to fear door 2', [{ x: FEAR.x, z: FEAR.z - 1, tol: 0 }]);
                await fearNorth();
            }

            if (z() < 9858) {
                await q.walk('to trap door check', [{ x: TRAP_DOOR.x, z: TRAP_DOOR.z - 1, tol: 0 }]);
                await q.opLoc(loc(TRAP_DOOR), 1);
                await q.waitUntil(() => z() >= 9858, 5);
                await closeDlg();
                if (z() < 9858) {
                    await q.walk('to trap lever', [{ x: TRAP_LEVER.x, z: TRAP_LEVER.z - 1, tol: 0 }]);
                    await q.step('search lever', () => q.opLoc(loc(TRAP_LEVER), 2), () => q.sawText(/you disable the trap/i), 10, 4);
                    await closeDlg();
                    await q.opLoc(loc(TRAP_LEVER), 1);
                    await waitTicks(q.s, 4);
                    await q.walk('to trap door', [{ x: TRAP_DOOR.x, z: TRAP_DOOR.z - 1, tol: 0 }]);
                    await door('trap lever door', TRAP_DOOR, () => z() >= 9858);
                }
            }

            if (z() < 9871 && !pastFireWarrior) {
                await q.walk('to warrior door', [{ x: FW_DOOR.x, z: FW_DOOR.z - 1, tol: 0 }]);
                await q.opLoc(loc(FW_DOOR), 1);
                await q.waitUntil(() => !!q.npc(/fire warrior/i) || z() >= 9871, 12);
                if (z() < 9871) {
                    await q.waitUntil(() => z() <= 9868, 12);
                    await waitTicks(q.s, 2);
                    const useGuard = hasSessionPrayerGuard(q.s?.sdk);
                    const releasePrayerHold = useGuard ? protectSessionPrayer(q.s.sdk, PROTECT_MAGIC) : holdSessionPrayer(q.s.sdk);
                    const escapeFireWarrior = async (reason: string) => {
                        for (const [comp, tx, tz] of [
                            ['magic:ardougne_teleport', 2661, 3301],
                            ['magic:varrock_teleport', 3213, 3424],
                            ['magic:camelot_teleport', 2757, 3477],
                            ['magic:lumbridge_teleport', 3222, 3218],
                        ] as const) {
                            const res = await safeTeleWithStaff(q, `${reason} (${comp})`, comp, tx, tz, { walkFallback: false, required: false });
                            if (res.ok) return;
                        }
                        await safeTeleWithStaff(q, reason, 'magic:ardougne_teleport', 2661, 3301);
                    };
                    try {
                        const fwFlicker = useGuard ? null : createPrayerFlicker(PROTECT_MAGIC);
                        const fw = () => q.npc(/fire warrior/i);
                        let emptyAmmoChecks = 0;
                        for (let k = 0; k < 100 && fw(); k++) {
                            await q.guard('fire warrior');
                            if (fwFlicker) await fwFlicker.tick(q, true);
                            ikovGuard.observe(q.st(), q.T());
                            if (wornCount(ID.iceArrow) < 12 || !worn(ID.iceArrow)) {
                                if (q.has(ID.iceArrow)) await wear(ID.iceArrow);
                                if (wornCount(ID.iceArrow) < 12) {
                                    for (let j = 0; j < 4 && ground(ID.iceArrow); j++) {
                                        await pickupSafeGroundItem(q, ikovGuard, ID.iceArrow, { stackableIds: new Set([ID.iceArrow]), timeoutTicks: 4 });
                                        await waitTicks(q.s, 2);
                                    }
                                    if (q.has(ID.iceArrow)) await wear(ID.iceArrow);
                                }
                            }
                            const arrowsRemaining = wornCount(ID.iceArrow) + q.cnt(ID.iceArrow);
                            if (arrowsRemaining === 0) {
                                if (ground(ID.iceArrow)) {
                                    emptyAmmoChecks = 0;
                                    await pickupSafeGroundItem(q, ikovGuard, ID.iceArrow, { stackableIds: new Set([ID.iceArrow]), timeoutTicks: 4 });
                                    await waitTicks(q.s, 2);
                                    if (q.has(ID.iceArrow)) await wear(ID.iceArrow);
                                    continue;
                                }
                                if (++emptyAmmoChecks >= 3) {
                                    // Keep Protect from Magic (12) ON while escaping Fire Warrior.
                                    await prayer(true);
                                    await escapeFireWarrior('fire warrior 0 ice arrows');
                                    await q.fail('fire warrior out of ice arrows (escaped safely)');
                                }
                                await waitTicks(q.s, 2);
                                continue;
                            }
                            emptyAmmoChecks = 0;
                            if (!worn(ID.yewShortbow) && q.has(ID.yewShortbow)) await wear(ID.yewShortbow);
                            if (!worn(ID.iceArrow) && q.has(ID.iceArrow)) await wear(ID.iceArrow);
                            const n = fw();
                            if (!n) break;
                            ikovGuard.noteAttacked(q.st(), n, q.T());
                            ikovGuard.noteFiredAmmo(q.st(), n, ID.iceArrow, q.T());
                            const engaged = isPlayerTargetingNpc(q.st(), n.index);
                            if (!engaged) {
                                if (n.distance > 7) await q.s.bot.walkTo(n.x, n.z, 6);
                                await maybeTriggerWeaponSpecial(q, { minEnergy: 550 });
                                await q.attack(fw() ?? n);
                            }
                            await q.waitUntil(() => !fw() || wornCount(ID.iceArrow) === 0, 5);
                        }
                        if (fw()) {
                            if (!useGuard) await prayer(true);
                            await escapeFireWarrior('fire warrior timeout');
                            await q.fail('fire warrior still alive after 100 rounds');
                        }
                        if (fwFlicker) await fwFlicker.tick(q, false);
                    } finally {
                        releasePrayerHold.release();
                    }
                    await door('warrior door', FW_DOOR, () => z() >= 9871);
                }
            } else if (z() < 9871) {
                await q.walk('to warrior door post', [{ x: FW_DOOR.x, z: FW_DOOR.z - 1, tol: 0 }]);
                await door('warrior door', FW_DOOR, () => z() >= 9871);
            }

            if (x() < 2660) {
                if (ikovStage !== 'winelda_paid') {
                    if (ikovStage !== 'winelda_spoken') {
                        await q.talk('winelda', /^winelda$/i, [/^yes i do/i], () => q.sawText(/get winelda 20 limpwurt roots/i), WINELDA, 60);
                    }
                    await q.talk('winelda roots', /^winelda$/i, [], () => x() >= 2660, WINELDA, 60);
                } else {
                    await q.talk('winelda cross', /^winelda$/i, [], () => x() >= 2660, WINELDA, 60);
                }
            }

            await remove(ID.pendantL);
            if (z() < 9893) {
                await q.walk('to secret door', [{ x: SECRET.x, z: SECRET.z - 1, tol: 0 }]);
                await door('secret door', SECRET, () => z() >= 9893);
            }
            if (!q.has(ID.pendantA) && !worn(ID.pendantA)) {
                await q.talk('guardian', /^guardian of armadyl$/i, [/what are your kind/i, /who are the mahjarrat/i, /did you say lucien/i, /yearly bath/i, /ok! i'll help/i], () => q.has(ID.pendantA), { x: 2640, z: 9900 }, 80);
            }
        }

        await remove(ID.yewShortbow);
        await safeTeleWithStaff(q, 'varrock teleport', 'magic:varrock_teleport', 3213, 3424);
        await wear(ID.pendantA);
        await q.walk('to lucien', [{ x: LUCIEN2.x, z: LUCIEN2.z - 2, tol: 3 }]);
        const inHouse = () => x() >= 3172 && x() <= 3181 && z() >= 3474 && z() <= 3480;
        if (!inHouse() && q.npc(/^lucien$/i)?.reachable !== true) {
            await q.walk('to lucien door', [{ x: LUCIEN_DOOR.x, z: LUCIEN_DOOR.z + 1, tol: 0 }]);
            await q.step('lucien door', () => q.opLoc(q.findLoc((l: any) => l.id === LUCIEN_DOOR.id && l.x === LUCIEN_DOOR.x && l.z === LUCIEN_DOOR.z) ?? LUCIEN_DOOR, 1), () => inHouse(), 8, 4);
        }
        for (let k = 0; k < 30 && !questDone; k++) {
            await q.guard('lucien');
            await closeDlg();
            const n = q.npc(/^lucien$/i);
            if (!n) { await q.walk('lucien approach', [{ x: LUCIEN2.x, z: LUCIEN2.z, tol: 4 }]); continue; }
            if (!inHouse() && n.reachable !== true) {
                await q.walk('to lucien door', [{ x: LUCIEN_DOOR.x, z: LUCIEN_DOOR.z + 1, tol: 0 }]);
                await q.step('lucien door', () => q.opLoc(q.findLoc((l: any) => l.id === LUCIEN_DOOR.id && l.x === LUCIEN_DOOR.x && l.z === LUCIEN_DOOR.z) ?? LUCIEN_DOOR, 1), () => inHouse(), 8, 4);
            }
            const cur = q.npc(/^lucien$/i) ?? n;
            const engaged = isPlayerTargetingNpc(q.st(), cur.index);
            if (!engaged) {
                if (cur.distance > 2) await q.s.bot.walkTo(cur.x, cur.z, 2);
                await q.attack(q.npc(/^lucien$/i) ?? cur);
            }
            await q.waitUntil(() => questDone || !q.npc(/^lucien$/i), 8);
        }
        await q.converse([], () => questDone, 20);
        await q.waitUntil(() => questDone, 10);
    } finally {
        off();
    }
}

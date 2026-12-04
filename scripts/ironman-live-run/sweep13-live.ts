// Strict Ironman live run, quest sweep 13 (stage module for run-module.ts): its receipt passes at 138 quest points or
// more (stage-receipt.ts).

import { componentId } from '../../packages/core/src/logout';
import { waitTicks } from '../../packages/core/src/ticks';
import { runAgility } from '../../packages/workers/src/agility/runner';
import type { QuestCtx, RunnerContext } from '../ironman-live-test/runner';
import {
    DUELING_IDS,
    TRAVEL_COIN_FLOAT,
    acquireLawRunes,
    bestOwnedPickaxeId,
    buyShopResilient,
    checkAndCurePoison,
    createOwnKillLootGuard,
    ensureBestPickaxe,
    ensureTransportWarchest,
    equipBestOwned,
    exitMageBankIfInside,
    fastCookRange,
    fastKillAndLoot,
    fastMineRock,
    fastThreeTickFish,
    isPlayerTargetingNpc,
    openNearestBank,
    pickupSafeGroundItem,
    rubTeleportJewellery,
    safeEscapeCombat,
    safeTeleWithStaff,
    smartTravel,
    withdrawFamilyCharges,
} from './live-safety';

const SWEEP = 13;

const ID = {
    coins: 995,
    summons: 3206,
    message: 3207,
    pendant: 3208,
    sulphur: 3209,
    limestone: 3211,
    quicklime: 3213,
    limeDust: 3214,
    sulphurDust: 3215,
    barrel: 3216,
    lid: 3218,
    fused: 3219,
    tar: 3220,
    naphtha: 3221,
    mixS: 3222,
    mixQ: 3223,
    cloth: 3224,
    rawRabbit: 3226,
    cookedRabbit: 3228,
    book: 3230,
    pestle: 233,
    pot: 1931,
    wool: 1759,
    coal: 453,
    yewShortbow: 857,
    shortbow: 841,
    ironArrow: 884,
    bronzeArrow: 882,
    dampCloth: 1485,
    unlit: 2532,
    lit: 2533,
    unlitBronze: 598,
    litBronze: 942,
    tinderbox: 590,
    rope: 954,
    spade: 952,
    steelAxe: 1353,
    bronzePickaxe: 1265,
    mithPickaxe: 1273,
    addyPickaxe: 1271,
    runePickaxe: 1275,
    logs: 1511,
    excalibur: 35,
    dragonLong: 1305,
    runePlatebody: 1127,
    runePlatelegs: 1079,
    runeFullHelm: 1163,
    berserkerHelm: 3751,
    amuletPower: 1731,
    amuletStr: 1725,
    climbingBoots: 3105,
    anti4: 2446,
    anti3: 175,
    anti2: 177,
    anti1: 179,
    salmon: 329,
    trout: 333,
    tuna: 361,
    lobster: 379,
    swordfish: 373,
    shark: 385,
    rawShark: 383,
    harpoon: 311,
    cake: 1891,
    chocCake: 1901,
    staffOfAir: 1381,
    staffOfWater: 1383,
    staffOfEarth: 1385,
    staffOfFire: 1387,
    law: 563,
    air: 556,
    water: 555,
    fire: 554,
};

const FOOD_LIST = [ID.shark, ID.swordfish, ID.lobster, ID.salmon, ID.tuna, ID.cake, 1893, 1895, 365, ID.trout, ID.chocCake];
const ANTI_LIST = [ID.anti4, ID.anti3, ID.anti2, ID.anti1];
const OBSERVATORY_ANTIPOISON = [
    { id: ID.anti1, x: 2437, z: 3164, level: 0 },
    { id: ID.anti1, x: 2467, z: 3177, level: 0 },
];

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
        cap: 30_000,
        eatAt: 60,
        food: FOOD_LIST,
        reservedFood: { [ID.cookedRabbit]: 1 },
        resend: false,
        burst: true,
        keepAlive: true,
    });
    const tracker = attachTracker(q);

    try {
        const x = () => q.pos()?.worldX ?? 0;
        const z = () => q.pos()?.worldZ ?? 0;
        const bankCount = (id: number): number =>
            (q.st()?.bank?.items ?? []).find((b: any) => b.id === id)?.count ?? 0;
        const closeDlg = async () => { if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 12); };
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

        const pickBankFoodPack = (want: number): Array<{ id: number; amount: number }> => {
            const list: Array<{ id: number; amount: number }> = [];
            let rem = want;
            for (const fid of [ID.shark, ID.swordfish, ID.lobster, ID.salmon, ID.tuna, ID.cake, 1893, ID.trout, 1895, ID.chocCake]) {
                const avail = bankCount(fid);
                if (avail > 0 && rem > 0) {
                    const take = Math.min(avail, rem);
                    list.push({ id: fid, amount: take });
                    rem -= take;
                }
            }
            return list;
        };
        const sailBrimhavenToArdy = async (): Promise<boolean> => {
            await q.walk('to brimhaven customs s13', [{ x: 2771, z: 3233, tol: 3 }]);
            for (let i = 0; i < 6 && x() >= 2730; i++) {
                await q.guard('brimhaven customs s13');
                const off = q.npc(/customs officer/i);
                if (!off) { await waitTicks(q.s, 2); continue; }
                await q.talkTo(off);
                await q.waitUntil(() => q.dialogOpen(), 10);
                await q.converse([/can i journey on this ship/i, /search away/i, /^ok\.?$/i], () => x() < 2730 || q.lvl() === 1, 30);
                await closeDlg();
            }
            for (let i = 0; i < 8 && q.lvl() !== 0; i++) {
                await q.guard('brimhaven return plank s13');
                await closeDlg();
                const p = q.findLoc((l: any) => /^gangplank$/i.test(l.name));
                if (!p) { await waitTicks(q.s, 2); continue; }
                await q.opLoc(p, q.opIndex(p, /cross/i));
                await q.waitUntil(() => q.lvl() === 0, 10);
            }
            return x() < 2730 && q.lvl() === 0;
        };
        const farmLawChaosDruids = async (targetTotalLaw: number): Promise<void> => {
            const totalLaw = () => q.cnt(ID.law) + bankCount(ID.law);
            if (totalLaw() >= targetTotalLaw) return;
            await safeTeleWithStaff(q, 'fally tele law druids s13', 'magic:falador_teleport', 2965, 3378);
            await q.walk('to taverley ladder law s13', [{ x: 2885, z: 3398, tol: 1 }]);
            for (let i = 0; i < 6 && z() < 9000; i++) {
                const st = q.findLoc((l: any) => l.id === 1759 || (/ladder/i.test(l.name ?? '') && Math.abs(l.x - 2884) <= 2 && Math.abs(l.z - 3397) <= 2));
                if (st) await q.opLoc(st, 1);
                await q.waitUntil(() => z() > 9000, 8);
            }
            await q.walk('to taverley chaos druids law s13', [
                { x: 2886, z: 9817, tol: 2 },
                { x: 2889, z: 9831, tol: 2 },
                { x: 2910, z: 9830, tol: 2 },
                { x: 2933, z: 9849, tol: 2 },
            ]);
            const druidGuard = createOwnKillLootGuard();
            await fastKillAndLoot(q, {
                label: 'farm-law-druids-s13',
                guard: druidGuard,
                npcFilter: n => /^chaos druid$/i.test(n.name ?? '') && n.x >= 2925 && n.z >= 9840,
                lootIds: [ID.law],
                stackableIds: new Set([ID.law]),
                done: () => totalLaw() >= targetTotalLaw,
                recenter: { x: 2933, z: 9849, radius: 5 },
                maxLootDist: 10,
                maxTicks: 1800,
            });
            if (z() > 9000) {
                await q.walk('to taverley ladder exit law s13', [
                    { x: 2910, z: 9830, tol: 2 },
                    { x: 2889, z: 9831, tol: 2 },
                    { x: 2884, z: 9798, tol: 1 },
                ]);
                for (let i = 0; i < 6 && z() > 9000; i++) {
                    const st = q.findLoc((l: any) => l.id === 1755 || (/ladder/i.test(l.name ?? '') && Math.abs(l.x - 2884) <= 2 && Math.abs(l.z - 9797) <= 2));
                    if (st) await q.opLoc(st, 1);
                    await q.waitUntil(() => z() < 9000, 8);
                }
            }
        };

        await exitMageBankIfInside(q);

        // Ensure Regicide messenger arrived if chained from Sweep 12 before timer expired
        if (questStateOf(q, 'Regicide') === 'not started') {
            await q.walk('wait messenger open ground', [{ x: 2655, z: 3285, tol: 2 }]);
            for (let t = 0; t < 1300 && questStateOf(q, 'Regicide') === 'not started'; t++) {
                await q.guard('wait regicide messenger');
                if (q.dialogOpen()) await closeDlg();
                await waitTicks(q.s, 1);
            }
            if (questStateOf(q, 'Regicide') === 'not started') {
                throw new Error('Regicide messenger did not arrive within 1300 ticks');
            }
        }

        recordDiscrepancy(
            SWEEP,
            'Sweep 13 Weapon & Raw Limestone / Cooked Rabbit Prep (Guide L383)',
            'Guide L383 lists Rune scimitar, Antipoison(4), Raw Limestone, and Cooked rabbit as entry inventory',
            'Rune scimitar (1/128 Fire Giant drop) is unacquired; use Yew shortbow + Iron arrows (or Excalibur). Mine Limestone at NE Varrock (3369,3499), use Observatory Antipoison(1) / Druid Antipoison(3), and hunt + cook a Tirannwn Rabbit (2206,3198) on Trip 1',
            'detail',
            q.T(),
        );

        // =====================================================================
        // 1. Bank Prep, Missing Chain Supplies & Mine 1x Limestone (3369,3499)
        // =====================================================================
        await openNearestBank(q, 's13 start bank');
        await unequipAll();
        await depositAllExceptIds(q, new Set([]));
        await ensureTransportWarchest(q, {
            minCoins: 40_000,
            targetCoins: 85_000,
            minLaw: 100,
            targetLaw: 300,
            ensureStaves: true,
            reopenBank: true,
            craftJewellery: true,
            reserveGoldBars: 6,
        });

        const needRopes = Math.max(0, 2 - bankCount(ID.rope));
        const needWool = Math.max(0, 5 - bankCount(ID.wool));
        const needSpade = bankCount(ID.spade) === 0;
        const needCoal = Math.max(0, 8 - bankCount(ID.coal));
        const needAnti = ANTI_LIST.every(id => bankCount(id) === 0);
        const needLaw = Math.max(0, 100 - bankCount(ID.law));
        const needArrows = bankCount(ID.ironArrow) >= 30 || bankCount(ID.bronzeArrow) >= 30
            ? 0
            : Math.max(0, 30 - Math.max(bankCount(ID.ironArrow), bankCount(ID.bronzeArrow)));
        const goodFoodCount = [ID.shark, ID.swordfish, ID.lobster, ID.salmon, ID.tuna, ID.cake].reduce((s, id) => s + bankCount(id), 0);
        const needFoodS13 = goodFoodCount < 22;
        const needLimestone = bankCount(ID.limestone) === 0;
        const staffPackIds = () => [ID.staffOfAir, ID.staffOfWater, ID.staffOfEarth].filter(id => bankCount(id) > 0);
        let bankedLawsRemaining = bankCount(ID.law);
        let hasSpadeBanked = !needSpade;

        if (needRopes > 0 || needWool > 0 || needSpade || needCoal > 0 || needAnti || needLaw > 0 || needArrows > 0 || needFoodS13) {
            recordDiscrepancy(
                SWEEP,
                'Sweep 13 Entry Chain Seam Acquisition (Guide L383)',
                'Guide L383 expects 2x Rope, 4x Ball of wool, Spade, 8x Coal, Antipoison, Limestone, and food ready in bank',
                `Acquiring missing chain supplies: rope+${needRopes} wool+${needWool} spade=${needSpade} coal+${needCoal} anti=${needAnti} law+${needLaw} arrows+${needArrows} sharks=${needFoodS13}`,
                'detail',
                q.T(),
            );

            if (needRopes > 0 || needWool > 0) {
                await withdrawIds(q, [
                    { id: ID.coins, amount: Math.min(needLaw > 0 ? 8000 : 2000, bankCount(ID.coins)) },
                    ...(needLaw > 0 ? [
                        { id: ID.law, amount: Math.min(10, bankCount(ID.law)) },
                        { id: ID.air, amount: Math.min(30, bankCount(ID.air)) },
                        { id: ID.water, amount: Math.min(10, bankCount(ID.water)) },
                        ...staffPackIds().map(id => ({ id, amount: 1 })),
                    ] : []),
                ]);
                bankedLawsRemaining = bankCount(ID.law);
                await closeBankChecked(q);
                await smartTravel(q, 'to aemad s13', { x: 2613, z: 3294, tol: 2 });
                await buyShopResilient(q, /^aemad|kortan$/i, [
                    ...(needRopes > 0 ? [{ nameOrRe: /^rope$/i, id: ID.rope, wantTotal: q.cnt(ID.rope) + needRopes, stackable: false }] : []),
                    ...(needWool > 0 ? [{ nameOrRe: /ball of wool/i, id: ID.wool, wantTotal: q.cnt(ID.wool) + needWool, stackable: false }] : []),
                ]);
                if (needLaw === 0) {
                    await openNearestBank(q, 'post aemad s13', { depositAll: true });
                    bankedLawsRemaining = bankCount(ID.law);
                }
            }

            if (needLaw > 0) {
                await ensureTransportWarchest(q, {
                    minLaw: 100,
                    targetLaw: 300,
                    ensureStaves: true,
                    reopenBank: true,
                });
                if (bankCount(ID.law) < 5) {
                    await acquireLawRunes(q, { minLaw: 10, targetLaw: 150, skipMagicGuild: true, reopenBank: true });
                }
                bankedLawsRemaining = bankCount(ID.law);
            }

            if (needAnti) {
                const spadeNeededNow = needSpade;
                await withdrawIds(q, [
                    { id: ID.coins, amount: Math.min(TRAVEL_COIN_FLOAT, bankCount(ID.coins)) },
                    { id: ID.law, amount: Math.min(10, bankCount(ID.law)) },
                    { id: ID.air, amount: Math.min(30, bankCount(ID.air)) },
                    { id: ID.water, amount: Math.min(10, bankCount(ID.water)) },
                    ...staffPackIds().map(id => ({ id, amount: 1 })),
                ]);
                const withdrewDuel = (await withdrawFamilyCharges(q, DUELING_IDS, 1)) > 0;
                await closeBankChecked(q);
                // Prefer zero-cost Observatory Antipoison(1) ground spawns near Castle Wars; fallback to Jiminua shop
                const antiGuard = createOwnKillLootGuard();
                if (withdrewDuel && await rubTeleportJewellery(q, DUELING_IDS, /castle wars/i, { x: 2442, z: 3089, tol: 20 })) {
                    await q.walk('to cw observatory antipoison', [{ x: 2440, z: 3164, tol: 3 }]);
                    await pickupSafeGroundItem(q, antiGuard, [ID.anti1], {
                        extraAllowlist: OBSERVATORY_ANTIPOISON,
                        timeoutTicks: 15,
                    });
                    if (q.cnt(ID.anti1) < 2) {
                        await q.walk('to cw observatory antipoison east', [{ x: 2466, z: 3176, tol: 3 }]);
                        await pickupSafeGroundItem(q, antiGuard, [ID.anti1], {
                            extraAllowlist: OBSERVATORY_ANTIPOISON,
                            timeoutTicks: 15,
                        });
                    }
                }
                if (!ANTI_LIST.some(id => q.has(id))) {
                    await q.walk('to barnaby jiminua s13', [{ x: 2679, z: 3275, tol: 2 }]);
                    for (let i = 0; i < 6 && x() < 2730; i++) {
                        const cap = q.npc(/captain barnaby/i);
                        if (!cap) { await waitTicks(q.s, 2); continue; }
                        await q.talkTo(cap);
                        await q.waitUntil(() => q.dialogOpen(), 10);
                        await q.converse([/^yes please/i], () => x() >= 2730, 30);
                        await closeDlg();
                    }
                    for (let i = 0; i < 8 && q.lvl() !== 0; i++) {
                        await q.guard('plank jiminua s13');
                        await closeDlg();
                        const p = q.findLoc((l: any) => /^gangplank$/i.test(l.name));
                        if (!p) { await waitTicks(q.s, 2); continue; }
                        await q.opLoc(p, q.opIndex(p, /cross/i));
                        await q.waitUntil(() => q.lvl() === 0, 10);
                    }
                    await q.walk('to jiminua s13', [{ x: 2771, z: 3180, tol: 3 }, { x: 2775, z: 3108, tol: 3 }]);
                    await buyShopResilient(q, /^jiminua$/i, [
                        { id: ID.anti3, wantTotal: q.cnt(ID.anti3) + 3 },
                        ...(spadeNeededNow && !q.has(ID.spade) ? [{ id: ID.spade, wantTotal: 1, stackable: false }] : []),
                    ]);
                }
                await safeTeleWithStaff(q, 'ardy tele post antipoison', 'magic:ardougne_teleport', 2661, 3301, {
                    ...(x() >= 2700 && z() <= 3300 ? { onFallbackWalk: sailBrimhavenToArdy } : {}),
                });
                await q.walk('to ardy south bank post jiminua', [{ x: 2655, z: 3283, tol: 2 }]);
                await openBankChecked(q);
                await depositAllExceptIds(q, new Set([]));
            }

            if (needCoal > 0 || needFoodS13) {
                hasSpadeBanked = bankCount(ID.spade) > 0;
                const rawSharksInBank = bankCount(ID.rawShark);
                const sharksNeededFish = Math.max(0, 22 - goodFoodCount - rawSharksInBank);
                const coalPickId = bestOwnedPickaxeId(q) ?? ID.bronzePickaxe;
                const wantCoalCoins = needCoal > 0 && coalPickId !== 1275 && bankCount(ID.coins) >= 32_000
                    ? Math.min(35_000, bankCount(ID.coins))
                    : Math.min(TRAVEL_COIN_FLOAT, bankCount(ID.coins));
                await withdrawIds(q, [
                    { id: ID.coins, amount: wantCoalCoins },
                    ...(needCoal > 0 ? [{ id: coalPickId, amount: 1 }] : []),
                    ...(needCoal > 0 && bankCount(946) > 0 && bankCount(ID.logs) > 0 ? [{ id: 946, amount: 1 }, { id: ID.logs, amount: 1 }] : []),
                    ...(sharksNeededFish > 0 ? [{ id: ID.harpoon, amount: 1 }] : []),
                    ...(rawSharksInBank > 0 ? [{ id: ID.rawShark, amount: Math.min(22 - goodFoodCount, rawSharksInBank) }] : []),
                    ...(sharksNeededFish > 0 && !needCoal && bankCount(946) > 0 && bankCount(ID.logs) > 0 ? [{ id: 946, amount: 1 }, { id: ID.logs, amount: 1 }] : []),
                    { id: ID.law, amount: Math.min(10, bankCount(ID.law)) },
                    { id: ID.air, amount: Math.min(40, bankCount(ID.air)) },
                    { id: ID.water, amount: Math.min(10, bankCount(ID.water)) },
                    ...staffPackIds().map(id => ({ id, amount: 1 })),
                ]);
                await closeBankChecked(q);
                await safeTeleWithStaff(q, 'camelot tele coal sharks s13', 'magic:camelot_teleport', 2757, 3477);
                if (needFoodS13) {
                    if (sharksNeededFish > 0) {
                        const targetRaw = q.cnt(ID.rawShark) + sharksNeededFish;
                        await fastThreeTickFish(q, {
                            rawId: ID.rawShark,
                            targetCount: targetRaw,
                            spotOpRe: /^harpoon$/i,
                            family: 'delayed',
                            spotWalkPoints: [{ x: 2845, z: 3432 }, { x: 2855, z: 3426 }],
                            maxTicks: 1200,
                            fallbackCatchSharks: false,
                        });
                    }
                    await q.walk('to catherby range s13', [{ x: 2817, z: 3443, tol: 1 }]);
                    await fastCookRange(q, ID.rawShark, { x: 2817, z: 3444 }, { label: 'cook sharks s13' });
                    await q.walk('to seers bank post sharks s13', [{ x: 2724, z: 3493, tol: 2 }]);
                    await openBankChecked(q);
                    await depositAllExceptIds(q, new Set([ID.coins, coalPickId, 946, ID.logs, ID.law, ID.air, ID.water, ...staffPackIds()]));
                    await closeBankChecked(q);
                }
                if (needCoal > 0) {
                    await safeTeleWithStaff(q, 'fally tele coal s13', 'magic:falador_teleport', 2965, 3378);
                    if (!hasSpadeBanked && !q.has(ID.spade)) {
                        await q.walk('to falador park spade s13', [{ x: 2981, z: 3369, tol: 2 }]);
                        const parkSpadeGuard = createOwnKillLootGuard();
                        await pickupSafeGroundItem(q, parkSpadeGuard, [ID.spade], {
                            extraAllowlist: [{ id: ID.spade, x: 2981, z: 3369, level: 0 }],
                            timeoutTicks: 15,
                        });
                    }
                    await q.walk('to dwarven ladder coal s13', [{ x: 3019, z: 3451, tol: 1 }]);
                    await q.climb('dwarven down coal s13', () => q.findLoc(l => /stair|ladder|trapdoor/i.test(l.name ?? '') && l.distance <= 6 && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))), /climb-down/i, () => z() > 9000);
                    if (bestOwnedPickaxeId(q, { includeBank: false }) !== 1275 && q.cnt(ID.coins) >= 32_000) {
                        await ensureBestPickaxe(q, { alreadyInDwarvenMine: true, dropObsolete: true }).catch(() => {});
                    }
                    await q.walk('to dwarven coal s13', [{ x: 3038, z: 9801, tol: 3 }]);
                    await fastMineRock(q, {
                        label: 'mine-coal-s13',
                        rockFilter: l => [2096, 2097, 4985, 4986].includes(l.id) && l.reachable !== false,
                        oreId: ID.coal,
                        done: () => q.cnt(ID.coal) >= needCoal,
                        maxTicks: 400,
                    });
                    await q.walk('to dwarven up coal s13', [{ x: 3019, z: 9850, tol: 2 }]);
                    await q.climb('dwarven up coal s13', () => q.findLoc(l => /stair|ladder|trapdoor/i.test(l.name ?? '') && l.distance <= 6 && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => z() < 9000);
                }
                await safeTeleWithStaff(q, 'ardy tele post coal sharks s13', 'magic:ardougne_teleport', 2661, 3301);
                await q.walk('to ardy south bank post coal', [{ x: 2655, z: 3283, tol: 2 }]);
                await openBankChecked(q);
                await depositAllExceptIds(q, new Set([]));
            }
        }

        const needSpadeFinal = bankCount(ID.spade) === 0;
        if (needSpadeFinal && !needLimestone && needArrows === 0) {
            await closeBankChecked(q);
            await q.walk('to ardy ground spade s13', [{ x: 2574, z: 3331, tol: 2 }]);
            const ardySpadeGuard = createOwnKillLootGuard();
            await pickupSafeGroundItem(q, ardySpadeGuard, [ID.spade], {
                extraAllowlist: [{ id: ID.spade, x: 2574, z: 3331, level: 0 }],
                timeoutTicks: 20,
            });
            await q.walk('to ardy south bank post ardy spade s13', [{ x: 2655, z: 3283, tol: 2 }]);
            await openBankChecked(q);
            await depositAllExceptIds(q, new Set([]));
        }

        if (bankCount(ID.law) < 5) {
            await ensureTransportWarchest(q, {
                minLaw: skillLvl(q, 'Magic') >= 66 ? 100 : 0,
                targetLaw: 300,
                ensureStaves: true,
                reopenBank: true,
            });
            if (bankCount(ID.law) < 5) {
                await acquireLawRunes(q, { minLaw: 10, targetLaw: 150, skipMagicGuild: true, reopenBank: true });
            }
        }

        const stillNeedSpade = bankCount(ID.spade) === 0;
        const prepPickId = bestOwnedPickaxeId(q) ?? ID.bronzePickaxe;
        await withdrawIds(q, [
            { id: ID.coins, amount: Math.min(Math.max(3500, TRAVEL_COIN_FLOAT), bankCount(ID.coins)) },
            ...(needLimestone ? [{ id: prepPickId, amount: 1 }] : [{ id: ID.limestone, amount: 1 }]),
            { id: ID.law, amount: Math.min(20, bankCount(ID.law)) },
            { id: ID.air, amount: Math.min(80, bankCount(ID.air)) },
            { id: ID.water, amount: Math.min(20, bankCount(ID.water)) },
            { id: ID.fire, amount: Math.min(20, bankCount(ID.fire)) },
            ...staffPackIds().map(id => ({ id, amount: 1 })),
            ...pickBankFoodPack(4),
        ]);
        await closeBankChecked(q);

        if (needLimestone || stillNeedSpade || needArrows > 0) {
            await safeTeleWithStaff(q, 'varrock tele limestone', 'magic:varrock_teleport', 3212, 3424);
            if (stillNeedSpade) {
                await q.walk('to varrock gen ladder up s13', [{ x: 3214, z: 3411, tol: 1 }]);
                await q.climb('varrock gen ladder up s13', () => q.findLoc(l => l.id === 1747 && l.distance <= 6) ?? { id: 1747, x: 3214, z: 3410 }, /climb-up/i, () => q.lvl() === 1);
                await q.openDoor('varrock gen up door s13', 3216, 3413);
                await q.walk('to varrock gen spade s13', [{ x: 3218, z: 3412, tol: 1 }]);
                const spadeGuard = createOwnKillLootGuard();
                await pickupSafeGroundItem(q, spadeGuard, [ID.spade], {
                    extraAllowlist: [
                        { id: ID.spade, x: 3218, z: 3412, level: 1 },
                        { id: ID.spade, x: 3217, z: 3412, level: 1 },
                    ],
                    timeoutTicks: 25,
                });
                if (!q.has(ID.spade)) throw new Error('Failed picking up Spade in Varrock Gen Store upstairs');
                await q.openDoor('varrock gen up door out s13', 3216, 3413);
                await q.walk('to varrock gen ladder down s13', [{ x: 3214, z: 3411, tol: 1 }]);
                await q.climb('varrock gen ladder down s13', () => q.findLoc(l => l.id === 1746 && l.distance <= 6) ?? { id: 1746, x: 3214, z: 3410 }, /climb-down/i, () => q.lvl() === 0);
            }
            if (needArrows > 0) {
                await q.walk('to lowe arrows s13', [{ x: 3232, z: 3424, tol: 2 }]);
                await buyShopResilient(q, /^lowe$/i, [
                    { id: ID.ironArrow, wantTotal: q.cnt(ID.ironArrow) + needArrows, stackable: true },
                    { id: ID.bronzeArrow, wantTotal: q.cnt(ID.bronzeArrow) + needArrows, stackable: true },
                ]);
            }
            if (needLimestone) {
                await smartTravel(q, 'to limestone rocks', { x: 3369, z: 3499, tol: 3 });
                for (let i = 0; i < 30 && !q.has(ID.limestone); i++) {
                    await q.guard('mine limestone');
                    const rock = q.findLoc(l => (l.id === 4027 || l.id === 4028 || l.id === 4029) && (l.optionsWithIndex ?? []).some((o: any) => /mine/i.test(o.text)));
                    if (rock) {
                        await q.opLoc(rock, q.opIndex(rock, /mine/i));
                        await q.waitUntil(() => q.has(ID.limestone), 12);
                    } else {
                        await waitTicks(q.s, 2);
                    }
                }
                if (!q.has(ID.limestone)) throw new Error('Failed to mine Limestone');
            }
            await safeTeleWithStaff(q, 'ardy tele post limestone', 'magic:ardougne_teleport', 2661, 3301);
            await q.walk('to ardy south bank pre regicide', [{ x: 2655, z: 3283, tol: 2 }]);
            await openBankChecked(q);
        } else {
            await openBankChecked(q);
        }

        // Pack Leg 1 Regicide items (leave 8 Coal + 2nd Rope + Food in bank for Falador Bank swap!)
        await depositAllExceptIds(q, new Set([ID.limestone, ID.spade, ID.ironArrow, ID.bronzeArrow, ID.law, ID.air, ID.water, ID.coins, ID.staffOfAir, ID.staffOfWater]));
        const bisHead = [ID.berserkerHelm, ID.runeFullHelm].find(id => bankCount(id) > 0);
        const bisAmulet = [ID.amuletPower, ID.amuletStr].find(id => bankCount(id) > 0);
        const bisMelee = [ID.dragonLong, ID.excalibur].find(id => bankCount(id) > 0);
        await withdrawIds(q, [
            { id: ID.yewShortbow, amount: 1 },
            ...(bisHead ? [{ id: bisHead, amount: 1 }] : []),
            ...(bisAmulet ? [{ id: bisAmulet, amount: 1 }] : []),
            ...(bankCount(ID.runePlatebody) > 0 ? [{ id: ID.runePlatebody, amount: 1 }] : []),
            ...(bankCount(ID.runePlatelegs) > 0 ? [{ id: ID.runePlatelegs, amount: 1 }] : []),
            ...(bankCount(ID.climbingBoots) > 0 ? [{ id: ID.climbingBoots, amount: 1 }] : []),
        ]);
        await closeBankChecked(q);
        await equipById(q, ID.yewShortbow);
        for (const gearId of [bisHead, bisAmulet, ID.runePlatebody, ID.runePlatelegs, ID.climbingBoots]) {
            if (gearId && q.has(gearId)) await equipById(q, gearId);
        }

        await openBankChecked(q);
        const antiBank = ANTI_LIST.find(id => bankCount(id) > 0);
        const hasBankedCookedRabbit = bankCount(ID.cookedRabbit) > 0;
        const arrowPackId = bankCount(ID.ironArrow) > 0 ? ID.ironArrow : ID.bronzeArrow;
        const needCarryAirStaff = bankCount(ID.air) < 5 && !q.has(ID.staffOfAir) && bankCount(ID.staffOfAir) > 0;
        const needCarryWaterStaff = bankCount(ID.water) < 5 && !q.has(ID.staffOfWater) && bankCount(ID.staffOfWater) > 0;
        const nonFoodWithdraws: Array<{ id: number; amount: number }> = [
            ...(q.has(ID.ironArrow) || q.has(ID.bronzeArrow) ? [] : [{ id: arrowPackId, amount: Math.min(100, bankCount(arrowPackId)) }]),
            ...(needCarryAirStaff ? [{ id: ID.staffOfAir, amount: 1 }] : []),
            ...(needCarryWaterStaff ? [{ id: ID.staffOfWater, amount: 1 }] : []),
            { id: ID.tinderbox, amount: 1 },
            { id: ID.rope, amount: 1 },
            ...(q.has(ID.spade) ? [] : [{ id: ID.spade, amount: 1 }]),
            { id: ID.pestle, amount: 1 },
            { id: ID.pot, amount: 1 },
            { id: ID.wool, amount: 4 },
            { id: ID.steelAxe, amount: 1 },
            ...(bisMelee ? [{ id: bisMelee, amount: 1 }] : []),
            ...(bisMelee !== ID.excalibur && bankCount(ID.excalibur) > 0 ? [{ id: ID.excalibur, amount: 1 }] : []),
            ...(antiBank ? [{ id: antiBank, amount: 1 }] : []),
            ...(bankCount(ID.summons) > 0 ? [{ id: ID.summons, amount: 1 }] : []),
        ];
        const nonFoodSlots = nonFoodWithdraws.reduce((acc, w) => acc + (w.id === ID.wool ? 4 : 1), 0);
        const foodSlotsAvail = Math.max(0, Math.min(8, 28 - q.inv().length - nonFoodSlots));
        await withdrawIds(q, [
            ...nonFoodWithdraws,
            ...pickBankFoodPack(foodSlotsAvail),
        ]);
        await closeBankChecked(q);

        // =====================================================================
        // 2. Execute Regicide (adapted from scripts/generated/quest-regicide.ts)
        // =====================================================================
        await runRegicide(q, pickBankFoodPack, bankCount, withdrawIds, openBankChecked, closeBankChecked, hasBankedCookedRabbit);

        // =====================================================================
        // 3. Verify 99 Agility (998,458 XP) — Wilderness Agility Course (4.1x Barbarian)
        // =====================================================================
        if (q.xp('Agility') < 998_458) {
            recordDiscrepancy(
                SWEEP,
                'Sweep 13 Agility 99 Preset Delta',
                'Guide L385 reaches 99 Agility (1,002,810 XP) on Regicide completion',
                `From bare Lvl 91 preset (573,310 XP), Fremennik (+70,310) + Regicide (+343,750) lands at ${q.xp('Agility')} XP (Lvl ${skillLvl(q, 'Agility')}); continuous S1-11 chain carries +15,440 XP surplus (588,750). Completing remaining ${998_458 - q.xp('Agility')} XP at Wilderness Agility Course`,
                'detail',
                q.T(),
            );
            await runAgility(q.s, {
                course: 'wilderness',
                target: 99,
                maxLaps: 50,
                maxTicks: 4000,
                progressTicks: 180,
                entryTicks: 400,
                potion: false,
                weave: true,
                stop: () => q.hp() <= 0 || q.T() > 26_000,
            }).catch(() => {});
            if (q.xp('Agility') < 998_458 || skillLvl(q, 'Agility') < 99) {
                await safeTeleWithStaff(q, 'camelot tele agil99', 'magic:camelot_teleport', 2757, 3477);
                await runAgility(q.s, {
                    course: 'barbarian',
                    target: 99,
                    maxLaps: 100,
                    maxTicks: 4000,
                    progressTicks: 150,
                    entryTicks: 300,
                    potion: false,
                    weave: true,
                    stop: () => q.hp() <= 0 || q.T() > 26_000,
                }).catch(() => {});
            }
            if (q.xp('Agility') < 998_458 || skillLvl(q, 'Agility') < 99) {
                await q.walk('to barb outpost', [{ x: 2544, z: 3569, tol: 1 }]);
                await q.step('barb gate in', () => {
                    const g = q.findLoc(l => l.x === 2545 && l.z === 3569) ?? { id: 2116, x: 2545, z: 3569 };
                    return q.opLoc(g, 1);
                }, () => x() >= 2546, 10, 4);
                if (z() > 3558) {
                    await q.walk('to barb pipe', [{ x: 2552, z: 3561, tol: 1 }]);
                    await q.step('barb pipe', () => q.opLoc(q.findLoc(l => l.id === 2287) ?? { id: 2287, x: 2552, z: 3559 }, 1), () => z() <= 3558, 12, 4);
                }
                while (q.xp('Agility') < 998_458 || skillLvl(q, 'Agility') < 99) {
                    await q.guard('agil99 barb');
                    await q.walk('to swing', [{ x: 2551, z: 3554, tol: 0 }]);
                    await q.step('barb swing', () => q.opLoc(q.findLoc(l => l.id === 2282) ?? { id: 2282, x: 2551, z: 3550 }, 1), () => z() <= 3549, 10, 4);
                    await q.walk('to log', [{ x: 2551, z: 3546, tol: 0 }]);
                    await q.step('barb log', () => q.opLoc(q.findLoc(l => l.id === 2294) ?? { id: 2294, x: 2550, z: 3546 }, 1), () => x() <= 2542, 16, 4);
                    if (q.xp('Agility') >= 998_458) break;
                    await q.step('barb net', () => q.opLoc(q.findLoc(l => l.id === 2284) ?? { id: 2284, x: 2538, z: 3545 }, 1), () => q.lvl() === 1, 10, 4);
                    await q.step('barb ledge', () => q.opLoc(q.findLoc(l => l.id === 2302) ?? { id: 2302, x: 2535, z: 3547 }, 1), () => x() <= 2532, 12, 4);
                    await q.step('barb ladder', () => q.opLoc(q.findLoc(l => l.id === 3205) ?? { id: 3205, x: 2532, z: 3546 }, 1), () => q.lvl() === 0, 10, 4);
                    for (const wx of [2536, 2539, 2542]) {
                        await q.walk(`to wall ${wx}`, [{ x: wx - 1, z: 3553, tol: 0 }]);
                        await q.step(`wall ${wx}`, () => q.opLoc(q.findLoc(l => l.id === 1948 && l.x === wx) ?? { id: 1948, x: wx, z: 3553 }, 1), () => x() > wx, 10, 4);
                    }
                }
            }
            await safeTeleWithStaff(q, 'ardy tele post agil99', 'magic:ardougne_teleport', 2661, 3301);
        }

        // Clean end bank at East Ardougne South Bank
        await q.walk('to ardy south bank end s13', [{ x: 2655, z: 3283, tol: 2 }]);
        await openBankChecked(q);
        await unequipAll();
        await depositAllExceptIds(q, new Set([]));
        await closeBankChecked(q);

        logCheckpoint(q, SWEEP, tracker, {
            expectedQp: 138,
            expectedCompleted: ['Regicide'],
            expectedStarted: [],
            expectedMinLevels: {
                Attack: 99,
                Strength: 99,
                Defence: 99,
                Agility: 99,
            },
        });

        await q.end(true, `Sweep 13 complete ticks=${q.T()}`);
    } catch (e) {
        await safeEscapeCombat(q.s).catch(() => {});
        recordDiscrepancy(SWEEP, 'Sweep 13 Execution Error', 'Clean completion', String(e), 'bug', q.T());
        await q.fail(String(e));
    }
}

async function runRegicide(
    q: QuestCtx,
    pickBankFoodPack: (want: number) => Array<{ id: number; amount: number }>,
    bankCount: (id: number) => number,
    withdrawIds: (q: QuestCtx, items: Array<{ id: number; amount: number }>) => Promise<void>,
    openBankChecked: (q: QuestCtx) => Promise<void>,
    closeBankChecked: (q: QuestCtx) => Promise<void>,
    hasBankedCookedRabbit = false,
): Promise<void> {
    const LATHAS = { x: 2578, z: 3293 };
    const CASTLE_STAIRS = { id: 1722, x: 2571, z: 3295 };
    const ENTRANCE = { id: 3213, x: 2433, z: 3313 };
    const ROPE = { id: 3340, x: 2443, z: 9718 };
    const SWING = { id: 2276, x: 2460, z: 9699 };
    const LEVER = { id: 3337, x: 2466, z: 9672 };
    const HOLDS = { id: 3365, x: 2395, z: 9559 };
    const VOYAGE_WELL = { id: 4004, x: 2008, z: 4711 };
    const TEMPLE_EXIT = { id: 4007, x: 2312, z: 9623 };
    const IORWERTH = { x: 2205, z: 3252 };
    const TRACKER = { x: 2257, z: 3149 };
    const FOOTPRINTS = { id: 3941, x: 2240, z: 3150 };
    const TAR = { id: 3975, x: 2263, z: 3127 };
    const LOOM = { id: 787, x: 2198, z: 3249 };
    const FURNACE = { id: 2781, x: 2975, z: 3368 };
    const STILL = { id: 4026, x: 2927, z: 3212 };
    const CATAPULT = { id: 3976, x: 2185, z: 3183 };
    const LEG = {
        E_IDRIS: '2298,3209 2284,3212 2270,3209 2267,3205 J:2267,3204:2267,3205>2267,3201 2266,3198',
        IDRIS_I: '2257,3186 2243,3182 2238,3181 P:2235,3181:2238,3181>2234,3181 2221,3184 2211,3198 2209,3201 J:2209,3202:2209,3201>2209,3205 2206,3219 2205,3233 2202,3237 L:2201,3237:2202,3237>2196,3237 2197,3251 2205,3251',
        I_T: '2196,3246 2196,3237 L:2197,3237:2196,3237>2202,3237 2203,3223 2208,3209 2209,3205 J:2209,3204:2209,3205>2209,3201 2219,3187 2231,3178 2239,3164 2253,3152 2257,3150',
        T_I: '2243,3160 2233,3174 2221,3183 2212,3197 2209,3201 J:2209,3202:2209,3201>2209,3205 2206,3219 2205,3233 2202,3237 L:2201,3237:2202,3237>2196,3237 2197,3251 2205,3251',
        T_FP: '2243,3150 2241,3151',
        FP_T: '2255,3151 2257,3150',
        T_TAR: '2257,3136 2263,3128',
        TAR_G: '2254,3142 2241,3148 2240,3149 C:2238,3148:2240,3149>2237,3149 C:2235,3148:2237,3149>2234,3149 C:2232,3148:2234,3149>2231,3149',
        G_CAMP: '2221,3151 2220,3152 W:2220,3153:2220,3152>2220,3155 2217,3159 2217,3160 C:2216,3161:2217,3160>2217,3163 C:2216,3164:2217,3163>2217,3166 C:2216,3167:2217,3166>2217,3169 2204,3178 2191,3176 2188,3171',
        CAMP_I: '2199,3178 2212,3174 2216,3170 2217,3169 C:2216,3167:2217,3169>2217,3166 C:2216,3164:2217,3166>2217,3163 C:2216,3161:2217,3163>2217,3160 2220,3155 W:2220,3153:2220,3155>2220,3152 2230,3148 2231,3149 C:2232,3148:2231,3149>2234,3149 C:2235,3148:2234,3149>2237,3149 C:2238,3148:2237,3149>2240,3149 2240,3163 2232,3177 2220,3186 2210,3200 2209,3201 J:2209,3202:2209,3201>2209,3205 2206,3219 2205,3233 2202,3237 L:2201,3237:2202,3237>2196,3237 2197,3251 2205,3251',
        E_CAMP: '2298,3209 2284,3212 2270,3209 2267,3205 J:2267,3204:2267,3205>2267,3201 2260,3187 2246,3183 2238,3181 P:2235,3181:2238,3181>2234,3181 2237,3167 2240,3153 2240,3150 2240,3149 C:2238,3148:2240,3149>2237,3149 C:2235,3148:2237,3149>2234,3149 C:2232,3148:2234,3149>2231,3149 2221,3151 2220,3152 W:2220,3153:2220,3152>2220,3155 2217,3159 2217,3160 C:2216,3161:2217,3160>2217,3163 C:2216,3164:2217,3163>2217,3166 C:2216,3167:2217,3166>2217,3169 2204,3178 2191,3176 2188,3171',
        CAT_I: '2194,3185 2208,3179 2216,3170 2217,3169 C:2216,3167:2217,3169>2217,3166 C:2216,3164:2217,3166>2217,3163 C:2216,3161:2217,3163>2217,3160 2220,3155 W:2220,3153:2220,3155>2220,3152 2230,3148 2231,3149 C:2232,3148:2231,3149>2234,3149 C:2235,3148:2234,3149>2237,3149 C:2238,3148:2237,3149>2240,3149 2240,3163 2232,3177 2220,3186 2210,3200 2209,3201 J:2209,3202:2209,3201>2209,3205 2206,3219 2205,3233 2202,3237 L:2201,3237:2202,3237>2196,3237 2197,3251 2205,3251',
    };
    const LOC_IDS: Record<string, number[]> = { C: [3937, 3938, 3939, 3998, 3999], L: [3931, 3932, 3933], J: [3925], P: [3922] };
    const COAL_PLAN = '1110001010101000';

    let questDone = false;
    const t0Sub = q.T();
    const off = q.s.onTick(() => {
        if ((q.st()?.gameMessages ?? []).some((m: any) => m.tick >= t0Sub && /quest complete|you have completed the/i.test(m.text))) questDone = true;
        void checkAndCurePoison(q);
    });

    try {
        const s13LootGuard = createOwnKillLootGuard();
        const x = () => q.pos()?.worldX ?? 0;
        const z = () => q.pos()?.worldZ ?? 0;
        const at = (tx: number, tz: number) => x() === tx && z() === tz;
        const use = (id: number, op: number) => q.s.direct({ type: 'useInventoryItem', slot: q.slot(id)!, optionIndex: op, reason: 'SDK' });
        const wield = async (label: string, id: number) => {
            if ((q.st()?.equipment ?? []).some((e: any) => e?.id === id)) return;
            const op = (q.inv().find((i: any) => i.id === id)?.optionsWithIndex ?? []).find((o: any) => /wield|wear/i.test(o.text))?.opIndex ?? 2;
            await q.step(label, () => use(id, op), () => (q.st()?.equipment ?? []).some((e: any) => e?.id === id), 4, 3);
        };
        const msgSince = (re: RegExp, t: number) => (q.st()?.gameMessages ?? []).some((m: any) => m.type === 0 && m.tick >= t && re.test(m.text));
        const drop = async (label: string, ids: number[]) => {
            for (let i = 0; i < 8 && ids.some(id => q.has(id)); i++) {
                const it = q.inv().find((e: any) => ids.includes(e.id));
                if (it) await q.s.direct({ type: 'dropItem', slot: it.slot, reason: 'SDK' });
                await waitTicks(q.s, 1);
            }
        };
        const pickup = async (label: string, id: number, gx: number, gz: number, want = 1) => {
            const c0 = q.cnt(id);
            const lvl = q.lvl();
            const allowlist = id === ID.barrel
                ? [{ id: ID.barrel, x: gx, z: gz, level: lvl }]
                : [];
            for (let i = 0; i < 20 && q.cnt(id) < c0 + want; i++) {
                await q.guard(label);
                const picked = await pickupSafeGroundItem(q, s13LootGuard, [id], {
                    extraAllowlist: allowlist,
                    maxDistance: 6,
                    timeoutTicks: 6,
                });
                if (!picked) await waitTicks(q.s, 1);
            }
        };
        const slide = async (label: string, lx: number, lz: number) => {
            const t0 = q.s.tick();
            await q.step(label, () => q.opLoc(q.locAt(lx, lz) ?? { id: 3309, x: lx, z: lz }, 1), () => msgSince(/step down the other side/i, t0), 20, 4);
            await waitTicks(q.s, 3);
        };
        const cross = async (label: string, lx: number, lz: number, id: number, op: RegExp, done: () => boolean, ticks = 15) => {
            await q.step(label, () => { const l = q.locAt(lx, lz) ?? q.findLoc((k: any) => k.id === id && Math.abs(k.x - lx) <= 1 && Math.abs(k.z - lz) <= 1) ?? { id, x: lx, z: lz }; return q.opLoc(l, q.opIndex(l, op)); }, done, ticks, 4);
            await waitTicks(q.s, 1);
        };
        const bridge = async (label: string, lx: number, lz: number, ax: number, az: number) => {
            await q.walk(`${label} approach`, [{ x: ax, z: az, tol: 0 }]);
            const t0 = q.s.tick();
            await cross(label, lx, lz, 3255, /cross/i, () => msgSince(/manage to cross safely/i, t0), 25);
            await waitTicks(q.s, 2);
        };
        const kill = async (label: string, pick: () => any) => {
            for (let i = 0; i < 6; i++) {
                await q.guard(label);
                const n = pick();
                if (!n) { await waitTicks(q.s, 2); continue; }
                const seenBefore = new Set<string>((q.st()?.groundItems ?? []).map((g: any) => `${g.id}:${g.x}:${g.z}:${g.count ?? 1}`));
                let lastX = n.x;
                let lastZ = n.z;
                s13LootGuard.noteAttacked(q.st(), n, q.T());
                if (n.distance > 2) await q.s.bot.walkTo(n.x, n.z, 2);
                const alive = () => (q.st()?.nearbyNpcs ?? []).some((m: any) => m.index === n.index);
                for (let k = 0; k < 40 && alive(); k++) {
                    await q.guard(label);
                    const cur = (q.st()?.nearbyNpcs ?? []).find((m: any) => m.index === n.index) ?? n;
                    lastX = cur.x;
                    lastZ = cur.z;
                    s13LootGuard.noteAttacked(q.st(), cur, q.T());
                    const engaged = isPlayerTargetingNpc(q.st(), cur.index);
                    if (!engaged) {
                        if (cur.distance > 6 && cur.reachable !== true) await q.s.bot.walkTo(cur.x, cur.z, 4);
                        await q.attack(cur);
                    }
                    await q.waitUntil(() => !alive(), 6);
                }
                if (!alive()) {
                    s13LootGuard.recordKillAt(lastX, lastZ, n.size ?? 1, q.lvl(), q.T(), n.index, n.id, seenBefore);
                    return;
                }
            }
            await q.fail(`kill ${label}`);
        };
        const idrisWait = () => !!q.npc(/^idris$/i) && !q.sawText(/north west of the forest/i);
        const dialogs = async () => {
            if (!q.dialogOpen() && !idrisWait()) return;
            let shut = 0;
            for (let i = 0; i < 150 && shut < 4; i++) {
                if (q.dialogOpen()) { shut = 0; await q.converse([], () => !q.dialogOpen(), 1); } else if (!idrisWait()) shut++;
                await waitTicks(q.s, 1);
            }
        };
        const goTo = async (label: string, tx: number, tz: number, running = true) => {
            for (let k = 0; k < 4 && !at(tx, tz); k++) {
                await q.guard(label);
                await dialogs();
                await q.s.direct({ type: 'walkTo', x: tx, z: tz, running, reason: 'SDK' });
                let still = 0, p0 = '';
                for (let w = 0; w < 30 && !at(tx, tz) && still < 4; w++) {
                    await waitTicks(q.s, 1);
                    if (q.dialogOpen() || idrisWait()) break;
                    const p = `${x()},${z()}`; still = p === p0 ? still + 1 : 0; p0 = p;
                }
            }
            if (!at(tx, tz)) await q.fail(`walk ${label} to ${tx},${tz}`);
        };
        const tw = async (label: string, leg: string) => {
            for (const tok of leg.split(' ')) {
                const m = tok.match(/^([CLJPW]):(\d+),(\d+):(\d+),(\d+)>(\d+),(\d+)$/);
                if (!m) { const [tx, tz] = tok.split(',').map(Number); await goTo(label, tx!, tz!); continue; }
                const [k, lx, lz, fx, fz, dx, dz] = [m[1]!, ...m.slice(2).map(Number)] as [string, number, number, number, number, number, number];
                await goTo(label, fx, fz);
                if (k === 'W') { await goTo(`${label} wire`, dx, dz, false); continue; }
                await q.step(`${label} ${tok}`, async () => {
                    await dialogs();
                    if (at(dx, dz)) return;
                    const l = q.findLoc((o: any) => o.x === lx && o.z === lz && (LOC_IDS[k] ?? []).includes(o.id)) ?? { id: LOC_IDS[k]![0]!, x: lx, z: lz };
                    return q.opLoc(l, 1);
                }, () => at(dx, dz), 14, k === 'P' ? 12 : 4);
                await waitTicks(q.s, 1);
            }
        };

        const pass = async (n: number) => {
            await q.walk(`to city doors ${n}`, [{ x: 2559, z: 3300, tol: 1 }]);
            await q.step(`city doors ${n}`, () => { const d = q.findLoc((l: any) => /door/i.test(l.name) && l.x >= 2557 && l.x <= 2558 && l.z >= 3299 && l.z <= 3300); return d ? q.opLoc(d, q.opIndex(d, /open/i)) : waitTicks(q.s, 1); }, () => x() <= 2556, 12, 4);
            await q.walk(`to entrance ${n}`, [{ x: 2435, z: 3313, tol: 2 }]);
            await q.step(`cave ${n}`, () => q.opLoc(q.locAt(ENTRANCE.x, ENTRANCE.z) ?? ENTRANCE, 1), () => z() > 9000, 15, 4);
            await slide(`slide 1.${n}`, 2478, 9721);
            await slide(`slide 2.${n}`, 2467, 9723);
            await slide(`slide 3.${n}`, 2460, 9720);
            if (!q.has(ID.unlit) && !q.has(ID.lit) && !q.has(ID.unlitBronze) && !q.has(ID.litBronze)) {
                const wornArrows = (q.st()?.equipment ?? []).find((e: any) => e?.id === ID.ironArrow || e?.id === ID.bronzeArrow);
                if (wornArrows && !q.has(ID.ironArrow) && !q.has(ID.bronzeArrow)) {
                    await q.s.bot.unequipItem(wornArrows);
                    await waitTicks(q.s, 2);
                }
                if (!q.has(ID.ironArrow) && !q.has(ID.bronzeArrow)) {
                    await q.fail('out of iron/bronze arrows for fire arrow');
                }
                const shootArrowId = q.has(ID.ironArrow) ? ID.ironArrow : ID.bronzeArrow;
                await q.talk(`koftik cloth ${n}`, /^koftik$/i, [], () => q.has(ID.dampCloth), { x: 2450, z: 9722 }, 40);
                await q.step(`cloth arrow ${n}`, () => q.useOnItem(shootArrowId, ID.dampCloth), () => q.has(ID.unlit) || q.has(ID.unlitBronze), 6, 3);
            }
            if (!q.has(ID.lit) && !q.has(ID.litBronze)) {
                const unlitArrowId = q.has(ID.unlit) ? ID.unlit : ID.unlitBronze;
                await q.step(`light arrow ${n}`, () => q.useOnItem(ID.tinderbox, unlitArrowId), () => q.has(ID.lit) || q.has(ID.litBronze), 4, 3);
            }
            await wield(`bow ${n}`, ID.yewShortbow);
            const litArrowId = q.has(ID.lit) ? ID.lit : ID.litBronze;
            await wield(`lit arrow ${n}`, litArrowId);
            await q.walk(`to shot ${n}`, [{ x: 2447, z: 9722, tol: 0 }]);
            await q.step(`shoot rope ${n}`, () => q.opLoc(q.locAt(ROPE.x, ROPE.z) ?? ROPE, 1), () => x() <= 2442, 20, 3);
            if (q.has(ID.ironArrow) || q.has(ID.bronzeArrow)) {
                await wield(`arrows ${n}`, q.has(ID.ironArrow) ? ID.ironArrow : ID.bronzeArrow);
            }
            await q.styleOnly(`bow ${n}`, 'Ranged');
            await q.walk(`to swing ${n}`, [{ x: 2462, z: 9699, tol: 1 }]);
            await q.step(`swing ${n}`, () => q.useOnLoc(ID.rope, q.locAt(SWING.x, SWING.z) ?? SWING), () => x() >= 2465, 15, 3);
            await slide(`slide 4.${n}`, 2491, 9691);
            await slide(`slide 5.${n}`, 2482, 9679);
            const band = (r: number) => 9673 + 2 * (r - 1);
            const fell = () => z() < 9600;
            const climbOut = async () => {
                await waitTicks(q.s, 2);
                await q.step('hand holds', () => q.opLoc(q.findLoc((l: any) => l.id === HOLDS.id) ?? HOLDS, 1), () => z() > 9600, 10, 4);
                await waitTicks(q.s, 1);
            };
            const tread = async (tiles: Array<[number, number]>): Promise<boolean> => {
                for (const [tx, tz] of tiles) {
                    await q.guard('grid');
                    for (let k = 0; k < 6 && !at(tx, tz) && !fell(); k++) {
                        await q.s.direct({ type: 'walkTo', x: tx, z: tz, running: false, reason: 'SDK' });
                        await q.waitUntil(() => at(tx, tz) || fell(), 4);
                    }
                    await waitTicks(q.s, 1);
                    if (fell()) return true;
                }
                await waitTicks(q.s, 2);
                return fell();
            };
            const east = async (zz: number) => {
                if (fell()) await climbOut();
                for (let k = 0; k < 6 && !at(2477, zz); k++) { await q.s.direct({ type: 'walkTo', x: 2477, z: zz, running: false, reason: 'SDK' }); await q.waitUntil(() => at(2477, zz), 8); }
            };
            const XS = [[2476, 2475, 2474], [2473, 2472, 2471, 2470], [2469, 2468, 2467]];
            const seg = (c: number, r: number, prev?: number): Array<[number, number]> => {
                const t: Array<[number, number]> = [];
                if (prev !== undefined && prev !== r) { const px = XS[c - 1]![XS[c - 1]!.length - 1]!; const d = r > prev ? 1 : -1; for (let zz = band(prev) + d; zz !== band(r) + d; zz += d) t.push([px, zz]); }
                for (const xx of XS[c]!) t.push([xx, band(r)]);
                return t;
            };
            const path: number[] = [];
            for (let col = 0; col < 3; col++) {
                const prev = path[col - 1];
                const lo = prev === undefined ? 1 : Math.max(1, prev - 1), hi = prev === undefined ? 5 : Math.min(5, prev + 1);
                let found = 0;
                for (let r = lo; r <= hi && !found; r++) {
                    if (fell() || x() > 2476) {
                        await east(band(path[0] ?? r));
                        let replay: Array<[number, number]> = [];
                        for (let c = 0; c < path.length; c++) replay = replay.concat(seg(c, path[c]!, path[c - 1]));
                        if (replay.length && await tread(replay)) await q.fail('grid replay fell');
                    }
                    if (await tread(seg(col, r, prev))) continue;
                    found = r;
                }
                if (!found) await q.fail(`grid col ${col + 1}`);
                path.push(found);
            }
            const r3 = band(path[2]!);
            const out: Array<[number, number]> = [[2466, r3]];
            for (let zz = r3 - 1; zz >= 9673; zz--) out.push([2466, zz]);
            if (await tread(out)) await q.fail('grid exit fell');
            await q.step(`lever ${n}`, () => q.opLoc(q.locAt(LEVER.x, LEVER.z) ?? LEVER, 1), () => x() <= 2464, 15, 3);
            await q.walk(`to well ${n}`, [{ x: 2416, z: 9676, tol: 2 }]);
            await q.step(`well ${n}`, () => q.opLoc(q.findLoc((l: any) => l.id === 3264) ?? { id: 3264, x: 2416, z: 9674 }, 1), () => z() < 9665, 12, 3);
            await q.walk(`to cell ${n}`, [{ x: 2393, z: 9656, tol: 0 }]);
            await cross(`cell lock ${n}`, 2393, 9655, 3266, /pick|open/i, () => z() <= 9654);
            await q.step(`mud ${n}`, () => q.useOnLoc(ID.spade, q.findLoc((l: any) => l.id === 3216) ?? { id: 3216, x: 2393, z: 9650 }), () => z() <= 9647, 12, 3);
            await q.walk(`to ledge ${n}`, [{ x: 2375, z: 9644, tol: 0 }]);
            await cross(`ledge ${n}`, 2374, 9644, 3238, /.*/, () => z() <= 9639, 20);
            await q.walk(`to cage door 1.${n}`, [{ x: 2379, z: 9619, tol: 0 }]);
            await cross(`cage door 1.${n}`, 2380, 9619, 3268, /pick|open/i, () => x() >= 2381);
            await q.walk(`to cage door 2.${n}`, [{ x: 2403, z: 9620, tol: 0 }]);
            await cross(`cage door 2.${n}`, 2404, 9620, 3268, /pick|open/i, () => x() >= 2404);
            await q.walk(`to pipe ${n}`, [{ x: 2419, z: 9605, tol: 0 }]);
            await cross(`pipe ${n}`, 2417, 9605, 3237, /.*/, () => x() <= 2413, 25);
            await q.walk(`to unicorn door ${n}`, [{ x: 2375, z: 9610, tol: 1 }]);
            await cross(`unicorn door ${n}`, 2375, 9611, 3219, /.*/, () => z() > 9660, 12);
            await q.walk(`to skull door ${n}`, [{ x: 2370, z: 9718, tol: 1 }]);
            await cross(`skull door ${n}`, 2368, 9717, 3220, /open/i, () => q.lvl() === 1, 15);
            await q.walk(`to bridge north ${n}`, [{ x: 2120, z: 4686, tol: 0 }]);
            await bridge(`bridge north ${n}`, 2121, 4686, 2120, 4686);
            await bridge(`bridge temple 1.${n}`, 2162, 4663, 2162, 4666);
            await bridge(`bridge temple 2.${n}`, 2161, 4654, 2161, 4657);
            await q.walk(`to temple door ${n}`, [{ x: 2145, z: 4647, tol: 1 }]);
            await cross(`temple door ${n}`, 2143, 4647, 3334, /open/i, () => x() < 2100, 12);
            await q.step(`voyage well ${n}`, () => q.opLoc(q.findLoc((l: any) => l.id === VOYAGE_WELL.id) ?? VOYAGE_WELL, 1), () => z() > 9000, 15, 4);
            await q.step(`temple exit ${n}`, () => q.opLoc(q.findLoc((l: any) => l.id === TEMPLE_EXIT.id) ?? TEMPLE_EXIT, 1), () => z() < 4000, 20, 4);
        };

        // 1. King Lathas (stage 2) -> Pass 1
        await q.walk('to castle courtyard s13', [{ x: 2582, z: 3297, tol: 1 }]);
        await q.openDoor('castle door s13', 2576, 3298);
        await q.walk('to castle stairs s13', [{ x: 2572, z: 3295, tol: 1 }]);
        await q.climb('castle stairs up s13', () => q.findLoc(l => l.x === 2571 && l.z === 3295 && /stair/i.test(l.name ?? '')), /climb-up/i, () => q.lvl() === 1);
        await q.walk('to lathas door s13', [{ x: 2574, z: 3293, tol: 1 }]);
        await q.openDoor('lathas door s13', 2575, 3293);
        await q.talk('lathas 1', /^king lathas$/i, [], () => q.sawText(/kill my brother tyras/i), LATHAS, 80);
        await drop('summons', [ID.summons]);
        await q.walk('to lathas door out', [{ x: 2576, z: 3293, tol: 1 }]);
        await q.openDoor('lathas door out', 2575, 3293);
        await q.climb('castle stairs down', () => q.findLoc(l => /stair/i.test(l.name ?? '') && l.distance <= 12), /climb-down|^climb$|walk-down/i, () => q.lvl() === 0);
        await pass(1);

        // 2. Tirannwn Trip 1 + Hunt & Cook 1x Rabbit en route
        await tw('to idris', LEG.E_IDRIS);
        for (let i = 0; i < 40 && !q.sawText(/north west of the forest/i); i++) { await dialogs(); await waitTicks(q.s, 1); }
        await dialogs();
        await tw('to iorwerth', LEG.IDRIS_I);
        if (!q.sawText(/north west of the forest/i)) await q.fail('no idris');

        await q.talk('iorwerth 1', /^lord iorwerth$/i, [], () => q.sawText(/find one of our trackers/i), IORWERTH, 60);
        await goTo('to barrel 1', 2205, 3257);
        await pickup('barrel 1', ID.barrel, 2205, 3257);
        await goTo('to barrel 2', 2208, 3259);
        await pickup('barrel 2', ID.barrel, 2208, 3259);
        await goTo('to loom', 2205, 3251);
        await q.step('loom', () => q.useOnLoc(ID.wool, q.findLoc((l: any) => l.id === LOOM.id) ?? LOOM), () => q.has(ID.cloth), 15, 3);
        await tw('to tracker 1', LEG.I_T);
        await q.talk('tracker 1', /^elf tracker$/i, [], () => q.sawText(/have no time for brigands or outlaws/i), TRACKER, 60);
        await tw('back to iorwerth', LEG.T_I);
        await q.talk('iorwerth 2', /^lord iorwerth$/i, [], () => q.has(ID.pendant), IORWERTH, 60);
        await tw('to tracker 2', LEG.I_T);
        await q.talk('tracker 2', /^elf tracker$/i, [], () => q.sawText(/come and tell me if you find anything/i), TRACKER, 60);
        await drop('pendant', [ID.pendant]);
        await tw('to footprints', LEG.T_FP);
        const t0 = q.s.tick();
        await q.step('footprints', () => q.opLoc(q.findLoc((l: any) => l.id === FOOTPRINTS.id) ?? FOOTPRINTS, 1), () => msgSince(/impassable woodland/i, t0), 10, 3);
        await tw('to tracker 3', LEG.FP_T);
        await q.talk('tracker 3', /^elf tracker$/i, [], () => q.sawText(/know what you're looking for/i), TRACKER, 60);

        await tw('to tar', LEG.T_TAR);
        for (let i = 0; i < 2 && q.has(ID.barrel); i++) {
            const c = q.cnt(ID.tar);
            await q.step(`tar ${i}`, () => q.useOnLoc(ID.barrel, q.locAt(TAR.x, TAR.z) ?? TAR), () => q.cnt(ID.tar) > c, 10, 3);
        }
        await q.step('sulphur', () => q.opLoc(q.locAt(2261, 3130) ?? { id: 3963, x: 2261, z: 3130 }, 1), () => q.has(ID.sulphur), 12, 3);
        await q.step('grind sulphur', () => q.useOnItem(ID.pestle, ID.sulphur), () => q.has(ID.sulphurDust), 6, 3);

        await tw('to old camp crossing', LEG.TAR_G);
        await q.waitUntil(() => !!q.npc(/^tyras guard$/i), 6);
        const PFM = 14;
        const togglePfm = async (on: boolean) => {
            const active = () => !!q.st()?.prayers?.activePrayers?.[PFM];
            if (active() === on) return;
            if (on && (q.st()?.prayers?.prayerPoints ?? 0) <= 0) return;
            await q.step(`pfm ${on ? 'on' : 'off'}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' }), () => active() === on, 4, 2).catch(() => {});
        };
        await togglePfm(true);
        const meleeId = await equipBestOwned(q, [ID.dragonLong, ID.excalibur]);
        if (meleeId !== null) {
            await q.styleOnly('melee guard', 'Attack');
        }
        try {
            await kill('old camp guard', () => q.npc(/^tyras guard$/i));
            // Pick up Rune full helm if cleanly dropped from our own Tyras Guard kill
            if (q.cnt(ID.runeFullHelm) === 0 && q.inv().length < 28) {
                await waitTicks(q.s, 2);
                await pickupSafeGroundItem(q, s13LootGuard, [ID.runeFullHelm], {
                    maxDistance: 8,
                    timeoutTicks: 6,
                });
                if (q.has(ID.runeFullHelm)) await equipBestOwned(q, [ID.runeFullHelm]);
            }
        } finally {
            await togglePfm(false);
        }
        const hasArrowsForRabbit = () =>
            q.has(ID.ironArrow) ||
            q.has(ID.bronzeArrow) ||
            (q.st()?.equipment ?? []).some((e: any) => e?.id === ID.ironArrow || e?.id === ID.bronzeArrow);
        let rabbitMeleeSwapped = false;
        if (hasArrowsForRabbit()) {
            await wield('bow guard', ID.yewShortbow);
            if (q.has(ID.ironArrow) || q.has(ID.bronzeArrow)) {
                await wield('arrows guard', q.has(ID.ironArrow) ? ID.ironArrow : ID.bronzeArrow);
            }
            await q.styleOnly('bow guard', 'Ranged');
        } else {
            await equipBestOwned(q, [ID.dragonLong, ID.excalibur]);
            await q.styleOnly('melee rabbit fallback', 'Attack');
            rabbitMeleeSwapped = true;
        }
        await waitTicks(q.s, 2);

        await tw('to tyras camp', LEG.G_CAMP);
        await q.step('camp crossing', () => q.opLoc(q.findLoc((l: any) => l.id === 3998 && l.x === 2187 && l.z === 3169) ?? { id: 3998, x: 2187, z: 3169 }, 1), () => at(2188, 3168), 14, 4);
        await waitTicks(q.s, 1);
        await q.step('camp crossing back', () => q.opLoc(q.findLoc((l: any) => l.id === 3998 && l.x === 2187 && l.z === 3169) ?? { id: 3998, x: 2187, z: 3169 }, 1), () => at(2188, 3171), 14, 4);
        await tw('camp to iorwerth', LEG.CAMP_I);
        await q.talk('iorwerth 3', /^lord iorwerth$/i, [], () => q.has(ID.book), IORWERTH, 60);
        await drop('book', [ID.book]);

        // Shoot & cook a Tirannwn Rabbit (if not already holding Cooked rabbit) before teleporting to Falador!
        if (!q.has(ID.cookedRabbit) && !hasBankedCookedRabbit) {
            await tw('to rabbit clearing', '2196,3246 2196,3237 L:2197,3237:2196,3237>2202,3237 2208,3217');
            await fastKillAndLoot(q, {
                label: 'hunt-rabbit-s13',
                guard: s13LootGuard,
                npcFilter: n => /^rabbit$/i.test(n.name ?? ''),
                lootIds: [ID.rawRabbit],
                done: () => q.has(ID.rawRabbit),
                recenter: { x: 2208, z: 3217, radius: 6 },
                maxLootDist: 10,
                maxTicks: 200,
                onBeforeTick: async () => {
                    if (!rabbitMeleeSwapped && !hasArrowsForRabbit()) {
                        rabbitMeleeSwapped = true;
                        await equipBestOwned(q, [ID.dragonLong, ID.excalibur]);
                        await q.styleOnly('melee rabbit fallback', 'Attack');
                    }
                },
            });
            if (!q.has(ID.rawRabbit)) await q.fail('failed to get raw rabbit');
            if (!q.has(ID.logs)) {
                const tr = q.findLoc(l => l.reachable && /^tree$/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /chop/i.test(o.text)) && l.distance <= 15);
                if (tr) { await q.opLoc(tr, q.opIndex(tr, /chop/i)); await q.waitUntil(() => q.has(ID.logs), 12); }
            }
            if (q.has(ID.logs)) {
                await q.step('light fire rabbit', () => q.useOnItem(ID.tinderbox, ID.logs), () => !!q.findLoc(l => /^fire$/i.test(l.name ?? '') && l.distance <= 3), 12, 3);
                await q.step('cook rabbit', () => {
                    const fire = q.findLoc(l => /^fire$/i.test(l.name ?? '') && l.distance <= 4);
                    return fire ? q.useOnLoc(ID.rawRabbit, fire) : waitTicks(q.s, 1);
                }, () => q.has(ID.cookedRabbit) || !q.has(ID.rawRabbit), 12, 3);
            }
        }

        // 3. Falador Furnace -> Bank -> Rimmington Still -> Bomb -> Ardougne
        await safeTeleWithStaff(q, 'falador teleport', 'magic:falador_teleport', 2965, 3378, { walkFallback: false });
        await q.walk('to furnace', [{ x: 2974, z: 3369, tol: 2 }]);
        await q.step('quicklime', () => q.useOnLoc(ID.limestone, q.findLoc((l: any) => l.id === FURNACE.id) ?? FURNACE), () => q.has(ID.quicklime), 12, 3);
        await q.step('grind quicklime', () => q.useOnItem(ID.pestle, ID.quicklime), () => q.has(ID.limeDust), 6, 3);
        // Fallback: cook raw rabbit at Falador West if Tirannwn clearing lacked a reachable Tree
        if (q.has(ID.rawRabbit) && !q.has(ID.cookedRabbit)) {
            await q.walk('to fally trees', [{ x: 2948, z: 3356, tol: 2 }]);
            for (let t = 0; t < 20 && !q.has(ID.logs); t++) {
                const tr = q.findLoc(l => l.reachable && /^tree$/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /chop/i.test(o.text)));
                if (tr) { await q.opLoc(tr, q.opIndex(tr, /chop/i)); await q.waitUntil(() => q.has(ID.logs), 10); }
                else await waitTicks(q.s, 1);
            }
            if (q.has(ID.logs)) {
                await q.step('light fire rabbit fally', () => q.useOnItem(ID.tinderbox, ID.logs), () => !!q.findLoc(l => /^fire$/i.test(l.name ?? '') && l.distance <= 3), 12, 3);
                await q.step('cook rabbit fally', () => {
                    const fire = q.findLoc(l => /^fire$/i.test(l.name ?? '') && l.distance <= 4);
                    return fire ? q.useOnLoc(ID.rawRabbit, fire) : waitTicks(q.s, 1);
                }, () => q.has(ID.cookedRabbit), 12, 3);
            }
        }
        await drop('pestle', [ID.pestle, ID.limestone, ID.steelAxe]);

        await q.walk('to falador bank', [{ x: 2946, z: 3368, tol: 1 }]);
        await openBankChecked(q);
        // Deposit food temporarily to make room for 8 Coal + Rope
        for (const f of [ID.excalibur, ...FOOD_LIST]) {
            if (q.has(f)) { await q.s.bot.depositItem(q.inv().find((i: any) => i.id === f)!, -1); await waitTicks(q.s, 1); }
        }
        await withdrawIds(q, [
            { id: ID.coal, amount: 8 },
            { id: ID.rope, amount: 1 },
            ...(q.has(ID.cookedRabbit) ? [] : [{ id: ID.cookedRabbit, amount: 1 }]),
        ]);
        {
            const free = 28 - q.inv().length;
            if (free > 0) {
                const food = pickBankFoodPack(free);
                if (food.length > 0) await withdrawIds(q, food);
            }
        }
        await closeBankChecked(q);

        await smartTravel(q, 'to rimmington', { x: 2932, z: 3214, tol: 1 });
        await q.openDoor('chemist door', 2932, 3213);
        await q.walk('to still', [{ x: 2927, z: 3211, tol: 1 }]);
        const click = (com: number) => q.s.direct({ type: 'clickComponent', componentId: componentId(`regicide_still:com_${com}`), reason: 'SDK' });
        for (let attempt = 0; attempt < 2 && !q.has(ID.naphtha) && q.has(ID.tar); attempt++) {
            const t0s = q.s.tick();
            await q.step(`still ${attempt}`, () => q.useOnLoc(ID.tar, q.findLoc((l: any) => l.id === STILL.id) ?? STILL), () => msgSince(/add the coal tar to the still/i, t0s), 12, 3);
            await waitTicks(q.s, 1);
            await click(130); await waitTicks(q.s, 1);
            await click(132); await waitTicks(q.s, 1);
            await click(132); await waitTicks(q.s, 2);
            for (const c of COAL_PLAN) {
                if (c === '1') await click(120);
                await waitTicks(q.s, 2);
            }
            await waitTicks(q.s, 12);
            await q.s.sdk.sendCloseModal();
            await q.waitUntil(() => q.has(ID.naphtha), 4);
        }
        if (!q.has(ID.naphtha)) await q.fail('no naphtha');

        await q.step('mix quicklime', () => q.useOnItem(ID.limeDust, ID.naphtha), () => q.has(ID.mixQ), 6, 3);
        await q.step('mix sulphur', () => q.useOnItem(ID.sulphurDust, ID.mixQ), () => q.has(ID.lid), 6, 3);
        await q.step('fuse', () => q.useOnItem(ID.cloth, ID.lid), () => q.has(ID.fused), 6, 3);
        await drop('still junk', [ID.tar, ID.barrel, ID.coal]);

        // 4. Ardougne -> Restock Food -> Pass 2 -> Catapult -> Arianwyn -> King Lathas
        await safeTeleWithStaff(q, 'ardougne teleport 1', 'magic:ardougne_teleport', 2661, 3301);
        await q.walk('to ardy south bank pass2', [{ x: 2655, z: 3283, tol: 2 }]);
        await openBankChecked(q);
        {
            const wantFood = 12 - FOOD_LIST.reduce((acc, id) => acc + q.cnt(id), 0);
            const free = 26 - q.inv().length;
            const takeCap = Math.min(wantFood, free);
            if (takeCap > 0) {
                const food = pickBankFoodPack(takeCap);
                if (food.length > 0) await withdrawIds(q, food);
            }
        }
        await closeBankChecked(q);
        await pass(2);
        await tw('to catapult', LEG.E_CAMP);
        await q.walk('to lazy guard', [{ x: 2183, z: 3184, tol: 1 }]);
        const lazy = () => (q.st()?.nearbyNpcs ?? []).filter((n: any) => n.id === 1205).sort((a: any, b: any) => a.distance - b.distance)[0];
        await q.step('rabbit', async () => {
            const g = lazy();
            if (!q.dialogOpen() && g) { await q.useOnNpc(ID.cookedRabbit, g); await q.waitUntil(() => q.dialogOpen(), 12); }
            await q.converse([], () => !q.has(ID.cookedRabbit), 8);
        }, () => !q.has(ID.cookedRabbit), 4, 4);
        await q.converse([], () => !q.dialogOpen(), 20);
        await q.step('catapult', () => q.useOnLoc(ID.fused, q.findLoc((l: any) => l.id === CATAPULT.id) ?? CATAPULT), () => !q.has(ID.fused), 15, 3);
        await q.waitUntil(() => at(2183, 3185), 30);
        await waitTicks(q.s, 4);

        await tw('catapult to iorwerth', LEG.CAT_I);
        await q.talk('iorwerth 4', /^lord iorwerth$/i, [], () => q.has(ID.message), IORWERTH, 60);
        await safeTeleWithStaff(q, 'ardougne teleport 2', 'magic:ardougne_teleport', 2661, 3301, { walkFallback: false });
        for (let k = 0; k < 4 && !q.sawText(/deliver your message, act normal/i); k++) {
            if (k > 0 && !q.npc(/^arianwyn$/i)) await goTo('out of arianwyn zone', 2595, 3297);
            await q.walk('to arianwyn zone', [{ x: 2589 - k, z: 3297, tol: 0 }]);
            for (let i = 0; i < 50 && !q.sawText(/deliver your message, act normal/i); i++) {
                if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 1);
                else if (i > 12 && !q.npc(/^arianwyn$/i)) break;
                await waitTicks(q.s, 1);
            }
        }
        if (!q.sawText(/deliver your message, act normal/i)) await q.fail('no arianwyn');
        await q.converse([], () => !q.dialogOpen(), 10);

        await q.walk('to castle stairs', [{ x: CASTLE_STAIRS.x + 1, z: CASTLE_STAIRS.z, tol: 1 }]);
        await q.climb('castle stairs up', () => q.findLoc(l => /stair/i.test(l.name ?? '') && l.distance <= 12), /climb-up|^climb$|walk-up/i, () => q.lvl() === 1);
        await q.walk('to lathas door 2', [{ x: 2574, z: 3293, tol: 1 }]);
        await q.openDoor('lathas door 2', 2575, 3293);
        await q.talk('lathas 2', /^king lathas$/i, [], () => questDone, LATHAS, 120, true);
        await q.converse([], () => !q.dialogOpen(), 10);
        await q.walk('to lathas door out 2', [{ x: 2576, z: 3293, tol: 1 }]);
        await q.openDoor('lathas door out 2', 2575, 3293);
        await q.climb('castle stairs down 2', () => q.findLoc(l => /stair/i.test(l.name ?? '') && l.distance <= 12), /climb-down|^climb$|walk-down/i, () => q.lvl() === 0);
    } finally {
        off();
    }
}

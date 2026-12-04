// Strict Ironman live run, quest sweep 7 (stage module for run-module.ts): its receipt passes at 85 quest points or
// more (stage-receipt.ts).

import { waitTicks } from '../../packages/core/src/ticks';
import { componentId } from '../../packages/core/src/logout';
import { CHOICE_ROOTS, CONTINUE_ROOTS, createBurstPageRecorder } from '../../scripts/generated/quest-lib';
import { completeTotem } from '../../scripts/generated/quest-totem';
import { BRIMHAVEN_ARENA } from '../../packages/workers/src/agility/courses';
import * as pf from '../../vendor/rs-sdk/sdk/pathfinding';
import type { RunnerContext } from '../ironman-live-test/runner';
import {
    GLOBAL_IRONMAN_STACKABLE_LOOT,
    GLOBAL_IRONMAN_STACKABLE_SET,
    batchProcess5PerTick,
    bestOwnedPickaxeId,
    buyAcrossShopsFallback,
    buyShopResilient,
    createOwnKillLootGuard,
    fastKillAndLoot,
    hasAnyOwnedPickaxe,
    isNpcTargetingMe,
    isNpcTargetingOtherPlayer,
    isPlayerTargetingNpc,
    pickupSafeGroundItem,
    rechargePrayerOptimal,
    resolveSelfSlot,
    runecraftRunePack,
    safeEscapeCombat,
    safeTeleWithStaff,
} from './live-safety';

const SWEEP = 7;

export async function run(ctx: RunnerContext): Promise<void> {
    const {
        attachTracker,
        itemId,
        recordDiscrepancy,
        skillLvl,
        questStateOf,
        openBankChecked,
        closeBankChecked,
        logCheckpoint,
    } = ctx.helpers;

    const ID = {
        coins: 995,
        gamesNecklace: 3853,
        ringDueling: 2552,
        shortbow: itemId('shortbow'),
        ogreBow: 2883,
        bronzeArrow: itemId('bronze_arrow'),
        ironArrow: 884,
        ogreArrow: 2866,
        ogreShaft: 2864,
        wolfBones: itemId('wolf_bones'),
        feather: itemId('feather'),
        acheyLogs: 2862,
        chisel: itemId('chisel'),
        knife: itemId('knife'),
        steelAxe: itemId('steel_axe'),
        bronzePick: itemId('bronze_pickaxe'),
        tinderbox: itemId('tinderbox'),
        pestle: itemId('pestle_and_mortar'),
        unlitCandle: itemId('unlit_candle'),
        litCandle: itemId('lit_candle'),
        rope: 954,
        staffFire: 1387,
        staffWater: 1383,
        staffAir: 1381,
        silverlight: 2402,
        amuletAccuracy: 1478,
        gnomeAmulet: 589,
        leatherGloves: 1059,
        barcrawlCard: 455,
        // Runes
        air: itemId('airrune'),
        water: itemId('waterrune'),
        earth: itemId('earthrune'),
        fire: itemId('firerune'),
        mind: itemId('mindrune'),
        chaos: itemId('chaosrune'),
        death: itemId('deathrune'),
        law: itemId('lawrune'),
        nature: itemId('naturerune'),
        blood: itemId('bloodrune'),
        // Taverley + Herbs + Final S7 Keepers
        jailKey: 1591,
        dustyKey: 1590,
        dragonBones: 536,
        batBones: 530,
        groundBatBones: 2391,
        vialEmpty: 229,
        vialWater: 227,
        antipoison1: 179,
        unidGuam: 199,
        unidHarralander: 205,
        unidRanarr: 207,
        guamLeaf: 249,
        harralander: 255,
        ranarrWeed: 257,
        toadflax: 2998,
        ticket: 2996,
        swordfish: 373,
        lobster: 379,
        // Food
        bread: itemId('bread'),
        cake: 1891,
        cake23: 1893,
        cakeSlice: 1895,
        chocSlice: 1901,
        chocCake: 1897,
        stew: 2003,
        // Observatory
        plank: itemId('plank'),
        bronzeBar: itemId('bronze_bar'),
        moltenGlass: itemId('molten_glass'),
        lensMould: 602,
        lens: 603,
        keepKey: itemId('keep_key'),
        // Chompy
        onion: 1957,
        tomato: 1982,
        equaLeaves: 2128,
        potato: 1942,
        cabbage: 1965,
        bellowsEmpty: 2871,
        bellows3: 2872,
        bellows2: 2873,
        bellows1: 2874,
        bloatedToad: 2875,
        rawChompy: 2876,
        cookedChompy: 2878,
        cookedSChompy: 2882,
        swampToad: 2150,
        // Watchtower
        jangerberries: 247,
        fingernails: 2384,
        wtRobe: 2385,
        wtArmour: 2386,
        wtDagger: 2387,
        wtEyePatch: itemId('watch_eye_patch'),
        relicPart1: 2373,
        relicPart2: 2374,
        relicPart3: 2375,
        ogreRelic: 2372,
        skavidMap: 2376,
        tobanKey: 2378,
        stolenGold: 2393,
        ogreTooth: itemId('ogretooth'),
        rockCake: 2379,
        nightshade: 2398,
        crystal1: 2380,
        crystal2: 2381,
        crystal3: 2382,
        crystal4: 2383,
        shamanRobe: 2397,
        battlestaff: 1391,
        bronzeSword: 1277,
        guamVial: 91,
        guamJangerVial: 2390,
        ogrePotion: 2394,
        magicOgrePotion: 2395,
        wtScroll: 2396,
        goldBar: 2357,
        // Biohazard
        distillator: 420,
        plagueSample: 418,
        touchPaper: 419,
        ethenea: 415,
        liquidHoney: 416,
        sulphuricBroline: 417,
        priestGown: 426,
        priestRobe: 428,
    };

    const FOOD_IDS = [ID.swordfish, ID.lobster, ID.cake, ID.cake23, ID.chocCake, ID.stew, ID.cakeSlice, ID.chocSlice, ID.bread];

    const q = await ctx.openQuest({
        cap: 45000,
        eatAt: 42,
        food: FOOD_IDS,
        reservedFood: {
            [ID.onion]: 10,
            [ID.tomato]: 10,
            [ID.equaLeaves]: 10,
            [ID.potato]: 10,
            [ID.cabbage]: 10,
            [ID.jangerberries]: 10,
            [ID.rockCake]: 10,
            [ID.cookedSChompy]: 10,
            [ID.cookedChompy]: 10,
            [ID.swampToad]: 10,
            [ID.bloatedToad]: 10,
            [ID.swordfish]: 10,
            [ID.lobster]: 10,
        },
        burst: true,
        keepAlive: true,
    });
    const tracker = attachTracker(q);

    try {
        const pos = () => q.pos();
        const x = () => pos()?.worldX ?? 0;
        const z = () => pos()?.worldZ ?? 0;
        const lvl = () => pos()?.level ?? 0;
        const worn = (id: number) => (q.st()?.equipment ?? []).some((e: any) => e.id === id);
        const closeDlg = async () => {
            if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 10).catch(() => {});
        };
        const availBank = (id: number) => q.st()?.bank?.items?.find((b: any) => b.id === id)?.count ?? 0;
        const bestAmulet = () => (worn(ID.amuletAccuracy) || q.has(ID.amuletAccuracy) || availBank(ID.amuletAccuracy) > 0)
            ? ID.amuletAccuracy
            : (worn(ID.gnomeAmulet) || q.has(ID.gnomeAmulet) || availBank(ID.gnomeAmulet) > 0)
                ? ID.gnomeAmulet
                : null;
        const bestMelee = () => [ID.silverlight, ID.battlestaff, ID.bronzeSword]
            .find(id => worn(id) || q.has(id) || availBank(id) > 0) ?? null;
        const pfmOn = () => !!q.st()?.prayers?.activePrayers?.[14];
        const pfMagicOn = () => !!q.st()?.prayers?.activePrayers?.[12];
        const prayerPts = () => q.st()?.prayers?.prayerPoints ?? 0;
        const setPfm = async (on: boolean) => {
            console.log(`[PFM] req=${on} cur=${pfmOn()} pts=${prayerPts()} t=${q.T()}`);
            if (pfmOn() === on || (on && prayerPts() <= 0)) return;
            await q.step(`pfm ${on ? 'on' : 'off'}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: 14, reason: 'SDK' }), () => pfmOn() === on, 4, 3);
        };
        const setPfMagic = async (on: boolean) => {
            console.log(`[PFMAGIC] req=${on} cur=${pfMagicOn()} pts=${prayerPts()} t=${q.T()}`);
            if (pfMagicOn() === on || (on && prayerPts() <= 0)) return;
            await q.step(`pfmagic ${on ? 'on' : 'off'}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: 12, reason: 'SDK' }), () => pfMagicOn() === on, 4, 3);
        };
        const wear = async (id: number) => {
            if (worn(id)) return;
            const item = q.inv().find((i: any) => i.id === id);
            if (!item) throw new Error(`Missing item to wear: ${id}`);
            const op = (item.optionsWithIndex ?? []).find((o: any) => /wear|wield/i.test(o.text))?.opIndex ?? 2;
            await q.step(`wear ${id}`, () => q.s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: op, reason: 'SDK' }), () => worn(id), 6, 3);
        };
        const unequipAll = async () => {
            const equipped = [...(q.st()?.equipment ?? [])];
            if (equipped.length === 0) return;
            await batchProcess5PerTick(q, equipped, (eq: any) =>
                q.s.direct({ type: 'useEquipmentItem', slot: eq.slot, optionIndex: 1, reason: 'SDK 5/t unequip' }));
        };
        const depositAllExcept = async (keep: ReadonlySet<number>) => {
            await ctx.helpers.depositAllExceptIds(q, keep);
        };
        const withdrawFood = async (targetTotal: number, allowIds = [ID.swordfish, ID.lobster, ID.cake, ID.chocCake, ID.cake23, ID.stew, ID.bread, ID.cakeSlice, ID.chocSlice]) => {
            await openBankChecked(q);
            const curFood = () => allowIds.reduce((s, id) => s + q.cnt(id), 0);
            for (const id of allowIds) {
                const need = targetTotal - curFood();
                if (need <= 0) break;
                const entry = (q.st()?.bank?.items ?? []).find((b: any) => b.id === id);
                if (entry && entry.count > 0) {
                    const take = Math.min(need, entry.count);
                    const c0 = q.cnt(id);
                    await q.s.bot.withdrawItem(entry, take);
                    await q.waitUntil(() => q.cnt(id) >= c0 + take, 10);
                }
            }
        };
        const eatTo = async (minHp: number) => {
            const targetHp = Math.min(minHp, skillLvl(q, 'Hitpoints'));
            for (let i = 0; i < 12 && q.hp() < targetHp; i++) {
                const ed = q.inv().find((it: any) => [ID.swordfish, ID.lobster, ID.cake, ID.chocCake, ID.cake23, ID.stew, ID.bread, ID.cakeSlice, ID.chocSlice].includes(it.id));
                if (!ed) break;
                await q.s.direct({ type: 'useInventoryItem', slot: ed.slot, optionIndex: 1, reason: 'SDK' });
                await waitTicks(q.s, 3);
            }
        };
        const prayAt = async (label: string, ax: number, az: number) => {
            await rechargePrayerOptimal(q, { fallbackAltar: { id: 409, x: ax, z: az } });
            console.log(`[PRAY_AT] ${label} pts=${prayerPts()} t=${q.T()}`);
        };
        const lootGuard = createOwnKillLootGuard();
        q.s.onTick(() => lootGuard.observe(q.st(), q.T()));
        const ground = (id: number | readonly number[]): any => {
            lootGuard.observe(q.st(), q.T());
            return lootGuard.findSafeLoot(q.st(), id, q.T());
        };
        const safePickup = (ids: number | readonly number[], timeoutTicks = 8) =>
            pickupSafeGroundItem(q, lootGuard, ids, { timeoutTicks });
        const stampBarcrawl = async (label: string, npcRe: RegExp, hx: number, hz: number) => {
            const signRe = /sign(s|ing)? (your|2) (barcrawl )?cards?|scrawls his signature|already.*barcrawl/i;
            const drinkRe = /^(you buy|the bartender (hands|serves|gives) you)|gives you|serves you|hands you|passes you|pours|liverbane|fire toad|dragon bitter|supergrog/i;
            const sign0 = q.msgCount(signRe);
            const drink0 = q.msgCount(drinkRe);
            await q.talk(label, npcRe, [/alfred grimhand/i], () => q.msgCount(signRe) > sign0 || q.msgCount(drinkRe) > drink0, { x: hx, z: hz }, 40);
            await q.waitUntil(() => q.msgCount(signRe) > sign0, 20);
            await closeDlg();
            if (q.msgCount(signRe) <= sign0) throw new Error(`${label}: no barcrawl signature`);
        };
        const charter = async (label: string, targetNpcRe: RegExp, tx: number, tz: number, talkOpts: RegExp[] = [/yes/i, /ok/i, /brimhaven|port sarim|ardougne/i]) => {
            await q.talk(label, targetNpcRe, talkOpts, () => q.near(tx, tz, 25), { x: x(), z: z() }, 30);
            await closeDlg();
            // Cross gangplank if boarded onto level 1 deck
            if (lvl() === 1) {
                await q.climb(`${label} gangplank`, () => q.findLoc(l => /gangplank/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /cross/i.test(o.text))), /cross/i, () => lvl() === 0);
            }
        };

        // =========================================================================
        // 0. [Sweep 7 Entry Check -> Buy Feathers / Vial of Water -> Taverley Dungeon]
        // =========================================================================
        recordDiscrepancy(
            SWEEP,
            'Sweep 7 Entry Missing Vial of Water, Feathers Check & Priest Gown Top (Guide L280-292)',
            'Guide L280-292 assumes Vial of water (Watch Tower potion), Feathers (Big Chompy Bird Hunting), Guam leaf, and Priest gown top (426) for Biohazard without listing where to buy/loot them',
            'Ensure Feathers >= 150 (Gerrant in Port Sarim if absent), buy 1x Vial of water at Jatix (2899,3427) in Taverley, farm 1x Guam + 1x Harralander + 2x Ranarr at Yanille Chaos Druids, and buy Priest gown (426) at SE Varrock Asyff (3281,3398) / Thessalia before Guidor',
            'bug',
            q.T(),
        );

        const hasReadyBdRanged = (q.has(ID.shortbow) || worn(ID.shortbow))
            && (worn(ID.ironArrow) || worn(ID.bronzeArrow) || q.has(ID.ironArrow) || q.has(ID.bronzeArrow));
        const resumedAtBlueDragon = z() > 9000
            && q.near(2895, 9795, 25)
            && q.has(ID.dustyKey)
            && q.has(ID.groundBatBones)
            && q.cnt(ID.batBones) >= 2
            && q.hp() >= 60
            && hasReadyBdRanged
            && !q.has(ID.dragonBones)
            && questStateOf(q, 'Watch Tower') !== 'complete';

        let needTaverley = resumedAtBlueDragon;
        let tavAmu = bestAmulet();
        let skipCamelotPrep = false;
        if (!resumedAtBlueDragon) {
            // If resuming inside Ogre Enclave (Watch Tower), dynamically dodge Blue Dragons (id=55, size=4) to Enclave exit.
            if (lvl() === 0 && x() >= 2560 && x() <= 2630 && z() >= 9390 && z() <= 9480) {
                console.log(`[RESUME] Exiting Ogre Enclave dragon-safe from ${x()},${z()} hp=${q.hp()} t=${q.T()}`);
                await setPfm(false);
                await setPfMagic(false);
                for (let step = 0; step < 60 && lvl() === 0 && x() >= 2560 && x() <= 2630 && z() >= 9390 && z() <= 9480; step++) {
                    if (q.cheb(2598, 9468) <= 3) {
                        const ex = q.findLoc(l => l.id === 2813 && l.x === 2598 && l.z === 9468) ?? { id: 2813, x: 2598, z: 9468 };
                        await q.opLoc(ex, 1);
                        await q.waitUntil(() => z() < 4000, 4);
                        continue;
                    }
                    const curX = x(), curZ = z();
                    const dragons: any[] = (q.st()?.nearbyNpcs ?? []).filter((n: any) => n.id === 55);
                    const minDragonDist = (tx: number, tz: number) => {
                        if (dragons.length === 0) return 99;
                        let bestD = 99;
                        for (const d of dragons) {
                            const dx0 = d.tileX ?? d.x ?? 0;
                            const dz0 = d.tileZ ?? d.z ?? 0;
                            const dx = tx < dx0 ? dx0 - tx : tx > dx0 + 3 ? tx - (dx0 + 3) : 0;
                            const dz = tz < dz0 ? dz0 - tz : tz > dz0 + 3 ? tz - (dz0 + 3) : 0;
                            bestD = Math.min(bestD, Math.max(dx, dz));
                        }
                        return bestD;
                    };
                    const candidates: Array<{ x: number; z: number }> = [
                        { x: 2582, z: 9451 },
                        { x: 2582, z: 9461 },
                        { x: 2598, z: 9461 },
                        { x: 2598, z: 9467 },
                    ];
                    for (const dist of [2, 4, 6]) {
                        for (let ux = -1; ux <= 1; ux++) {
                            for (let uz = -1; uz <= 1; uz++) {
                                if (ux === 0 && uz === 0) continue;
                                candidates.push({ x: curX + ux * dist, z: curZ + uz * dist });
                            }
                        }
                    }
                    let bestCand: { x: number; z: number } | null = null;
                    let bestScore = -1e9;
                    const startClearance = minDragonDist(curX, curZ);
                    for (const c of candidates) {
                        let wps: Array<{ x: number; z: number }> = [];
                        try { wps = pf.findLongPath(0, curX, curZ, c.x, c.z, 80); } catch { wps = []; }
                        const end = wps[wps.length - 1];
                        if (!end || end.x !== c.x || end.z !== c.z) continue;
                        let px = curX, pz = curZ, minStepD = startClearance;
                        let stepsLeft = 4;
                        for (const wp of wps) {
                            while ((px !== wp.x || pz !== wp.z) && stepsLeft > 0) {
                                px += Math.sign(wp.x - px);
                                pz += Math.sign(wp.z - pz);
                                minStepD = Math.min(minStepD, minDragonDist(px, pz));
                                stepsLeft--;
                            }
                            if (stepsLeft <= 0) break;
                        }
                        const dGoal = Math.max(Math.abs(end.x - 2598), Math.abs(end.z - 9467));
                        let score = -20 * dGoal + 30 * Math.min(6, startClearance) + 40 * Math.min(6, minStepD);
                        if (minStepD <= 1) score -= 10000;
                        else if (minStepD <= 2) score -= 1500;
                        if (score > bestScore) { bestScore = score; bestCand = end; }
                    }
                    const dest = bestCand ?? { x: 2598, z: 9467 };
                    await q.s.direct({ type: 'walkTo', x: dest.x, z: dest.z, running: true, reason: 'SDK enclave dragon-safe exit' });
                    await waitTicks(q.s, 1);
                }
                if (z() >= 4000) throw new Error(`Failed dragon-safe enclave exit at ${x()},${z()} hp=${q.hp()}`);
            }
            // If resuming anywhere inside Gu'Tanoth walled city/pockets (e.g. jumpPocket 2531,3026), exit via battlement/bridge/gate2 first.
            if (lvl() === 0 && x() >= 2490 && x() <= 2560 && z() >= 3005 && z() < 3064) {
                if (x() >= 2526 && x() <= 2550 && z() >= 3028 && z() <= 3040) {
                    await q.step('boot chasm jump back', () => {
                        const j = q.findLoc(l => l.id === 2831 && l.x === 2531 && l.z === 3029) ?? { id: 2831, x: 2531, z: 3029 };
                        return q.opLoc(j, 1);
                    }, () => z() <= 3027, 15, 4);
                }
                if (x() >= 2536 && x() <= 2560 && z() >= 3005 && z() <= 3027) {
                    await q.walk('boot epocket gate', [{ x: 2549, z: 3027, tol: 0 }]);
                    await q.step('boot east gate out', () => {
                        const g = q.findLoc(l => l.id === 2787 && l.x === 2549 && l.z === 3028) ?? { id: 2787, x: 2549, z: 3028 };
                        return q.opLoc(g, 1);
                    }, () => z() >= 3028, 15, 4);
                }
                if (x() >= 2508 && x() <= 2535 && z() >= 3005 && z() <= 3027) {
                    if (prayerPts() >= 5) await setPfm(true);
                    await q.walk('boot battlement east', [{ x: 2508, z: 3011, tol: 0 }]);
                    await q.step('boot battlement back', () => {
                        const b = q.findLoc(l => l.id === 2832 && l.x === 2507 && l.z === 3011) ?? { id: 2832, x: 2507, z: 3011 };
                        return q.opLoc(b, 1);
                    }, () => x() <= 2506, 15, 4);
                }
                if (x() < 2525 && z() < 3064) {
                    if (prayerPts() >= 5) await setPfm(true);
                    if (z() < 3024) {
                        await q.walk('boot bridge out of south city', [
                            { x: 2502, z: 3012, tol: 1 },
                            { x: 2501, z: 3017, tol: 1 },
                            { x: 2500, z: 3024, tol: 1 },
                            { x: 2500, z: 3037, tol: 2 },
                            { x: 2499, z: 3043, tol: 2 },
                            { x: 2500, z: 3053, tol: 2 },
                            { x: 2500, z: 3061, tol: 2 },
                            { x: 2503, z: 3062, tol: 1 },
                        ]);
                    } else {
                        await q.dash('escape gutanoth west gate', 2503, 3062, 1, 30);
                    }
                    await q.step('open gutanoth west gate out', () => {
                        const g = q.findLoc(l => l.id === 2788 && l.x === 2504 && l.z === 3062) ?? { id: 2788, x: 2504, z: 3062 };
                        return q.opLoc(g, 1);
                    }, () => x() >= 2504, 15, 4);
                    await setPfm(false);
                }
            }
            // If resuming underground (e.g. Taverley Dungeon z > 9000), climb out first before walking to bank.
            if (z() > 9000) {
                await setPfm(false);
                await setPfMagic(false);
                await q.walk('to taverley exit ladder up', [{ x: 2884, z: 9798, tol: 3 }]);
                await q.climb('taverley ladder up exit', () => q.findLoc(l => /ladder/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => z() < 9000);
            }

            // Sweep 6 ends at Gnome Stronghold Bank (2445,3425,1); on resume pick nearest bank.
            if (q.near(2445, 3425, 15)) {
                await q.walk('to gnome bank entry s7', [{ x: 2445, z: 3425, tol: 2 }]);
            } else if (q.near(3222, 3218, 80)) {
                await q.walk('to draynor bank entry s7', [{ x: 3092, z: 3243, tol: 2 }]);
            } else if (q.near(2930, 3400, 120)) {
                await q.walk('to falador west bank entry s7', [{ x: 2946, z: 3368, tol: 2 }]);
            } else if (q.near(2611, 3092, 90)) {
                await q.walk('to yanille bank entry s7', [{ x: 2611, z: 3092, tol: 2 }]);
            } else {
                await q.walk('to seers bank entry s7', [{ x: 2724, z: 3493, tol: 2 }]);
            }
            await unequipAll();
            await openBankChecked(q);
            await depositAllExcept(new Set([ID.coins]));
            const hasFeathers = availBank(ID.feather);
            const lawAvail = availBank(ID.law);
            const airAvail = availBank(ID.air);
            const waterAvail = availBank(ID.water);
            const earthAvail = availBank(ID.earth);
            const chaosAvail = availBank(ID.chaos);
            const deathAvail = availBank(ID.death);
            const mindAvail = availBank(ID.mind);
            const ironArrowAvail = availBank(ID.ironArrow);
            const bronzeArrowAvail = availBank(ID.bronzeArrow);
            const haveWtStarted = questStateOf(q, 'Watch Tower') === 'started';
            const haveWtCrystals =
                (availBank(ID.crystal1) + q.cnt(ID.crystal1) >= 1)
                || (availBank(ID.crystal2) + q.cnt(ID.crystal2) >= 1)
                || (availBank(ID.crystal3) + q.cnt(ID.crystal3) >= 1)
                || (availBank(ID.crystal4) + q.cnt(ID.crystal4) >= 1);
            const haveTavKit =
                (availBank(ID.dustyKey) + q.cnt(ID.dustyKey) >= 1)
                && (availBank(ID.dragonBones) + q.cnt(ID.dragonBones) >= 1)
                && (availBank(ID.groundBatBones) + q.cnt(ID.groundBatBones) >= 1);
            needTaverley = !haveTavKit && !haveWtCrystals && !haveWtStarted && questStateOf(q, 'Watch Tower') !== 'complete';
            const needVialPrep = (availBank(ID.vialWater) + q.cnt(ID.vialWater) === 0) && (availBank(ID.vialEmpty) + q.cnt(ID.vialEmpty) === 0);

            tavAmu = bestAmulet();
            if (haveWtCrystals || haveWtStarted) {
                skipCamelotPrep = questStateOf(q, 'Observatory Quest') === 'complete'
                    && questStateOf(q, 'Big Chompy Bird Hunting') === 'complete';
                if (x() > 2800 && availBank(ID.law) >= 2 && availBank(ID.water) >= 2) {
                    await ctx.helpers.withdrawIds(q, [
                        ...(availBank(ID.staffAir) > 0 ? [{ id: ID.staffAir, amount: 1 }] : []),
                        { id: ID.law, amount: Math.min(4, availBank(ID.law)) },
                        { id: ID.water, amount: Math.min(4, availBank(ID.water)) },
                    ]);
                    await withdrawFood(4);
                    await closeBankChecked(q);
                    await safeTeleWithStaff(q, 'ardougne tele wt recover', 'magic:ardougne_teleport', 2661, 3301);
                    await q.walk('to ardy south bank wt recover', [{ x: 2655, z: 3283, tol: 2 }]);
                } else {
                    await closeBankChecked(q);
                }
            } else {
            const entryMelee = bestMelee();
            await ctx.helpers.withdrawIds(q, [
                { id: ID.law, amount: Math.min(10, lawAvail) },
                { id: ID.air, amount: airAvail },
                { id: ID.water, amount: Math.min(10, waterAvail) },
                ...(earthAvail > 0 ? [{ id: ID.earth, amount: Math.min(1, earthAvail) }] : []),
                ...(deathAvail > 0 ? [{ id: ID.death, amount: deathAvail }] : []),
                ...(chaosAvail > 0 ? [{ id: ID.chaos, amount: chaosAvail }] : []),
                ...(mindAvail > 0 ? [{ id: ID.mind, amount: mindAvail }] : []),
                ...(availBank(ID.staffAir) > 0 ? [{ id: ID.staffAir, amount: 1 }] : []),
                ...(availBank(ID.shortbow) > 0 ? [{ id: ID.shortbow, amount: 1 }] : []),
                ...(ironArrowAvail > 0 ? [{ id: ID.ironArrow, amount: ironArrowAvail }] : []),
                ...(bronzeArrowAvail > 0 ? [{ id: ID.bronzeArrow, amount: bronzeArrowAvail }] : []),
                ...(availBank(ID.dustyKey) > 0 ? [{ id: ID.dustyKey, amount: 1 }] : []),
                ...(availBank(ID.groundBatBones) > 0 ? [{ id: ID.groundBatBones, amount: 1 }] : []),
                ...(availBank(ID.batBones) > 0 ? [{ id: ID.batBones, amount: Math.min(2, availBank(ID.batBones)) }] : []),
                { id: ID.staffFire, amount: 1 },
                ...(entryMelee ? [{ id: entryMelee, amount: 1 }] : []),
                ...(tavAmu ? [{ id: tavAmu, amount: 1 }] : []),
                { id: ID.leatherGloves, amount: 1 },
                { id: ID.pestle, amount: 1 },
                ...(availBank(ID.vialEmpty) > 0 && needVialPrep ? [{ id: ID.vialEmpty, amount: 1 }] : []),
            ]);
            await withdrawFood(9);
            await closeBankChecked(q);
            await eatTo(65);
            if (entryMelee) await wear(entryMelee);
            if (tavAmu) await wear(tavAmu);
            await wear(ID.leatherGloves);
            }

            // If < 60 Feathers total (Chompy crafts >= 8 arrows at 4 feathers each), top up at Port Sarim Gerrant.
            if (lvl() === 1) {
                await q.walk('to gnome bank stairs down', [{ x: 2445, z: 3433, tol: 2 }]);
                await q.climb('gnome bank stairs down', () => q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))), /climb-down/i, () => lvl() === 0);
            }
            if (!haveWtCrystals && !haveWtStarted && questStateOf(q, 'Big Chompy Bird Hunting') !== 'complete' && hasFeathers + q.cnt(ID.feather) < 60) {
                await safeTeleWithStaff(q, 'lumbridge tele s7 prep', 'magic:lumbridge_teleport', 3222, 3218);
                if (prayerPts() < 40) await prayAt('lumbridge altar s7', 3243, 3207);
                await q.walk('to port sarim gerrant', [{ x: 3014, z: 3224, tol: 2 }]);
                await buyShopResilient(q, /^gerrant$/i, [
                    { nameOrRe: 'Feather', id: ID.feather, wantTotal: q.cnt(ID.feather) + 200, stackable: true },
                ]);
                if (q.cnt(ID.mind) < 60) {
                    await q.walk('to port sarim betty', [{ x: 3014, z: 3258, tol: 2 }]);
                    await buyShopResilient(q, /^betty$/i, [
                        { nameOrRe: 'Mind rune', id: ID.mind, wantTotal: 120, stackable: true },
                    ]);
                }
            }
            if (needTaverley && availBank(ID.dragonBones) + q.cnt(ID.dragonBones) < 1) {
                const hasStaffAir = q.has(ID.staffAir) || worn(ID.staffAir);
                const hasStaffWater = q.has(ID.staffWater) || worn(ID.staffWater);
                const hasBdMagic = (q.cnt(ID.death) >= 12 || q.cnt(ID.chaos) >= 25 || q.cnt(ID.mind) >= 120)
                    && (q.cnt(ID.air) >= 80 || hasStaffAir);
                if (!hasBdMagic) {
                    if (skillLvl(q, 'Magic') >= 66) {
                        // Yanille Magic Guild (66+ Magic) stocks Air/Water/Mind/Chaos/Death.
                        await q.walk('to magic guild west door bd', [{ x: 2583, z: 3088, tol: 2 }]);
                        await q.step('open magic guild west door bd in', () => {
                            const d = q.findLoc(l => /door/i.test(l.name ?? '') && l.x === 2584 && (l.z === 3087 || l.z === 3088));
                            return d ? q.opLoc(d, q.opIndex(d, /open/i)) : q.waitTicks(1);
                        }, () => x() >= 2585, 10, 4);
                        await q.walk('to magic guild stairs bd', [{ x: 2590, z: 3089, tol: 2 }]);
                        await q.climb('magic guild up bd', () => q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => lvl() === 1);
                        await q.walk('to magic store owner bd', [{ x: 2595, z: 3087, tol: 2 }]);
                        await buyShopResilient(q, /^magic store owner$/i, [
                            ...(!hasStaffAir ? [{ nameOrRe: 'Air rune', id: ID.air, wantTotal: q.cnt(ID.air) + 100, stackable: true }] : []),
                            ...(!hasStaffWater ? [{ nameOrRe: 'Water rune', id: ID.water, wantTotal: q.cnt(ID.water) + 40, stackable: true }] : []),
                            { nameOrRe: 'Mind rune', id: ID.mind, wantTotal: q.cnt(ID.mind) + 150, stackable: true },
                            { nameOrRe: 'Death rune', id: ID.death, wantTotal: q.cnt(ID.death) + 15, stackable: true },
                        ]);
                        if (q.cnt(ID.death) < 12 && q.cnt(ID.mind) < 120) {
                            await buyShopResilient(q, /^magic store owner$/i, [
                                { nameOrRe: 'Chaos rune', id: ID.chaos, wantTotal: q.cnt(ID.chaos) + 25, stackable: true },
                            ]);
                        }
                        await q.climb('magic guild down bd', () => q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))), /climb-down/i, () => lvl() === 0);
                        await q.walk('to magic guild east exit bd', [{ x: 2596, z: 3088, tol: 1 }]);
                        await q.step('open magic guild east door bd out', () => {
                            const d = q.findLoc(l => /door/i.test(l.name ?? '') && l.x === 2597 && (l.z === 3087 || l.z === 3088));
                            return d ? q.opLoc(d, q.opIndex(d, /open/i)) : q.waitTicks(1);
                        }, () => x() >= 2597, 10, 4);
                    } else {
                        await runecraftRunePack(q, {
                            ...(!hasStaffAir ? { air: 100 } : {}),
                            ...(!hasStaffWater ? { water: 40 } : {}),
                            mind: 150,
                            chaos: 25,
                        }, { reopenBank: false });
                        const stillNeedBd = !((q.cnt(ID.death) >= 12 || q.cnt(ID.chaos) >= 25 || q.cnt(ID.mind) >= 120)
                            && (q.cnt(ID.air) >= 80 || hasStaffAir));
                        if (stillNeedBd && q.cnt(ID.coins) >= 500) {
                            await q.walk('to varrock aubury s7 bd runes', [{ x: 3253, z: 3401, tol: 2 }]);
                            await q.openDoor('aubury door s7 bd', 3253, 3399);
                            await buyShopResilient(q, /^aubury$/i, [
                                { nameOrRe: 'Chaos rune', id: ID.chaos, wantTotal: q.cnt(ID.chaos) + 25, stackable: true },
                                { nameOrRe: 'Mind rune', id: ID.mind, wantTotal: q.cnt(ID.mind) + 150, stackable: true },
                                ...(!hasStaffAir ? [{ nameOrRe: 'Air rune', id: ID.air, wantTotal: q.cnt(ID.air) + 100, stackable: true }] : []),
                                ...(!hasStaffWater ? [{ nameOrRe: 'Water rune', id: ID.water, wantTotal: q.cnt(ID.water) + 40, stackable: true }] : []),
                            ]);
                        }
                    }
                    const hasBoughtBdMagic = (q.cnt(ID.death) >= 12 || q.cnt(ID.chaos) >= 25 || q.cnt(ID.mind) >= 120)
                        && (q.cnt(ID.air) >= 80 || hasStaffAir);
                    if (!hasBoughtBdMagic && q.cnt(ID.coins) >= 300) {
                        const useWestFallback = x() < 2850;
                        await buyAcrossShopsFallback(q, useWestFallback
                            ? [
                                { npc: /^aemad$/i, walkTo: () => q.walk('to ardy aemad bd arrows', [{ x: 2613, z: 3294, tol: 2 }]) },
                                { npc: /^hickton$/i, walkTo: () => q.walk('to catherby hickton bd arrows', [{ x: 2823, z: 3443, tol: 2 }]) },
                                { npc: /^lowe$/i, walkTo: () => q.walk('to varrock lowe bd arrows', [{ x: 3233, z: 3423, tol: 2 }]) },
                            ]
                            : [
                                { npc: /^lowe$/i, walkTo: () => q.walk('to varrock lowe bd arrows', [{ x: 3233, z: 3423, tol: 2 }]) },
                                { npc: /^hickton$/i, walkTo: () => q.walk('to catherby hickton bd arrows', [{ x: 2823, z: 3443, tol: 2 }]) },
                                { npc: /^aemad$/i, walkTo: () => q.walk('to ardy aemad bd arrows', [{ x: 2613, z: 3294, tol: 2 }]) },
                            ], [
                            { nameOrRe: 'Bronze arrow', id: ID.bronzeArrow, wantTotal: q.cnt(ID.bronzeArrow) + 200, stackable: true },
                            { nameOrRe: 'Iron arrow', id: ID.ironArrow, wantTotal: q.cnt(ID.ironArrow) + 150, stackable: true },
                        ]);
                        if (needVialPrep && q.cnt(ID.vialWater) < 1 && q.near(2613, 3294, 20)) {
                            await buyShopResilient(q, /^aemad$/i, [
                                { nameOrRe: /vial of water/i, id: ID.vialWater, wantTotal: 1, stackable: false },
                            ]);
                        }
                    }
                }
            }
            if (prayerPts() < 40) {
                if (q.near(2724, 3493, 90)) {
                    await prayAt('seers church altar s7', 2694, 3463);
                } else if (x() < 2850) {
                    await prayAt('seers church altar s7 west', 2694, 3463);
                } else {
                    await prayAt('port sarim altar s7', 2995, 3177);
                }
            }
            if (needTaverley) {
                const canFallyTele = q.cnt(ID.law) >= 1 && q.cnt(ID.water) >= 1 && (q.cnt(ID.air) >= 3 || q.has(ID.staffAir) || worn(ID.staffAir));
                if (!canFallyTele && x() < 2850) {
                    await q.walk('to catherby bank pre wwm s7', [{ x: 2809, z: 3441, tol: 2 }]);
                    await withdrawFood(9);
                    await closeBankChecked(q);
                    await eatTo(75);
                    if (q.inv().filter((it: any) => [ID.swordfish, ID.lobster, ID.cake, ID.chocCake, ID.cake23, ID.stew, ID.bread, ID.cakeSlice, ID.chocSlice].includes(it.id)).length < 7) {
                        await withdrawFood(9);
                        await closeBankChecked(q);
                    }
                }
                if (q.cheb(2900, 3428) > 120 && canFallyTele) {
                    await safeTeleWithStaff(q, 'falador tele s7', 'magic:falador_teleport', 2965, 3378);
                }

                // Taverley Jatix Herblore Shop only stocks empty Vial (229), NOT Vial of water (227);
                // fallback cleanly without throwing if Jatix stock=0 (Aemad at East Ardougne stocks 500x Vial of water before Watch Tower).
                recordDiscrepancy(
                    SWEEP,
                    'Jatix Sells Empty Vial Only (Not Vial of Water)',
                    'Guide expects Vial of water for Watch Tower potion',
                    'Taverley Jatix [herblore_shop] only stocks empty Vial (229); try Jatix -> Taverley Fountain (2891,3438), falling back to East Ardougne Aemad (ardougne_east.inv:65) before Watch Tower',
                    'detail',
                    q.T(),
                );
                if (needVialPrep) {
                    await q.walk('to jatix taverley', [{ x: 2899, z: 3427, tol: 2 }]);
                    if (!q.st()?.shop?.isOpen) {
                        // jatix.rs2 opens herblore_shop only via "What are you selling?" dialogue option
                        await q.talk('jatix shop', /^jatix$/i, [/what are you selling/i], () => !!q.st()?.shop?.isOpen, { x: 2899, z: 3427 }, 30).catch(() => {});
                    }
                    await buyShopResilient(q, /^jatix$/i, [
                        { nameOrRe: /^vial$/i, id: ID.vialEmpty, wantTotal: 1, stackable: false },
                    ]);
                    if (q.has(ID.vialEmpty)) {
                        await q.walk('to taverley fountain', [{ x: 2892, z: 3437, tol: 2 }]);
                        await q.step('fill vial at fountain', () => q.useOnLoc(ID.vialEmpty, q.findLoc(l => l.id === 879 || /fountain/i.test(l.name ?? '')) ?? { id: 879, x: 2891, z: 3438 }), () => q.has(ID.vialWater), 10, 4);
                    } else {
                        console.log('WARN Jatix stock=0 for Vial (229); deferring Vial of water (227) to East Ardougne Aemad before Watch Tower');
                    }
                }

                // Enter Taverley Dungeon (2884,3397 -> 2884,9797)
                await wear(ID.silverlight);
                if (tavAmu) await wear(tavAmu);
                await wear(ID.leatherGloves);
                await q.walk('to taverley ladder', [{ x: 2884, z: 3398, tol: 2 }]);
                await q.climb('taverley ladder down', () => q.findLoc(l => /ladder/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))), /climb-down/i, () => z() > 9000);
            }
        } else {
            console.log(`TAV_RESUME_IN_CAVE at=${x()},${z()} hp=${q.hp()} pts=${prayerPts()}`);
        }
        if (needTaverley) {

        // 1a. Giant bats (2904,9832): farm 3x Bat bones (grind 1 -> Ground bat bones for Watch Tower, keep 2x Bat bones for Sweep 8 Merlin's Crystal)
        if (!(q.has(ID.groundBatBones) && q.cnt(ID.batBones) >= 2)) {
        await q.walk('to taverley giant bats', [{ x: 2904, z: 9832, tol: 3 }]);
        await fastKillAndLoot(q, {
            label: 'taverley giant bats',
            guard: lootGuard,
            npcFilter: (n: any) => /giant bat|bat/i.test(n.name ?? '') && n.combatLevel > 0,
            lootIds: [ID.batBones],
            done: () => q.cnt(ID.batBones) >= 3,
            recenter: { x: 2904, z: 9832 },
            maxTicks: 600,
        });
        if (q.cnt(ID.batBones) < 3) throw new Error(`Only got ${q.cnt(ID.batBones)}/3 Bat bones`);
        // Grind 1x Bat bones -> Ground bat bones (2391), leaving 2x Bat bones (530)
        await q.step('grind 1 bat bones', () => q.useOnItem(ID.pestle, ID.batBones), () => q.has(ID.groundBatBones), 6, 3);
        }

        // 1b. Jailer (2933,9693) -> Jail key (1591) -> Velrak (2931,9685) -> Dusty key (1590)
        // Block dusty gate (2924,9803) so router does not try to walk through it before obtaining Dusty key
        const TAV_JAIL_DOOR = { id: 2631, x: 2931, z: 9690 };
        const TAV_DUSTY_GATE = { id: 2623, x: 2924, z: 9803 };
        q.blockDoor(0, TAV_DUSTY_GATE.x, TAV_DUSTY_GATE.z);
        if (!q.has(ID.dustyKey)) {
        for (const [wx, wz, tol] of [
            [2922, 9833, 3],
            [2939, 9820, 2],
            [2940, 9808, 2],
            [2947, 9798, 2],
            [2941, 9776, 3],
            [2931, 9764, 3],
            [2921, 9753, 3],
            [2914, 9737, 3],
            [2909, 9722, 3],
            [2914, 9706, 2],
            [2928, 9693, 3],
        ] as const) {
            await q.guard(`tav jailer ${wx},${wz}`);
            await q.walk(`tav jailer ${wx},${wz}`, [{ x: wx, z: wz, tol }]);
        }
        if (!pfmOn() && prayerPts() > 0) await setPfm(true);
        await fastKillAndLoot(q, {
            label: 'taverley jailer',
            guard: lootGuard,
            npcFilter: (n: any) => /^jailer$/i.test(n.name ?? ''),
            lootIds: [ID.jailKey],
            done: () => q.has(ID.jailKey),
            maxTicks: 400,
        });
        if (!q.has(ID.jailKey)) throw new Error('Missing Jail key from Jailer');
        await setPfm(false);

        await q.step('unlock velrak cell', () => q.useOnLoc(ID.jailKey, TAV_JAIL_DOOR), () => z() < TAV_JAIL_DOOR.z, 15, 4);
        await q.talk('talk velrak dusty key', /^velrak/i, [/know anywhere good to explore/i, /yes please/i], () => q.has(ID.dustyKey), { x: 2931, z: 9685 }, 40);
        await closeDlg();
        if (!q.has(ID.dustyKey)) throw new Error('Failed to get Dusty key from Velrak');
        await q.step('leave velrak cell', () => q.opLoc(TAV_JAIL_DOOR, 1), () => z() >= TAV_JAIL_DOOR.z, 15, 4);

        // 1c. Dusty key door (2924,9803) -> Blue dragon -> 1x Dragon bones (536)
        for (const [wx, wz, tol] of [
            [2910, 9700, 3],
            [2907, 9719, 2],
            [2914, 9737, 3],
            [2921, 9751, 3],
            [2934, 9762, 3],
            [2934, 9776, 3],
            [2932, 9790, 2],
            [TAV_DUSTY_GATE.x + 1, TAV_DUSTY_GATE.z, 1],
        ] as const) {
            await q.guard(`tav gate ${wx},${wz}`);
            if (wx === 2932 && wz === 9790 && !pfmOn() && prayerPts() > 0) await setPfm(true);
            await q.walk(`tav gate ${wx},${wz}`, [{ x: wx, z: wz, tol }]);
        }
        } else if (!resumedAtBlueDragon) {
        for (const [wx, wz, tol] of [
            [2886, 9817, 3],
            [2889, 9831, 3],
            [2910, 9830, 3],
            [2926, 9822, 3],
            [TAV_DUSTY_GATE.x + 1, TAV_DUSTY_GATE.z, 1],
        ] as const) {
            await q.guard(`tav fast gate ${wx},${wz}`);
            await q.walk(`tav fast gate ${wx},${wz}`, [{ x: wx, z: wz, tol }]);
        }
        }
            if (!resumedAtBlueDragon) {
                if (prayerPts() > 0) await setPfMagic(true);
                await q.step('unlock deep dungeon door', () => q.useOnLoc(ID.dustyKey, TAV_DUSTY_GATE), () => x() < TAV_DUSTY_GATE.x && Math.abs(z() - TAV_DUSTY_GATE.z) < 30, 15, 4);
            }

            // Walk to verified Taverley Blue Dragon ranged safespot (2895,9792) with Protect from Magic active (caps dragonfire maxhit to 10; never melee without DFS).
            const BD_SAFE = { x: 2895, z: 9792 };
            if (!resumedAtBlueDragon) {
                for (const [wx, wz, tol] of [
                    [2904, 9803, 1],
                    [BD_SAFE.x, BD_SAFE.z, 0],
                ] as const) {
                    await q.guard(`bd safe ${wx},${wz}`);
                    if (!pfMagicOn() && prayerPts() > 0) await setPfMagic(true);
                    await q.walk(`bd safe ${wx},${wz}`, [{ x: wx, z: wz, tol }]);
                }
            } else {
                if (!pfMagicOn() && prayerPts() > 0) await setPfMagic(true);
                if (!q.near(BD_SAFE.x, BD_SAFE.z, 0)) {
                    await q.walk('bd safe resume', [{ x: BD_SAFE.x, z: BD_SAFE.z, tol: 0 }]);
                }
            }
            await eatTo(65);
            console.log(`TAV_BD_ENTER pfMagic=${pfMagicOn()} pts=${prayerPts()} hp=${q.hp()} at=${x()},${z()}`);
            let alreadyUnder0 = q.msgCount(/already under attack/i);
            let bdLastCast = -99;
            let shotAmmoStyleSet = false;
            const ensureRangedAmmoReady = async () => {
                await wear(ID.shortbow);
                if (!worn(ID.ironArrow) && q.has(ID.ironArrow)) await wear(ID.ironArrow);
                else if (!worn(ID.ironArrow) && !worn(ID.bronzeArrow) && q.has(ID.bronzeArrow)) await wear(ID.bronzeArrow);
                if (!shotAmmoStyleSet) {
                    await q.s.direct({ type: 'setCombatStyle', style: 1, reason: 'SDK' }).catch(() => {}); // Rapid = pure Ranged XP (never Longrange Defence XP)
                    shotAmmoStyleSet = true;
                }
            };

            let activeBdIndex = -1;
            let bdDeathTick = -1;
            let recordedDeathIdx = -1;
            let bdPreKillKeys = new Set<string>();
            let loggedLootReject = false;
            const snapGroundKeys = () => {
                const keys = new Set<string>();
                for (const g of q.st()?.groundItems ?? []) {
                    if (g && typeof g.id === 'number') keys.add(`${g.id}:${g.x}:${g.z}:${lvl()}`);
                }
                return keys;
            };
            const offBdTick = q.s.onTick(() => {
                const stNow = q.st();
                const tNow = q.T();
                lootGuard.observe(stNow, tNow);
                const npcsNow: any[] = stNow?.nearbyNpcs ?? [];
                const tgtIdx = stNow?.player?.combat?.targetType === 'npc' ? stNow.player.combat.targetIndex : -1;
                const watchIdx = activeBdIndex >= 0 ? activeBdIndex : tgtIdx;
                if (watchIdx >= 0) {
                    const n = npcsNow.find((k: any) => k.index === watchIdx && (k.id === 55 || /^blue dragon$/i.test(k.name ?? '')));
                    if (n && (n.hp === 0 || n.animId === 92) && recordedDeathIdx !== n.index) {
                        recordedDeathIdx = n.index;
                        bdDeathTick = tNow;
                        const kx = n.tileX ?? n.x;
                        const kz = n.tileZ ?? n.z;
                        const ks = n.size ?? 4;
                        lootGuard.recordKillAt(kx, kz, ks, lvl(), tNow, n.index, n.id ?? 55, bdPreKillKeys);
                        console.log(`BD_DEATH idx=${n.index} at=${kx},${kz} size=${ks} t=${tNow}`);
                    }
                }
            });

            const lootDragonBones = async () => {
                const g = ground(ID.dragonBones);
                if (!g) {
                    if (!loggedLootReject) {
                        const raw = (q.st()?.groundItems ?? []).find((i: any) => i.id === ID.dragonBones);
                        if (raw) {
                            loggedLootReject = true;
                            console.log(`BD_LOOT_REJECT id=${raw.id} at=${raw.x},${raw.z} reachable=${raw.reachable} player=${x()},${z()} dist=${raw.distance} deathT=${bdDeathTick} nowT=${q.T()}`);
                        }
                    }
                    return false;
                }
                if (prayerPts() > 0 && !pfMagicOn()) await setPfMagic(true);
                await eatTo(65);
                if (Math.max(Math.abs(x() - g.x), Math.abs(z() - g.z)) > 1) {
                    await q.walk('walk to dragon bones', [{ x: g.x, z: g.z, tol: 1 }]);
                }
                const gotBones = await safePickup(ID.dragonBones, 15);
                if (gotBones) {
                    await pickupSafeGroundItem(q, lootGuard, GLOBAL_IRONMAN_STACKABLE_LOOT, {
                        maxDistance: 6,
                        stackableIds: GLOBAL_IRONMAN_STACKABLE_SET,
                        timeoutTicks: 4,
                    });
                }
                return gotBones;
            };
            try {
                let outOfRangeTicks = 0;
                for (let k = 0; k < 700 && !q.has(ID.dragonBones); k++) {
                    await q.guard('kill blue dragon');
                    lootGuard.observe(q.st(), q.T());
                    if (q.hp() < 60) {
                        if (prayerPts() > 0 && !pfMagicOn()) await setPfMagic(true);
                        await eatTo(70);
                    }
                    if (bdDeathTick >= 0 && q.T() - bdDeathTick <= 12) {
                        let pickedUp = false;
                        for (let w = 0; w < 10 && !q.has(ID.dragonBones); w++) {
                            if (await lootDragonBones()) {
                                pickedUp = true;
                                break;
                            }
                            await waitTicks(q.s, 1);
                        }
                        if (pickedUp || q.has(ID.dragonBones)) break;
                    } else if (await lootDragonBones()) {
                        break;
                    }
                    const st = q.st();
                    const npcs: any[] = st?.nearbyNpcs ?? [];
                    const selfSlot = resolveSelfSlot(st, q.s?.client);
                    const aggroBaby = npcs
                        .filter((n: any) => /baby blue dragon/i.test(n.name ?? '') && n.combatLevel > 0 && n.hp !== 0 && isNpcTargetingMe(st, n, selfSlot))
                        .sort((a: any, b: any) => a.distance - b.distance)[0];
                    const alreadyCur = q.msgCount(/already under attack/i);
                    if (aggroBaby) {
                        lootGuard.noteAttacked(st, aggroBaby, q.T());
                        await wear(ID.silverlight);
                        if (!isPlayerTargetingNpc(st, aggroBaby.index)) await q.attack(aggroBaby);
                        await waitTicks(q.s, 4);
                        continue;
                    }
                    if (!q.near(BD_SAFE.x, BD_SAFE.z, 0)) {
                        if (prayerPts() > 0 && !pfMagicOn()) await setPfMagic(true);
                        await q.s.direct({ type: 'walkTo', x: BD_SAFE.x, z: BD_SAFE.z, running: true, reason: 'SDK' });
                        await q.waitUntil(() => q.near(BD_SAFE.x, BD_SAFE.z, 0), 6);
                    }
                    const hasStaffAir = q.has(ID.staffAir) || worn(ID.staffAir);
                    const hasStaffFire = q.has(ID.staffFire) || worn(ID.staffFire);
                    const useFireBlast = q.cnt(ID.death) >= 1 && q.cnt(ID.air) >= 4 && (q.cnt(ID.fire) >= 5 || hasStaffFire) && skillLvl(q, 'Magic') >= 59;
                    const useWindBlast = q.cnt(ID.death) >= 1 && (q.cnt(ID.air) >= 3 || hasStaffAir) && skillLvl(q, 'Magic') >= 41;
                    const useFireBolt = q.cnt(ID.chaos) >= 1 && q.cnt(ID.air) >= 3 && (q.cnt(ID.fire) >= 4 || hasStaffFire) && skillLvl(q, 'Magic') >= 35;
                    const useWindBolt = q.cnt(ID.chaos) >= 1 && (q.cnt(ID.air) >= 2 || hasStaffAir) && skillLvl(q, 'Magic') >= 17;
                    const useFireStrike = (q.cnt(ID.fire) >= 3 || hasStaffFire) && q.cnt(ID.air) >= 2 && q.cnt(ID.mind) >= 1 && skillLvl(q, 'Magic') >= 13;
                    const useWindStrike = (q.cnt(ID.air) >= 1 || hasStaffAir) && q.cnt(ID.mind) >= 1;
                    const hasSpellRunes = useFireBlast || useWindBlast || useFireBolt || useWindBolt || useFireStrike || useWindStrike;
                    const hasRangedAmmo = (q.has(ID.shortbow) || worn(ID.shortbow))
                        ? (worn(ID.ironArrow) || worn(ID.bronzeArrow) || q.has(ID.ironArrow) || q.has(ID.bronzeArrow))
                        : false;
                    if (!hasSpellRunes && !hasRangedAmmo) {
                        await safeTeleWithStaff(q, 'camelot tele bd emergency', 'magic:camelot_teleport', 2757, 3478, { walkFallback: false }).catch(() => {});
                        throw new Error('Blue Dragon safespot missing both spell runes and bow/arrows; refusing unsafe melee without Dragonfire shield');
                    }
                    const maxAttackDist = hasSpellRunes ? 9 : 7;
                    const bdSpanDist = (n: any) => {
                        const dRender = Math.max(Math.abs(n.x - BD_SAFE.x), Math.abs(n.z - BD_SAFE.z));
                        const dTile = Math.max(Math.abs((n.tileX ?? n.x) - BD_SAFE.x), Math.abs((n.tileZ ?? n.z) - BD_SAFE.z));
                        return Math.max(dRender, dTile);
                    };
                    const stickyBd = activeBdIndex >= 0
                        ? npcs.find((n: any) =>
                            n.index === activeBdIndex &&
                            /^blue dragon$/i.test(n.name ?? '') &&
                            n.combatLevel > 0 &&
                            n.hp !== 0 &&
                            n.animId !== 92 &&
                            !isNpcTargetingOtherPlayer(st, n, selfSlot),
                        )
                        : undefined;
                    const bds = npcs
                        .filter((n: any) =>
                            /^blue dragon$/i.test(n.name ?? '') &&
                            n.combatLevel > 0 &&
                            n.hp !== 0 &&
                            n.animId !== 92 &&
                            !isNpcTargetingOtherPlayer(st, n, selfSlot),
                        )
                        .sort((a: any, b: any) => {
                            const rank = (n: any) =>
                                isNpcTargetingMe(st, n, selfSlot)
                                    ? 0
                                    : n.index === activeBdIndex
                                        ? 1
                                        : !n.inCombat
                                            ? 2
                                            : 3;
                            return rank(a) - rank(b) || a.distance - b.distance;
                        });
                    const bd = (stickyBd && bdSpanDist(stickyBd) <= maxAttackDist ? stickyBd : undefined)
                        ?? bds.find((n: any) => bdSpanDist(n) <= maxAttackDist)
                        ?? stickyBd
                        ?? bds[0];
                    if (alreadyCur > alreadyUnder0 && !bd) {
                        alreadyUnder0 = alreadyCur;
                        await waitTicks(q.s, 4);
                        continue;
                    }
                    if (bd) {
                        if (bdSpanDist(bd) > maxAttackDist) {
                            outOfRangeTicks++;
                            if (outOfRangeTicks >= 10) {
                                outOfRangeTicks = 0;
                                if (prayerPts() > 0 && !pfMagicOn()) await setPfMagic(true);
                                await q.walk('pull out-of-range blue dragon', [{ x: bd.x, z: bd.z, tol: 5 }]);
                                await q.walk('return to bd safe after pull', [{ x: 2904, z: 9803, tol: 2 }, { x: BD_SAFE.x, z: BD_SAFE.z, tol: 0 }]);
                            } else {
                                await waitTicks(q.s, 2);
                            }
                            continue;
                        }
                        outOfRangeTicks = 0;
                        if (activeBdIndex !== bd.index) {
                            activeBdIndex = bd.index;
                            bdPreKillKeys = snapGroundKeys();
                        }
                        lootGuard.noteAttacked(st, bd, q.T());
                        if (hasSpellRunes) {
                            const needWindStaff = !useFireBlast && (useWindBlast || (!useFireBolt && (useWindBolt || (!useFireStrike && useWindStrike))));
                            if (needWindStaff && hasStaffAir && !worn(ID.staffAir)) await wear(ID.staffAir);
                            else if (!needWindStaff && q.has(ID.staffFire) && !worn(ID.staffFire)) await wear(ID.staffFire);
                            if (q.T() - bdLastCast >= 5) {
                                const spellName = useFireBlast
                                    ? 'magic:fire_blast'
                                    : useWindBlast
                                        ? 'magic:wind_blast'
                                        : useFireBolt
                                            ? 'magic:fire_bolt'
                                            : useWindBolt
                                                ? 'magic:wind_bolt'
                                                : useFireStrike
                                                    ? 'magic:fire_strike'
                                                    : 'magic:wind_strike';
                                const castComp = componentId(spellName);
                                await q.s.direct({ type: 'spellOnNpc', npcIndex: bd.index, spellComponent: castComp, reason: 'SDK' }).catch(() => {});
                                bdLastCast = q.T();
                            }
                        } else {
                            await ensureRangedAmmoReady();
                            if (!isPlayerTargetingNpc(st, bd.index)) await q.attack(bd);
                        }
                        await waitTicks(q.s, 2);
                    } else {
                        await waitTicks(q.s, 3);
                    }
                }
                if (prayerPts() > 0 && !pfMagicOn()) await setPfMagic(true);
                await lootDragonBones();
            } finally {
                offBdTick();
                await setPfm(false).catch(() => {});
                await setPfMagic(false).catch(() => {});
            }
            if (!q.has(ID.dragonBones)) throw new Error('Failed to loot Dragon bones from Blue Dragon');
        }

        // Teleport Camelot -> Seers Bank -> stock for Observatory + Chompy
        if (!skipCamelotPrep) {
            await safeTeleWithStaff(q, 'camelot tele post taverley', 'magic:camelot_teleport', 2757, 3478, {
                onFallbackWalk: async () => {
                    if (z() > 9000) {
                        await q.walk('to taverley exit ladder s7', [{ x: 2884, z: 9798, tol: 2 }]);
                        await q.climb('taverley exit ladder s7', () => q.locAt(2884, 9797, /ladder/i) ?? { id: 1755, x: 2884, z: 9797 }, /climb-up/i, () => z() < 9000);
                    }
                    await q.walk('walk seers post taverley', [{ x: 2757, z: 3478, tol: 3 }]);
                },
            });
            if (prayerPts() < skillLvl(q, 'Prayer')) await prayAt('seers church altar post taverley', 2694, 3463);
            await q.walk('to seers bank post taverley', [{ x: 2724, z: 3493, tol: 2 }]);
            await unequipAll();
            await openBankChecked(q);
            await depositAllExcept(new Set([ID.coins]));
        }
        if (questStateOf(q, 'Observatory Quest') !== 'complete') {
            const obsAmu = bestAmulet();
            await ctx.helpers.withdrawIds(q, [
                { id: ID.plank, amount: 3 },
                { id: ID.bronzeBar, amount: 1 },
                { id: ID.moltenGlass, amount: 1 },
                { id: ID.silverlight, amount: 1 },
                ...(obsAmu ? [{ id: obsAmu, amount: 1 }] : []),
                { id: ID.law, amount: Math.min(6, availBank(ID.law)) },
                { id: ID.air, amount: Math.min(20, availBank(ID.air)) },
                { id: ID.water, amount: Math.min(10, availBank(ID.water)) },
            ]);
            await withdrawFood(9);
            await closeBankChecked(q);
            await wear(ID.silverlight);
            if (obsAmu) await wear(obsAmu);

        // =========================================================================
        // 1. [Observatory Quest (+2x Antipoison(1) ground/chest)] (+2 QP -> 75 QP)
        // =========================================================================
        const OBS_PROF = { x: 2438, z: 3186 };
        const OBS_LADDER_REC = { id: 2187, x: 2444, z: 3191 };
        const OBS_UP_REC = { id: 2188, x: 2420, z: 9460 };
        const OBS_UP_DOME = { id: 2189, x: 2423, z: 9439 };
        const OBS_DOWN_DOME = { id: 2190, x: 2440, z: 3164 };
        const OBS_KEY_CHEST = { x: 2428, z: 9419 };
        const OBS_GATE = { id: 2199, x: 2391, z: 9457 };
        const OBS_SACK = { id: 2212, x: 2389, z: 9454 };
        const OBS_TELESCOPE = { id: 2210, x: 2440, z: 3157 };
        const obsLoc = (l: { id: number; x: number; z: number }) => q.locAt(l.x, l.z) ?? l;
        const obsProfTalk = (label: string, pats: RegExp[], ok: () => boolean) => q.talk(label, /^observatory professor$/i, pats, ok, OBS_PROF, 80);

        await q.walk('to observatory area', [
            { x: 2630, z: 3340, tol: 4 },
            { x: 2530, z: 3200, tol: 4 },
            { x: 2467, z: 3177, tol: 2 },
        ]);
        // Pick up 1st Antipoison(1) ground spawn east of Observatory (2467,3177)
        await safePickup(ID.antipoison1);
        await q.walk('to observatory reception', [{ x: OBS_PROF.x, z: OBS_PROF.z, tol: 3 }]);
        await obsProfTalk('obs start', [/look through that telescope/i, /sounds interesting/i], () => q.sawText(/three planks of wood for the tripod/i));
        await obsProfTalk('obs planks', [], () => !q.has(ID.plank) && q.sawText(/start the tripod construction/i));
        await obsProfTalk('obs bronze', [], () => !q.has(ID.bronzeBar) && q.sawText(/get me some molten glass/i));
        await obsProfTalk('obs glass', [], () => !q.has(ID.moltenGlass) && q.sawText(/try and find it/i));
        await closeDlg();

        // Down reception ladder (2444,3191) -> cavern
        await q.walk('to obs reception ladder', [{ x: OBS_LADDER_REC.x, z: OBS_LADDER_REC.z + 1, tol: 1 }]);
        await q.step('obs reception ladder', async () => {
            if (q.dialogOpen()) return q.converse([], () => !q.dialogOpen(), 6);
            return q.opLoc(obsLoc(OBS_LADDER_REC), 1);
        }, () => z() > 9000, 10, 5);
        await closeDlg();

        await q.walk('to obs key chest', [
            { x: 2426, z: 9465, tol: 2 }, { x: 2404, z: 9455, tol: 2 }, { x: 2391, z: 9466, tol: 2 }, { x: 2386, z: 9450, tol: 2 },
            { x: 2397, z: 9444, tol: 2 }, { x: 2386, z: 9443, tol: 2 }, { x: 2372, z: 9450, tol: 2 }, { x: 2370, z: 9431, tol: 2 },
            { x: 2384, z: 9425, tol: 2 }, { x: 2399, z: 9421, tol: 2 }, { x: 2407, z: 9415, tol: 2 }, { x: 2425, z: 9412, tol: 2 },
            { x: OBS_KEY_CHEST.x - 1, z: OBS_KEY_CHEST.z, tol: 1 },
        ]);
        const obsChest = () => q.findLoc(l => l.x === OBS_KEY_CHEST.x && l.z === OBS_KEY_CHEST.z);
        await q.step('obs open key chest', () => { const c = obsChest(); return c ? q.opLoc(c, 1) : q.waitTicks(1); }, () => obsChest()?.id === 2198, 8, 4);
        await q.step('obs search key chest', () => { const c = obsChest(); return c ? q.opLoc(c, 2) : q.waitTicks(1); }, () => q.has(ID.keepKey), 8, 4);
        await closeDlg();

        await q.walk('to obs keep gate', [
            { x: 2407, z: 9415, tol: 2 }, { x: 2399, z: 9421, tol: 2 }, { x: 2384, z: 9425, tol: 2 }, { x: 2371, z: 9436, tol: 2 },
            { x: 2377, z: 9455, tol: 2 }, { x: 2385, z: 9444, tol: 2 }, { x: 2397, z: 9446, tol: 2 }, { x: 2386, z: 9450, tol: 2 },
            { x: 2387, z: 9466, tol: 2 }, { x: 2392, z: 9461, tol: 1 }, { x: OBS_GATE.x, z: OBS_GATE.z + 1, tol: 0 },
        ]);
        await q.step('obs keep gate', () => q.useOnLoc(ID.keepKey, obsLoc(OBS_GATE)), () => z() <= OBS_GATE.z, 8, 5);
        await closeDlg();
        await q.walk('to obs lens mould sack', [{ x: OBS_SACK.x + 1, z: OBS_SACK.z + 1, tol: 1 }]);
        await q.step('obs search sack', () => q.opLoc(obsLoc(OBS_SACK), 1), () => q.has(ID.lensMould), 8, 4);

        await q.walk('to obs gate south', [{ x: OBS_GATE.x, z: OBS_GATE.z, tol: 0 }]);
        await q.step('obs gate out', () => q.opLoc(obsLoc(OBS_GATE), 1), () => z() > OBS_GATE.z, 8, 5);
        await q.walk('to obs reception up', [
            { x: 2397, z: 9459, tol: 2 }, { x: 2404, z: 9455, tol: 2 }, { x: 2414, z: 9466, tol: 2 }, { x: 2426, z: 9465, tol: 2 },
            { x: 2421, z: 9458, tol: 1 }, { x: OBS_UP_REC.x, z: OBS_UP_REC.z + 1, tol: 1 },
        ]);
        await q.step('obs reception up', () => q.opLoc(obsLoc(OBS_UP_REC), 1), () => z() < 9000, 10, 4);

        await obsProfTalk('obs mould', [], () => q.has(ID.moltenGlass) && q.sawText(/gives you back the molten glass/i));
        await closeDlg();
        await q.step('obs craft lens', () => q.useOnItem(ID.moltenGlass, ID.lensMould), () => q.has(ID.lens), 6, 4);
        await closeDlg();
        await obsProfTalk('obs lens', [], () => !q.has(ID.lens) && q.sawText(/meet me at the observatory/i));
        await closeDlg();

        await q.walk('to obs reception ladder 2', [{ x: OBS_LADDER_REC.x, z: OBS_LADDER_REC.z + 1, tol: 1 }]);
        await q.step('obs reception ladder 2', async () => {
            if (q.dialogOpen()) return q.converse([], () => !q.dialogOpen(), 6);
            return q.opLoc(obsLoc(OBS_LADDER_REC), 1);
        }, () => z() > 9000, 10, 5);
        await closeDlg();
        await q.walk('to obs observatory ladder', [
            { x: 2426, z: 9465, tol: 2 }, { x: 2404, z: 9455, tol: 2 }, { x: 2391, z: 9466, tol: 2 }, { x: 2386, z: 9450, tol: 2 },
            { x: 2397, z: 9444, tol: 2 }, { x: 2386, z: 9443, tol: 2 }, { x: 2372, z: 9450, tol: 2 }, { x: 2370, z: 9431, tol: 2 },
            { x: 2384, z: 9425, tol: 2 }, { x: 2399, z: 9421, tol: 2 }, { x: 2407, z: 9429, tol: 2 }, { x: 2415, z: 9429, tol: 2 },
            { x: OBS_UP_DOME.x + 1, z: OBS_UP_DOME.z - 1, tol: 1 },
        ]);
        await q.step('obs observatory ladder up', () => q.opLoc(obsLoc(OBS_UP_DOME), 1), () => z() < 9000, 10, 4);

        // Pick up 2nd Antipoison(1) inside dome at (2437,3164) if still < 2
        if (q.cnt(ID.antipoison1) < 2) {
            await q.walk('to obs dome antipoison', [{ x: 2437, z: 3164, tol: 1 }]);
            await safePickup(ID.antipoison1);
        }
        await q.walk('to obs telescope', [{ x: OBS_TELESCOPE.x, z: OBS_TELESCOPE.z + 1, tol: 1 }]);
        await q.step('obs telescope', () => q.opLoc(obsLoc(OBS_TELESCOPE), 1), () => q.dialogOpen() || questStateOf(q, 'Observatory Quest') === 'complete' || q.msgCount(/look through the telescope/i) > 0, 10, 4);
        await q.s.direct({ type: 'closeModal', reason: 'SDK' }).catch(() => {});
        await q.converse([/i can see a constellation/i], () => questStateOf(q, 'Observatory Quest') === 'complete' && !q.dialogOpen(), 60);
        await closeDlg();
        if (questStateOf(q, 'Observatory Quest') !== 'complete') throw new Error('Observatory Quest not complete');

        // Exit walled Observatory dome via dome ladder (2440,3164) -> cavern -> reception up (2420,9460)
        await q.walk('to obs dome exit ladder', [{ x: OBS_DOWN_DOME.x, z: OBS_DOWN_DOME.z - 1, tol: 1 }]);
        await q.step('obs dome ladder down', () => q.opLoc(obsLoc(OBS_DOWN_DOME), 1), () => z() > 9000, 10, 4);
        await q.walk('to obs exit reception up', [
            { x: 2415, z: 9429, tol: 2 }, { x: 2407, z: 9429, tol: 2 }, { x: 2399, z: 9421, tol: 2 }, { x: 2384, z: 9425, tol: 2 },
            { x: 2370, z: 9431, tol: 2 }, { x: 2372, z: 9450, tol: 2 }, { x: 2386, z: 9443, tol: 2 }, { x: 2397, z: 9444, tol: 2 },
            { x: 2404, z: 9455, tol: 2 }, { x: 2414, z: 9466, tol: 2 }, { x: 2426, z: 9465, tol: 2 },
            { x: 2421, z: 9458, tol: 1 }, { x: OBS_UP_REC.x, z: OBS_UP_REC.z + 1, tol: 1 },
        ]);
        await q.step('obs reception up exit', () => q.opLoc(obsLoc(OBS_UP_REC), 1), () => z() < 9000, 10, 4);
        } else {
            await closeBankChecked(q);
        }

        // =========================================================================
        // 2. [Yanille Bank -> Big Chompy Bird Hunting] (+2 QP -> 77 QP)
        // =========================================================================
        if (questStateOf(q, 'Big Chompy Bird Hunting') !== 'complete') {
        await q.walk('to yanille bank pre chompy', [{ x: 2444, z: 3192, tol: 3 }, { x: 2530, z: 3120, tol: 4 }, { x: 2611, z: 3092, tol: 2 }]);
        await unequipAll();
        await openBankChecked(q);
        await depositAllExcept(new Set([ID.coins]));
        await ctx.helpers.withdrawIds(q, [
            { id: ID.steelAxe, amount: 1 },
            { id: ID.knife, amount: 1 },
            { id: ID.chisel, amount: 1 },
            { id: ID.wolfBones, amount: availBank(ID.wolfBones) },
            { id: ID.feather, amount: Math.min(200, availBank(ID.feather)) },
            { id: ID.onion, amount: Math.min(2, availBank(ID.onion)) },
            { id: ID.tomato, amount: Math.min(2, availBank(ID.tomato)) },
            { id: ID.equaLeaves, amount: Math.min(2, availBank(ID.equaLeaves)) },
            { id: ID.potato, amount: Math.min(1, availBank(ID.potato)) },
            { id: ID.cabbage, amount: Math.min(1, availBank(ID.cabbage)) },
            ...(availBank(1573) > 0 ? [{ id: 1573, amount: 1 }] : []),
            ...(bestAmulet() ? [{ id: bestAmulet()!, amount: 1 }] : []),
        ]);
        await withdrawFood(3);
        await closeBankChecked(q);
        await eatTo(65);

        // Walk south to Rantz (2630,2980)
        await q.walk('to rantz chompy', [{ x: 2630, z: 2980, tol: 3 }]);
        await q.talk('start chompybird', /^rantz$/i, [/sure|yes|ok|stabber/i], () => questStateOf(q, 'Big Chompy Bird Hunting') !== 'not started', { x: 2630, z: 2980 }, 35);
        await closeDlg();

        // Chisel Wolf bones FIRST so unnoted bones become 1 stackable tips slot, freeing inventory space for 5 Achey logs
        const boneTipsId = 2861;
        const ogreHeadlessId = 2865;
        for (let i = 0; i < 15 && q.has(ID.wolfBones); i++) {
            const c0 = q.cnt(boneTipsId);
            await q.useOnItem(ID.chisel, ID.wolfBones);
            await q.waitUntil(() => q.dialogOpen() || q.cnt(boneTipsId) > c0, 6);
            if (q.dialogOpen()) await q.converse([/arrow/i], () => !q.dialogOpen(), 8).catch(() => {});
            await waitTicks(q.s, 1);
        }
        let treeSkip = 0;
        for (let t = 0; t < 60 && q.cnt(ID.acheyLogs) < 5; t++) {
            await q.guard('chop achey');
            const trees = q.locs()
                .filter((l: any) => l.reachable !== false && /achey/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /chop/i.test(o.text)))
                .sort((a: any, b: any) => a.distance - b.distance);
            const tree = trees[treeSkip % Math.max(1, trees.length)];
            if (tree) {
                const c0 = q.cnt(ID.acheyLogs);
                await q.s.direct({ type: 'interactLoc', x: tree.x, z: tree.z, locId: tree.id, optionIndex: q.opIndex(tree, /chop/i) || 1, reason: 'SDK fast achey' });
                await q.waitUntil(() => q.cnt(ID.acheyLogs) > c0, 18);
                if (q.cnt(ID.acheyLogs) === c0) treeSkip++;
            } else {
                await waitTicks(q.s, 1);
            }
        }
        for (let i = 0; i < 8 && q.has(ID.acheyLogs); i++) {
            const c0 = q.cnt(ID.ogreShaft);
            await q.useOnItem(ID.knife, ID.acheyLogs);
            await q.waitUntil(() => q.dialogOpen() || q.cnt(ID.ogreShaft) > c0, 6);
            if (q.dialogOpen()) await q.converse([/arrow shaft|ogre arrow/i], () => !q.dialogOpen(), 8).catch(() => {});
            await waitTicks(q.s, 1);
        }
        for (let i = 0; i < 12 && q.has(ID.ogreShaft) && q.cnt(ID.feather) >= 4; i++) {
            const h0 = q.cnt(ogreHeadlessId);
            await q.useOnItem(ID.feather, ID.ogreShaft);
            await q.waitUntil(() => q.cnt(ogreHeadlessId) > h0 || q.dialogOpen(), 6);
            if (q.dialogOpen()) await q.converse([/ogre|arrow|make/i], () => !q.dialogOpen(), 8).catch(() => {});
            await waitTicks(q.s, 1);
        }
        for (let i = 0; i < 12 && q.has(ogreHeadlessId) && q.has(boneTipsId); i++) {
            const a0 = q.cnt(ID.ogreArrow);
            await q.useOnItem(boneTipsId, ogreHeadlessId);
            await q.waitUntil(() => q.cnt(ID.ogreArrow) > a0 || q.dialogOpen(), 6);
            await closeDlg();
            await waitTicks(q.s, 1);
        }
        console.log(`CHOMPY_ARROWS count=${q.cnt(ID.ogreArrow)} tips=${q.cnt(boneTipsId)} shafts=${q.cnt(ID.ogreShaft)}`);
        if (q.cnt(ID.ogreArrow) < 8) throw new Error(`Only crafted ${q.cnt(ID.ogreArrow)} Ogre arrows`);

        // Give 6 Ogre arrows to Rantz & answer how to lure chompys
        const CH_RANTZ = { x: 2630, z: 2981 };
        const CH_SPIT = { id: 3375, x: 2630, z: 2990 };
        const CH_CAVE_IN = { id: 3379, x: 2629, z: 2998 };
        const CH_CAVE_ARRIVE = { x: 2647, z: 9379 };
        const CH_CAVE_OUT = { id: 3380, x: 2646, z: 9377 };
        const CH_CHEST = { id: 3377, x: 2637, z: 9398 };
        const CH_BUBBLES = { x: 2600, z: 2966 };
        const CH_CLEARING = { x: 2635, z: 2967 };
        const chInCave = () => z() > 9000;
        const chToCave = async () => {
            if (chInCave()) return;
            await q.walk('to chompy cave', [{ x: CH_CAVE_IN.x, z: CH_CAVE_IN.z - 1, tol: 1 }]);
            await q.climb('chompy cave in', () => q.locAt(CH_CAVE_IN.x, CH_CAVE_IN.z) ?? CH_CAVE_IN, /enter/i, () => chInCave());
        };
        const chOutCave = async () => {
            if (!chInCave()) return;
            await q.walk('to chompy cave exit', [{ x: CH_CAVE_ARRIVE.x, z: CH_CAVE_ARRIVE.z, tol: 1 }]);
            await q.climb('chompy cave out', () => q.locAt(CH_CAVE_OUT.x, CH_CAVE_OUT.z) ?? q.findLoc(l => /cave exit/i.test(l.name ?? '')) ?? CH_CAVE_OUT, /walk through/i, () => !chInCave());
        };
        const chRantz = async (label: string, pats: RegExp[], ok: () => boolean, stopOpen = false) => {
            await chOutCave();
            await q.talk(label, /^rantz$/i, pats, ok, CH_RANTZ, 80, stopOpen);
        };

        await chRantz('rantz arrows', [/how do we make the chompys come/i], () => q.sawText(/fussie eaters/i), true);
        await q.converse([/^ok, thanks/i], () => !q.dialogOpen(), 30);

        // Cave chest (2637,9398) -> Ogre bellows (2871)
        await chToCave();
        await q.walk('to chompy chest', [{ x: CH_CHEST.x, z: CH_CHEST.z - 1, tol: 1 }]);
        for (let i = 0; i < 8 && !q.has(ID.bellowsEmpty); i++) {
            await closeDlg();
            const open = q.findLoc(l => l.id === 3378 && l.x === CH_CHEST.x && l.z === CH_CHEST.z);
            await q.opLoc(open ?? q.locAt(CH_CHEST.x, CH_CHEST.z) ?? CH_CHEST, 1);
            await q.waitUntil(() => q.has(ID.bellowsEmpty) || q.dialogOpen() || (!open && !!q.findLoc(l => l.id === 3378)), 8);
        }
        if (!q.has(ID.bellowsEmpty)) throw new Error('Failed to get Ogre bellows from cave chest');
        await closeDlg();

        const chBellows = () => [ID.bellows3, ID.bellows2, ID.bellows1].find(id => q.has(id));
        const fillToads = async () => {
            await chOutCave();
            await q.walk('to swamp bubbles', [{ x: CH_BUBBLES.x, z: CH_BUBBLES.z, tol: 3 }]);
            while (q.cnt(ID.bloatedToad) < 3) {
                await q.guard('chompy toads');
                for (const b of q.locs().filter((l: any) => /swamp bubbles/i.test(l.name ?? '')).sort((a: any, b: any) => Number(a.reachable === false) - Number(b.reachable === false) || a.distance - b.distance).slice(0, 4)) {
                    if (chBellows()) break;
                    await closeDlg();
                    await q.useOnLoc(ID.bellowsEmpty, b);
                    await q.waitUntil(() => !!chBellows(), 8);
                }
                if (!chBellows()) throw new Error('Failed to fill ogre bellows');
                const t0 = q.cnt(ID.bloatedToad);
                const toad = (q.st()?.nearbyNpcs ?? [])
                    .filter((n: any) => /^swamp toad$/i.test(n.name ?? ''))
                    .sort((a: any, b: any) => Number(a.reachable === false) - Number(b.reachable === false) || a.distance - b.distance)[0];
                if (!toad) { await q.walk('toad search', [{ x: CH_BUBBLES.x - 3, z: CH_BUBBLES.z, tol: 2 }]); continue; }
                await q.useOnNpc(chBellows()!, toad);
                await q.waitUntil(() => q.cnt(ID.bloatedToad) > t0, 10);
            }
        };
        await fillToads();

        await chRantz('rantz toad', [], () => q.sawText(/put da toadies over der/i));
        await closeDlg();

        const chOptOf = (n: any, re: RegExp): number | undefined => n?.optionsWithIndex?.find((o: any) => re.test(o.text))?.opIndex;
        const chLive = () => (q.st()?.nearbyNpcs ?? []).find((n: any) => /^chompy bird$/i.test(n.name ?? '') && chOptOf(n, /attack/i) !== undefined);
        const chDead = () => (q.st()?.nearbyNpcs ?? []).find((n: any) => /^chompy bird$/i.test(n.name ?? '') && chOptOf(n, /pluck/i) !== undefined);
        const chPlacedToad = () => (q.st()?.nearbyNpcs ?? []).find((n: any) => /^bloated toad$/i.test(n.name ?? ''));
        const chBait = async (label: string, done: () => boolean, maxTicks: number) => {
            const t1 = q.T();
            while (!done()) {
                await q.guard(label);
                if (q.T() - t1 > maxTicks) throw new Error(`${label}: no chompy`);
                if (!chLive() && !chPlacedToad()) {
                    if (!q.has(ID.bloatedToad)) await fillToads();
                    if (!q.near(CH_CLEARING.x, CH_CLEARING.z, 2)) await q.walk('to chompy clearing', [{ x: CH_CLEARING.x, z: CH_CLEARING.z, tol: 1 }]);
                    await closeDlg();
                    const c0 = q.cnt(ID.bloatedToad);
                    await q.s.direct({ type: 'useInventoryItem', slot: q.slot(ID.bloatedToad)!, optionIndex: 1, reason: 'SDK' });
                    await q.waitUntil(() => q.cnt(ID.bloatedToad) < c0, 5);
                    if (q.cnt(ID.bloatedToad) >= c0) { await q.walk('toad spot alt', [{ x: CH_CLEARING.x + 2, z: CH_CLEARING.z + 1, tol: 0 }]); continue; }
                }
                await waitTicks(q.s, 1);
            }
        };

        await chBait('rantz shot', () => q.msgCount(/rantz keeps missing/i) > 0, 900);
        await chRantz('rantz bow', [/come on, let me have a go/i, /i'm actually quite strong/i], () => q.has(ID.ogreBow) || worn(ID.ogreBow));
        await closeDlg();
        if (!q.has(ID.ogreBow) && !worn(ID.ogreBow)) throw new Error('Rantz did not give Ogre bow');

        await wear(ID.ogreBow);
        await wear(ID.ogreArrow);

        const chStartTick = q.T();
        let dryOgreArrows = 0;
        while (!q.has(ID.rawChompy)) {
            await q.guard('chompy kill');
            lootGuard.observe(q.st(), q.T());
            if (q.T() - chStartTick > 1200) throw new Error('Chompy kill timeout');
            if (await safePickup(ID.rawChompy, 6)) continue;
            if (!worn(ID.ogreArrow) || !chLive()) {
                if (await safePickup(ID.ogreArrow, 5) && q.has(ID.ogreArrow)) await wear(ID.ogreArrow);
            }
            if (!worn(ID.ogreArrow) && q.has(ID.ogreArrow)) await wear(ID.ogreArrow);
            const dead = chDead();
            if (dead) {
                lootGuard.recordKillAt(dead.tileX ?? dead.x, dead.tileZ ?? dead.z, dead.size ?? 1, lvl(), q.T(), dead.index, dead.id);
                await q.s.direct({ type: 'interactNpc', npcIndex: dead.index, optionIndex: chOptOf(dead, /pluck/i)!, reason: 'SDK' });
                await q.waitUntil(() => !!ground(ID.rawChompy), 8);
                continue;
            }
            const haveOgreAmmo = worn(ID.ogreArrow) || q.has(ID.ogreArrow);
            if (!haveOgreAmmo) {
                dryOgreArrows++;
                if (dryOgreArrows >= 8) throw new Error('Out of Ogre arrows during Chompy kill');
                await waitTicks(q.s, 1);
                continue;
            }
            dryOgreArrows = 0;
            const c = chLive();
            if (c) {
                lootGuard.noteAttacked(q.st(), c, q.T());
                if (!isPlayerTargetingNpc(q.st(), c.index)) await q.s.direct({ type: 'interactNpc', npcIndex: c.index, optionIndex: chOptOf(c, /attack/i)!, reason: 'SDK' });
                await waitTicks(q.s, 2);
                continue;
            }
            await chBait('chompy bait', () => !!chLive() || !!chDead(), 900);
        }

        // Stage 55: show Rantz -> ask Bugs & Fycie inside cave for seasonings -> cook on spitroast -> hand to Rantz
        await chRantz('rantz chompy', [], () => q.sawText(/go and ask 'em wat dey/i));
        await closeDlg();
        await chToCave();
        await q.talk('bugs seasoning', /^bugs$/i, [], () => q.sawText(/have[^a-z]+(equa leaves|cabbage)[^a-z]+wiv mine/i), { x: 2640, z: 9391 }, 40);
        await closeDlg();
        await q.talk('fycie seasoning', /^fycie$/i, [], () => q.sawText(/wants[^a-z]+(tomato|doogle leaves)[^a-z]+wiv mine/i), { x: 2650, z: 9393 }, 40);
        await closeDlg();
        await chOutCave();
        await q.walk('to chompy spitroast', [{ x: CH_SPIT.x, z: CH_SPIT.z - 1, tol: 1 }]);
        await q.step('cook seasoned chompy', () => q.useOnLoc(ID.rawChompy, q.locAt(CH_SPIT.x, CH_SPIT.z) ?? CH_SPIT), () => q.has(ID.cookedSChompy) || !q.has(ID.rawChompy), 12, 3);
        await q.converse([], () => questStateOf(q, 'Big Chompy Bird Hunting') === 'complete', 40).catch(() => {});
        if (questStateOf(q, 'Big Chompy Bird Hunting') !== 'complete' && q.has(ID.cookedSChompy)) {
            await chRantz('finish chompy', [], () => questStateOf(q, 'Big Chompy Bird Hunting') === 'complete');
        }
        await closeDlg();
        if (questStateOf(q, 'Big Chompy Bird Hunting') !== 'complete') throw new Error('Big Chompy Bird Hunting not complete');
        }

        // =========================================================================
        // 3. [Yanille: Barcrawl #7 Dragon Inn -> Chaos Druids (Guam + Harralander + 2x Ranarr)]
        // =========================================================================
        if (questStateOf(q, 'Watch Tower') === 'not started' || availBank(ID.harralander) < 1 || availBank(ID.ranarrWeed) < 2) {
        if (!q.near(2611, 3092, 60)) {
            await q.walk('to yanille bank post chompy', [{ x: 2611, z: 3092, tol: 2 }]);
        } else {
            await q.walk('to ardy/yanille bank pre druids', [{ x: q.near(2655, 3283, 50) ? 2655 : 2611, z: q.near(2655, 3283, 50) ? 3283 : 3092, tol: 2 }]);
        }
        await unequipAll();
        await openBankChecked(q);
        await depositAllExcept(new Set([ID.coins]));
        const alreadyHaveYanilleHerbs =
            (availBank(ID.guamLeaf) >= 1 || questStateOf(q, 'Watch Tower') === 'started')
            && availBank(ID.harralander) >= 1
            && availBank(ID.ranarrWeed) >= 2;
        if (!alreadyHaveYanilleHerbs) {
            const yanAmu = bestAmulet();
            const yanWep = bestMelee();
            await ctx.helpers.withdrawIds(q, [
                ...(yanWep ? [{ id: yanWep, amount: 1 }] : []),
                ...(yanAmu ? [{ id: yanAmu, amount: 1 }] : []),
                { id: ID.leatherGloves, amount: 1 },
                { id: ID.barcrawlCard, amount: 1 },
            ]);
            await withdrawFood(9);
            await closeBankChecked(q);
            if (yanWep) await wear(yanWep);
            if (yanAmu) await wear(yanAmu);
            await wear(ID.leatherGloves);

            // Barcrawl #7: Dragon Inn (2556,3078, 12 gp)
            await q.walk('to dragon inn bc7', [{ x: 2556, z: 3078, tol: 2 }]);
            await stampBarcrawl('barcrawl dragon inn', /^bartender$/i, 2556, 3078);

        // Yanille Agility Dungeon shed opens south through web loc 733 at (2569,3118) -> stairs (2569,3122)
        const slashYanilleWeb = async (side: 'in' | 'out') => {
            await q.walk(`to yanille web ${side}`, [{ x: 2569, z: side === 'in' ? 3117 : 3119, tol: 1 }]);
            const web = () => q.findLoc(l => l.id === 733 && l.x === 2569 && l.z === 3118);
            if (web()) {
                await q.step(`slash yanille web ${side}`, () => {
                    const w = web();
                    return w ? q.opLoc(w, 1) : q.waitTicks(1);
                }, () => !web(), 15, 3);
            }
        };
        await slashYanilleWeb('in');
        await q.walk('to yanille dungeon stairs', [{ x: 2569, z: 3121, tol: 1 }]);
        await q.climb('yanille stairs down', () => q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb/i.test(o.text))), /climb/i, () => z() > 9000);
        const recoverYanillePit = async (tag: string) => {
            if (x() < 2588) {
                await q.walk(`to yanille balance40up ${tag}`, [{ x: 2578, z: 9583, tol: 1 }]);
                await q.step(`yanille balance40up ${tag}`, () => q.opLoc(q.findLoc(l => l.id === 2316), 1), () => z() < 9540, 12, 4);
            } else {
                await q.walk(`to yanille pit stairs up ${tag}`, [{ x: 2620, z: 9561, tol: 2 }]);
                await q.step(`yanille pit stairs up ${tag}`, () => q.opLoc(q.findLoc(l => l.id === 1729), 1), () => z() < 9540, 12, 4);
            }
        };
        for (let t = 0; t < 10 && z() > 9489; t++) {
            await q.guard('yanille dungeon enter');
            if (z() >= 9540) {
                await recoverYanillePit('in');
            } else if (z() >= 9517) {
                await q.walk('to yanille ledge south', [{ x: 2580, z: 9520, tol: 1 }]);
                await q.step('yanille ledge south', () => q.opLoc(q.findLoc(l => l.id === 2303 && l.x === 2580 && Math.abs(l.z - 9519) <= 1), 1), () => z() <= 9513 || z() >= 9540, 18, 6);
            } else {
                await q.walk('to yanille monkeybars', [{ x: 2597, z: 9495, tol: 1 }]);
                await q.step('yanille monkeybars south', () => q.opLoc(q.findLoc(l => /monkeybars/i.test(l.name ?? '') && Math.abs(l.z - 9494) <= 1), 1), () => z() <= 9489 || z() >= 9540, 18, 6);
            }
        }
        if (z() > 9489 && z() !== 9496) {
            await q.walk('to yanille chaos druids check', [{ x: 2611, z: 9485, tol: 3 }]);
        } else {
            await q.walk('to yanille chaos druids', [{ x: 2611, z: 9485, tol: 3 }]);
        }

        const unidSet = new Set([ID.unidGuam, ID.unidHarralander, ID.unidRanarr]);
        const idAllHerbs = async () => {
            const toClean = q.inv().filter((i: any) => unidSet.has(i.id));
            if (toClean.length === 0) return;
            await batchProcess5PerTick(q, toClean, (item: any) =>
                q.s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: 1, reason: 'SDK 5/t identify herb' }));
        };
        const targetHerbsDone = () =>
            q.cnt(ID.guamLeaf) >= 1
            && q.cnt(ID.harralander) >= 1
            && (q.cnt(ID.ranarrWeed) >= 5 || (q.cnt(ID.ranarrWeed) >= 2 && q.inv().length >= 26));
        await fastKillAndLoot(q, {
            label: 'yanille chaos druids s7',
            guard: lootGuard,
            npcFilter: (n: any) => /^chaos druid$/i.test(n.name ?? '') && n.combatLevel > 0,
            lootIds: [
                ID.unidGuam, ID.guamLeaf,
                ID.unidHarralander, ID.harralander,
                ID.unidRanarr, ID.ranarrWeed,
                ID.vialWater, ID.law, ID.air, ID.nature, 231,
            ],
            stackableIds: new Set([ID.law, ID.air, ID.nature, ...GLOBAL_IRONMAN_STACKABLE_LOOT]),
            includeGlobalLoot: true,
            includeGlobalNonStackable: true,
            recenter: { x: 2611, z: 9485, radius: 5 },
            maxTicks: 1800,
            done: targetHerbsDone,
            onBeforeTick: async (budget) => {
                const toClean = q.inv().filter((i: any) => unidSet.has(i.id));
                for (const item of toClean) {
                    if (!budget.consume(1)) break;
                    await q.s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: 1, reason: 'SDK 5/t identify herb' });
                }
            },
        });
        await idAllHerbs();
        if (q.cnt(ID.guamLeaf) < 1 || q.cnt(ID.harralander) < 1 || q.cnt(ID.ranarrWeed) < 2) {
            throw new Error(`Herbs short: guam=${q.cnt(ID.guamLeaf)}, harra=${q.cnt(ID.harralander)}, ranarr=${q.cnt(ID.ranarrWeed)}`);
        }

        // Return across monkeybars -> balancing ledge north -> stairs up -> Yanille Bank
        for (let t = 0; t < 12 && z() >= 4000; t++) {
            await q.guard('yanille dungeon exit');
            if (z() >= 9540) {
                await recoverYanillePit('out');
            } else if (z() <= 9489 || (x() >= 2610 && z() <= 9502)) {
                await q.walk('to yanille monkeybars return', [{ x: 2597, z: 9488, tol: 1 }]);
                await q.step('yanille monkeybars north', () => q.opLoc(q.findLoc(l => /monkeybars/i.test(l.name ?? '') && Math.abs(l.z - 9489) <= 1), 1), () => z() >= 9493 || z() >= 9540, 18, 6);
            } else if (z() < 9517) {
                await q.walk('to yanille ledge north', [{ x: 2580, z: 9512, tol: 0 }]);
                await q.step('yanille ledge north', () => q.opLoc(q.findLoc(l => l.id === 2303 && l.x === 2580 && Math.abs(l.z - 9513) <= 1), 1), () => z() >= 9519 || z() >= 9540, 18, 6);
            } else {
                await q.walk('to yanille stairs up', [{ x: 2569, z: 9522, tol: 2 }]);
                await q.climb('yanille stairs up', () => q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb/i.test(o.text))), /climb/i, () => z() < 4000);
            }
        }
        if (z() >= 4000) throw new Error(`Failed to exit Yanille agility dungeon at ${x()},${z()}`);
        await slashYanilleWeb('out');

        // Grab 2x Death rune at Magic Guild (Lvl 75 Magic) if needed for Watch Tower City Guard
        await q.walk('to yanille bank pre watchtower', [{ x: 2569, z: 3116, tol: 2 }, { x: 2611, z: 3092, tol: 2 }]);
        await unequipAll();
        await openBankChecked(q);
        await depositAllExcept(new Set([ID.coins]));
        }
        const needDeathRune = availBank(ID.death) < 1 && questStateOf(q, 'Watch Tower') === 'not started';
        await closeBankChecked(q);
        if (needDeathRune) {
            await q.walk('to magic guild east door pre wt', [{ x: 2598, z: 3088, tol: 1 }]);
            await q.step('open magic guild east door in', () => {
                const d = q.findLoc(l => /door/i.test(l.name ?? '') && l.x === 2597 && (l.z === 3087 || l.z === 3088));
                return d ? q.opLoc(d, q.opIndex(d, /open/i)) : q.waitTicks(1);
            }, () => x() <= 2596, 10, 4);
            await q.walk('to magic guild stairs pre wt', [{ x: 2590, z: 3089, tol: 2 }]);
            await q.climb('magic guild up pre wt', () => q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => lvl() === 1);
            await q.walk('to magic store owner pre wt', [{ x: 2595, z: 3087, tol: 2 }]);
            await buyShopResilient(q, /^magic store owner$/i, [
                { nameOrRe: 'Death rune', id: ID.death, wantTotal: q.cnt(ID.death) + 2, stackable: true },
                ...(!(q.has(ID.staffAir) || worn(ID.staffAir)) && availBank(ID.air) + q.cnt(ID.air) < 30 ? [{ nameOrRe: 'Air rune', id: ID.air, wantTotal: q.cnt(ID.air) + 30, stackable: true }] : []),
                ...(!(q.has(ID.staffWater) || worn(ID.staffWater)) && availBank(ID.water) + q.cnt(ID.water) < 15 ? [{ nameOrRe: 'Water rune', id: ID.water, wantTotal: q.cnt(ID.water) + 15, stackable: true }] : []),
            ]);
            await q.climb('magic guild down pre wt', () => q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))), /climb-down/i, () => lvl() === 0);
            await q.walk('to magic guild east exit pre wt', [{ x: 2596, z: 3088, tol: 1 }]);
            await q.step('open magic guild east door out', () => {
                const d = q.findLoc(l => /door/i.test(l.name ?? '') && l.x === 2597 && (l.z === 3087 || l.z === 3088));
                return d ? q.opLoc(d, q.opIndex(d, /open/i)) : q.waitTicks(1);
            }, () => x() >= 2597, 10, 4);
            if (q.cnt(ID.death) < 1) {
                await q.walk('to yanille bank death tele', [{ x: 2611, z: 3092, tol: 2 }]);
                await openBankChecked(q);
                await ctx.helpers.withdrawIds(q, [
                    ...(availBank(ID.staffAir) > 0 ? [{ id: ID.staffAir, amount: 1 }] : []),
                    ...(availBank(ID.law) > 0 ? [{ id: ID.law, amount: Math.min(4, availBank(ID.law)) }] : []),
                    ...(availBank(ID.water) > 0 ? [{ id: ID.water, amount: Math.min(4, availBank(ID.water)) }] : []),
                ]);
                await withdrawFood(6);
                await closeBankChecked(q);
                if (q.has(ID.staffAir)) await wear(ID.staffAir);
                await eatTo(70);
                if (q.cnt(ID.death) < 1) {
                    await q.walk('to ardy south bank lundail wt death', [{ x: 2655, z: 3283, tol: 2 }]);
                    await unequipAll();
                    await openBankChecked(q);
                    await depositAllExcept(new Set());
                    await ctx.helpers.withdrawIds(q, [
                        ...(availBank(ID.coins) > 0 ? [{ id: ID.coins, amount: Math.min(4000, availBank(ID.coins)) }] : []),
                        ...(availBank(ID.knife) > 0 ? [{ id: ID.knife, amount: 1 }] : []),
                        ...(availBank(ID.staffAir) > 0 ? [{ id: ID.staffAir, amount: 1 }] : []),
                        ...(availBank(ID.law) > 0 ? [{ id: ID.law, amount: Math.min(2, availBank(ID.law)) }] : []),
                        ...(availBank(ID.water) > 0 ? [{ id: ID.water, amount: Math.min(2, availBank(ID.water)) }] : []),
                    ]);
                    await withdrawFood(6);
                    await closeBankChecked(q);
                    if (q.has(ID.staffAir)) await wear(ID.staffAir);
                    await eatTo(70);
                    const slashMageWeb = async (label: string, wx: number, wz: number, tx: number, tz: number, arrived: () => boolean) => {
                        for (let i = 0; i < 24 && !arrived(); i++) {
                            await q.guard(label);
                            const w = q.findLoc(l => /web/i.test(l.name ?? '') && Math.abs(l.x - wx) <= 1 && Math.abs(l.z - wz) <= 1 && (l.optionsWithIndex ?? []).some((o: any) => /slash/i.test(o.text)));
                            if (w) {
                                await q.useOnLoc(ID.knife, w);
                                await q.waitUntil(() => !q.findLoc(l => l.id === w.id && l.x === w.x && l.z === w.z), 6);
                            } else {
                                await q.s.direct({ type: 'walkTo', x: tx, z: tz, running: true, reason: 'SDK' });
                                await q.waitUntil(arrived, 8);
                            }
                        }
                        if (!arrived()) throw new Error(`${label} failed at ${x()},${z()}`);
                    };
                    await q.walk('to ardy lever wt death', [{ x: 2561, z: 3311, tol: 1 }]);
                    await q.step('pull wildy lever in wt death', () => q.opLoc(q.findLoc(l => /lever/i.test(l.name ?? '')) ?? { id: 1814, x: 2561, z: 3311 }, 1), () => z() >= 3900 || q.dialogOpen(), 12, 4);
                    await q.converse([/don't show this message again/i, /yes i'm brave/i], () => z() >= 3900, 30);
                    await closeDlg();
                    await q.walk('to wildy web 1 wt death', [{ x: 3158, z: 3950, tol: 1 }]);
                    await slashMageWeb('slash web 1 in wt death', 3158, 3951, 3158, 3952, () => z() >= 3952);
                    await q.walk('to wildy web 2 wt death', [{ x: 3129, z: 3957, tol: 2 }, { x: 3111, z: 3955, tol: 2 }, { x: 3096, z: 3957, tol: 1 }]);
                    await slashMageWeb('slash web 2 in wt death', 3095, 3957, 3094, 3957, () => x() <= 3094);
                    await slashMageWeb('slash web 3 in wt death', 3093, 3957, 3092, 3957, () => x() <= 3092);
                    await q.climb('mage bank ladder down wt death', () => q.locAt(3091, 3957) ?? { id: 2871, x: 3091, z: 3957 }, /climb-down/i, () => x() < 2600 && z() > 4600);
                    await buyShopResilient(q, /^lundail$/i, [
                        { nameOrRe: 'Death rune', id: ID.death, wantTotal: q.cnt(ID.death) + 5, stackable: true },
                        ...(!(q.has(ID.staffAir) || worn(ID.staffAir)) && availBank(ID.air) + q.cnt(ID.air) < 30 ? [{ nameOrRe: 'Air rune', id: ID.air, wantTotal: q.cnt(ID.air) + 30, stackable: true }] : []),
                        ...(!(q.has(ID.staffWater) || worn(ID.staffWater)) && availBank(ID.water) + q.cnt(ID.water) < 15 ? [{ nameOrRe: 'Water rune', id: ID.water, wantTotal: q.cnt(ID.water) + 15, stackable: true }] : []),
                    ]);
                    await q.climb('mage bank ladder up wt death', () => q.findLoc(l => /ladder/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => z() < 4200);
                    await slashMageWeb('slash web 3 out wt death', 3093, 3957, 3094, 3957, () => x() >= 3094);
                    await slashMageWeb('slash web 2 out wt death', 3095, 3957, 3096, 3957, () => x() >= 3096);
                    await q.walk('to web 1 out wt death', [{ x: 3111, z: 3955, tol: 2 }, { x: 3129, z: 3957, tol: 2 }, { x: 3158, z: 3952, tol: 1 }]);
                    await slashMageWeb('slash web 1 out wt death', 3158, 3951, 3158, 3950, () => z() <= 3950);
                    await q.walk('to wildy lever out wt death', [{ x: 3154, z: 3924, tol: 1 }]);
                    await q.step('pull wildy lever out wt death', () => q.opLoc(q.findLoc(l => /lever/i.test(l.name ?? '')) ?? { id: 1815, x: 3153, z: 3923 }, 1), () => z() < 3400, 12, 4);
                }
                if (q.cnt(ID.death) < 1) {
                    throw new Error('Missing Death rune after Magic Guild and Lundail');
                }
            }
            await q.walk('back to yanille bank pre wt', [{ x: 2611, z: 3092, tol: 2 }]);
        }
        }

        // =========================================================================
        // 4. [Watch Tower (+4 QP -> 81 QP, +382,500 Magic -> ~79 Magic) + Magic Guild Runes]
        // =========================================================================
        if (questStateOf(q, 'Watch Tower') !== 'complete') {
        await openBankChecked(q);
        await depositAllExcept(new Set([ID.coins]));
        const resumeWtAtCrystal4 =
            (availBank(ID.crystal1) + q.cnt(ID.crystal1) >= 1)
            && (availBank(ID.crystal2) + q.cnt(ID.crystal2) >= 1)
            && (availBank(ID.crystal3) + q.cnt(ID.crystal3) >= 1);
        const recoverWtStarted = !resumeWtAtCrystal4 && questStateOf(q, 'Watch Tower') === 'started';
        if (recoverWtStarted && availBank(ID.coins) + q.cnt(ID.coins) < 7000) {
            await withdrawFood(6);
            await closeBankChecked(q);
            await eatTo(70);
            await q.walk('to ardy castle knight wt gp', [{ x: 2582, z: 3297, tol: 2 }]);
            for (let k = 0; k < 300 && q.cnt(ID.coins) < 7200; k++) {
                await q.guard('wt knight gp reclaim');
                const kn = (q.st()?.nearbyNpcs ?? [])
                    .filter((n: any) => /knight/i.test(n.name ?? '') && (n.optionsWithIndex ?? []).some((o: any) => /pickpocket/i.test(o.text)))
                    .sort((a: any, b: any) => a.distance - b.distance)[0];
                if (kn) {
                    const op = kn.optionsWithIndex.find((o: any) => /pickpocket/i.test(o.text))?.opIndex ?? 3;
                    await q.s.direct({ type: 'interactNpc', npcIndex: kn.index, optionIndex: op, reason: 'SDK wt gp reclaim' });
                }
                await waitTicks(q.s, 2);
            }
            await q.walk('to ardy south bank post wt gp', [{ x: 2655, z: 3283, tol: 2 }]);
            await openBankChecked(q);
            await depositAllExcept(new Set([ID.coins]));
        }
        const totalBankFood = [ID.swordfish, ID.lobster, ID.cake, ID.chocCake, ID.cake23, ID.stew, ID.bread, ID.cakeSlice, ID.chocSlice].reduce((s, id) => s + availBank(id), 0);
        const needWtFood = (resumeWtAtCrystal4 || recoverWtStarted) ? totalBankFood < 14 : availBank(ID.cake) < 3;
        const needWtRopes = resumeWtAtCrystal4 ? 0 : Math.max(0, 2 - availBank(ID.rope));
        const needWtVial = (resumeWtAtCrystal4 || recoverWtStarted) ? false : (availBank(ID.vialWater) + q.cnt(ID.vialWater)) < 1;
        const needWtPick = !hasAnyOwnedPickaxe(q);
        const needWtTinder = (availBank(ID.litCandle) + q.cnt(ID.litCandle)) < 1 && (availBank(ID.tinderbox) + q.cnt(ID.tinderbox)) < 1;
        if (needWtFood || totalBankFood < 16 || needWtRopes > 0 || needWtVial || needWtPick || needWtTinder) {
            if (availBank(ID.law) >= 2 && (availBank(ID.water) >= 2 || availBank(ID.staffWater) > 0 || q.has(ID.staffWater) || worn(ID.staffWater)) && q.cheb(2655, 3283) > 40) {
                await ctx.helpers.withdrawIds(q, [
                    { id: ID.law, amount: 2 },
                    ...(availBank(ID.water) > 0 ? [{ id: ID.water, amount: Math.min(2, availBank(ID.water)) }] : []),
                    ...(!q.has(ID.staffWater) && !worn(ID.staffWater) && availBank(ID.staffWater) > 0 ? [{ id: ID.staffWater, amount: 1 }] : []),
                ]);
                await closeBankChecked(q);
                await safeTeleWithStaff(q, 'ardougne tele wt food', 'magic:ardougne_teleport', 2661, 3301);
            } else {
                await closeBankChecked(q);
                await q.walk('walk to east ardougne wt supplies', [{ x: 2613, z: 3294, tol: 3 }]);
            }
            if (needWtFood || totalBankFood < 16) {
                await q.walk('to ardy baker wt food', [{ x: 2655, z: 3311, tol: 2 }]);
                await buyShopResilient(q, /^baker$/i, [
                    { nameOrRe: /^cake$/i, id: ID.cake, wantTotal: q.cnt(ID.cake) + 3, stackable: false },
                    { nameOrRe: /^bread$/i, id: ID.bread, wantTotal: q.cnt(ID.bread) + 10, stackable: false },
                    { nameOrRe: /chocolate slice/i, id: ID.chocSlice, wantTotal: q.cnt(ID.chocSlice) + 8, stackable: false },
                ]);
            }
            if (needWtRopes > 0 || needWtVial || needWtPick || needWtTinder) {
                await q.walk('to ardy aemad supplies', [{ x: 2613, z: 3294, tol: 2 }]);
                await buyShopResilient(q, /^aemad$/i, [
                    ...(needWtRopes > 0 ? [{ nameOrRe: /^rope$/i, id: ID.rope, wantTotal: q.cnt(ID.rope) + needWtRopes, stackable: false }] : []),
                    ...(needWtPick ? [{ nameOrRe: /bronze pickaxe/i, id: ID.bronzePick, wantTotal: 1, stackable: false }] : []),
                    ...(needWtTinder ? [{ nameOrRe: /^tinderbox$/i, id: ID.tinderbox, wantTotal: 1, stackable: false }] : []),
                    ...(needWtVial ? [{ nameOrRe: /vial of water/i, id: ID.vialWater, wantTotal: 1, stackable: false }] : []),
                ]);
                if (needWtVial && !q.has(ID.vialWater) && availBank(ID.vialWater) < 1) {
                    await q.walk('to ardy port jiminua vial', [{ x: 2679, z: 3275, tol: 3 }]);
                    await charter('sail ardy to brimhaven jiminua vial', /^captain barnaby$/i, 2775, 3234, [/^yes please/i]);
                    await q.walk('to jiminua tai bwo vial', [{ x: 2771, z: 3180, tol: 3 }, { x: 2775, z: 3108, tol: 3 }]);
                    await buyShopResilient(q, /^jiminua$/i, [
                        { nameOrRe: /vial of water/i, id: ID.vialWater, wantTotal: q.cnt(ID.vialWater) + 3, stackable: false },
                    ]);
                    await q.walk('to brimhaven dock post jiminua vial', [{ x: 2772, z: 3234, tol: 3 }]);
                    await charter('sail brimhaven to ardy jiminua vial', /^customs officer$/i, 2683, 3275, [/can i journey on this ship/i, /search away, i have nothing to hide/i, /^ok\.?$/i]);
                }
                if (needWtVial && !q.has(ID.vialWater) && availBank(ID.vialWater) < 1) {
                    throw new Error('Missing Vial of water after Jatix, Aemad & Jiminua');
                }
            }
            await q.walk('to ardy south bank wt', [{ x: 2655, z: 3283, tol: 2 }]);
            await openBankChecked(q);
            await depositAllExcept(new Set([ID.coins]));
        }
        const wtAmu = bestAmulet();
        const wtWep = bestMelee();
        const wtPickId = bestOwnedPickaxeId(q) ?? ID.bronzePick;
        if (resumeWtAtCrystal4 || recoverWtStarted) {
            await ctx.helpers.withdrawIds(q, [
                ...(wtWep ? [{ id: wtWep, amount: 1 }] : []),
                ...(wtAmu ? [{ id: wtAmu, amount: 1 }] : []),
                { id: ID.leatherGloves, amount: 1 },
                { id: wtPickId, amount: 1 },
                ...(availBank(ID.rope) > 0 && recoverWtStarted && availBank(ID.crystal1) < 1 ? [{ id: ID.rope, amount: 1 }] : []),
                ...(availBank(ID.skavidMap) > 0 ? [{ id: ID.skavidMap, amount: 1 }] : []),
                ...(availBank(ID.litCandle) > 0
                    ? [{ id: ID.litCandle, amount: 1 }]
                    : [{ id: ID.tinderbox, amount: 1 }, { id: ID.unlitCandle, amount: 1 }]),
                ...(availBank(ID.crystal1) > 0 ? [{ id: ID.crystal1, amount: 1 }] : []),
                ...(availBank(ID.crystal2) > 0 ? [{ id: ID.crystal2, amount: 1 }] : []),
                ...(availBank(ID.crystal3) > 0 ? [{ id: ID.crystal3, amount: 1 }] : []),
                ...(availBank(ID.crystal4) > 0 ? [{ id: ID.crystal4, amount: 1 }] : []),
            ]);
            await withdrawFood(14);
            await eatTo(76);
            await withdrawFood(14);
            await closeBankChecked(q);
            if (prayerPts() < 40) {
                await prayAt('ardougne monastery altar wt resume', 2604, 3208);
            }
        } else {
        await ctx.helpers.withdrawIds(q, [
            ...(wtWep ? [{ id: wtWep, amount: 1 }] : []),
            ...(wtAmu ? [{ id: wtAmu, amount: 1 }] : []),
            { id: ID.leatherGloves, amount: 1 },
            { id: wtPickId, amount: 1 },
            { id: ID.tinderbox, amount: 1 },
            { id: ID.unlitCandle, amount: 1 },
            { id: ID.rope, amount: 2 },
            { id: ID.vialWater, amount: 1 },
            { id: ID.guamLeaf, amount: 1 },
            { id: ID.groundBatBones, amount: 1 },
            { id: ID.death, amount: 1 },
            { id: ID.dragonBones, amount: 1 },
            ...(availBank(ID.goldBar) > 0 ? [{ id: ID.goldBar, amount: 1 }] : []),
        ]);
        await withdrawFood(7);
        await eatTo(70);
        await withdrawFood(14);
        await closeBankChecked(q);
        if (q.cheb(2549, 3121) > 80) {
            await prayAt('ardougne monastery altar pre wt', 2604, 3208);
            await q.walk('to watchtower from monastery', [{ x: 2549, z: 3121, tol: 2 }]);
        } else if (prayerPts() < 40) {
            await prayAt('ardougne monastery altar wt', 2604, 3208);
            await q.walk('to watchtower post monastery', [{ x: 2549, z: 3121, tol: 2 }]);
        }
        if (!q.has(ID.goldBar)) {
            recordDiscrepancy(SWEEP, 'Watch Tower Missing Gold Bar', 'Bank holds Gold bar (2357) for Gu\'Tanoth East Gate', 'Gold bar (2357) missing from Sweep 6 save bank; smelting or sourcing required', 'bug', q.T());
            throw new Error('Missing Gold bar (2357) in bank for Watch Tower');
        }
        }
        if (wtWep) await wear(wtWep);
        if (wtAmu) await wear(wtAmu);
        await wear(ID.leatherGloves);

        // Light candle so we have lit light source for Skavid caves
        if (!q.has(ID.litCandle)) {
            await q.step('light candle wt', () => q.useOnItem(ID.tinderbox, ID.unlitCandle), () => q.has(ID.litCandle), 6, 3);
        }

        // Ported from verified scripts/generated/quest-itwatchtower.ts
        {
            const WT_N = {
                wizard: 872, og: 853, grew: 854, toban: 855, gorad: 856,
                guard1: 858, guard2: 859, cityGuard: 862,
                scared: 863, mad: 864, talker1: 865, talker2: 866, talker3: 867, talker4: 868,
                enclaveGuard: 870, shaman: 871, trader2: 875, ogre: 115,
            };
            const WT_L = {
                rocks: { id: 2299, x: 2548, z: 3119 },
                ladderUp1: { id: 2796, x: 2549, z: 3111 },
                ladderDown2: { id: 2797, x: 2549, z: 3111 },
                ladderTop1: { id: 1746, x: 2544, z: 3111 },
                lever: { id: 2794, x: 2543, z: 3115 },
                bush: { id: 2799, x: 2544, z: 3134 },
                ropeTree: { id: 2326, x: 2499, z: 3087 },
                swingOut: { id: 2324, x: 2511, z: 3090 },
                tobanCave: { id: 2811, x: 2499, z: 2989 },
                tobanLadder: { id: 2812, x: 2575, z: 3029 },
                tobanChest: { id: 2790, x: 2575, z: 3031 },
                gate2: { id: 2788, x: 2504, z: 3062 },
                gate1out: { id: 2787, x: 2549, z: 3028 },
                counter: { id: 2793, x: 2506, z: 3023 },
                battlement: { id: 2832, x: 2507, z: 3011 },
                jump1: { id: 2830, x: 2530, z: 3026 },
                jump2: { id: 2831, x: 2531, z: 3029 },
                cave1: { id: 2805, x: 2560, z: 3022 },
                cave2: { id: 2806, x: 2522, z: 3068 },
                cave3: { id: 2807, x: 2539, z: 3052 },
                cave4: { id: 2808, x: 2552, z: 3052 },
                cave5: { id: 2809, x: 2553, z: 3033 },
                cave6: { id: 2810, x: 2527, z: 3011 },
                exit1: { id: 2817, x: 2497, z: 9418 },
                exit2: { id: 2818, x: 2532, z: 9470 },
                exit3: { id: 2819, x: 2518, z: 9456 },
                exit4: { id: 2820, x: 2497, z: 9451 },
                exit5: { id: 2821, x: 2504, z: 9442 },
                exit6: { id: 2822, x: 2521, z: 9411 },
                enclaveExit: { id: 2813, x: 2598, z: 9468 },
                rock: { id: 2816, x: 2590, z: 9449 },
            } as const;
            type WtL = { id: number; x: number; z: number };
            const WT_GATES = [[2504, 3062], [2504, 3063], [2549, 3028], [2550, 3028]] as const;
            const inBox = (x0: number, z0: number, x1: number, z1: number, level = 0) => lvl() === level && x() >= x0 && x() <= x1 && z() >= z0 && z() <= z1;

            const wtTexts: string[] = [];
            let wtLastTickText = '';
            const lite: any = (q.s as any).client;
            if (lite && typeof lite.ifMutable === 'function' && !lite.__wtHooked) {
                const prevMutable = lite.ifMutable;
                const chatRoots = new Set([...CONTINUE_ROOTS, ...CHOICE_ROOTS]);
                const recordBurstLine = createBurstPageRecorder(chatRoots, joined => { wtTexts.push(joined); wtLastTickText = joined; });
                lite.ifMutable = function (id: number) {
                    const com: any = prevMutable.call(this, id);
                    if (com && !com.__stepText) {
                        const desc = Object.getOwnPropertyDescriptor(com, 'text');
                        let v = com.text;
                        Object.defineProperty(com, 'text', {
                            configurable: true,
                            enumerable: true,
                            get: () => (desc?.get ? desc.get.call(com) : v),
                            set: (val: any) => {
                                if (desc?.set) desc.set.call(com, val);
                                else v = val;
                                recordBurstLine(id, com.layerId, val);
                            },
                        });
                        com.__stepText = true;
                    }
                    return com;
                };
                lite.__wtHooked = true;
            }
            let wtActive = true;
            q.s.onTick(() => {
                if (!wtActive) return;
                const d: any = q.s.sdk.getDialog();
                const t = d?.isOpen ? [d.text ?? '', ...(d.allComponents ?? []).map((c: any) => c.text ?? '')].filter(Boolean).join(' ') : '';
                if (t && t !== wtLastTickText) { wtTexts.push(t); wtLastTickText = t; }
                for (const msg of (q.st()?.gameMessages ?? []).slice(-3)) { const k = `#${msg.tick}:${msg.text}`; if (!wtTexts.includes(k)) wtTexts.push(k); }
            });
            const wtMark = () => wtTexts.length;
            const wtSeen = (re: RegExp, m: number) => wtTexts.slice(m).some(t => re.test(t));

            for (const [gx, gz] of WT_GATES) q.blockDoor(0, gx, gz);
            const gateDoors = WT_GATES.map(([gx, gz]) => pf.getDoorAt(0, gx, gz)).filter(Boolean) as any[];
            const REG = new Map<string, boolean>();
            const sameRegion = (ax: number, az: number): boolean => {
                if (lvl() !== 0) return false;
                const k = `${ax},${az}|${x()},${z()}`;
                const c = REG.get(k); if (c !== undefined) return c;
                const reach = (sx: number, sz: number, tx: number, tz: number) => {
                    if (sx === tx && sz === tz) return true;
                    let p: Array<{ x: number; z: number }> = [];
                    try { p = pf.findLongPath(0, sx, sz, tx, tz, 800, gateDoors); } catch { p = []; }
                    const e = p[p.length - 1];
                    return !!e && e.x === tx && e.z === tz;
                };
                const r = q.cheb(ax, az) < 40 && (reach(x(), z(), ax, az) || reach(ax, az, x(), z()));
                REG.set(k, r); return r;
            };
            const onIsland = () => inBox(2502, 3077, 2522, 3095);
            const onPlateau = () => sameRegion(2576, 3029);
            const inEnclave = () => inBox(2560, 9390, 2630, 9480);
            const inCaves = () => inBox(2490, 9400, 2545, 9480);
            const wCity = () => inBox(2490, 3005, 2507, 3061) || inBox(2490, 3013, 2525, 3045);
            const ePocket = () => inBox(2520, 3005, 2560, 3027);
            const jumpPocket = () => inBox(2508, 3005, 2535, 3027);
            const ledgeBox = () => inBox(2526, 3028, 2550, 3040);

            const npcOf = (id: number): any => (q.st()?.nearbyNpcs ?? []).filter((n: any) => n.id === id).sort((a: any, b: any) => a.distance - b.distance)[0];
            const locOf = (l: WtL): any => q.findLoc((k: any) => k.id === l.id && k.x === l.x && k.z === l.z) ?? l;
            const wtGo = async (label: string, tx: number, tz: number, tol = 2) => { if (q.cheb(tx, tz) > tol) await q.walk(label, [{ x: tx, z: tz, tol }]); };
            const wtOpLoc = async (label: string, l: WtL, done: () => boolean, o: { op?: number; pats?: RegExp[]; tries?: number; ticks?: number } = {}) => {
                for (let i = 0; i < (o.tries ?? 5) && !done(); i++) {
                    await q.guard(label);
                    if (i > 0) q.stats.retries++;
                    if (!q.dialogOpen()) {
                        await q.opLoc(locOf(l), o.op ?? 1);
                        await q.waitUntil(() => q.dialogOpen() || done(), o.ticks ?? 20);
                    }
                    let shut = 0;
                    await q.converse(o.pats ?? [], () => { shut = q.dialogOpen() ? 0 : shut + 1; return (done() && !q.dialogOpen()) || shut >= 3; }, 60);
                }
                if (!done()) throw new Error(`wt loc ${label}`);
            };
            const wtTalk = async (label: string, id: number, pats: RegExp[], ok: () => boolean, maxTicks = 80) => {
                for (let i = 0; i < 4 && !ok(); i++) {
                    await q.guard(label);
                    if (i > 0) {
                        q.stats.retries++;
                        const st = q.st();
                        const selfSlot = (q.s as any).client?.selfSlot;
                        const att = (st?.nearbyNpcs ?? []).find((n: any) => n.combatLevel > 0 && n.id !== id && isNpcTargetingMe(st, n, selfSlot))
                            ?? (st?.nearbyNpcs ?? []).find((n: any) => n.id === WT_N.ogre && n.distance <= 5);
                        if (att) {
                            await q.attack(att);
                            await q.waitUntil(() => !(q.st()?.nearbyNpcs ?? []).some((n: any) => n.index === att.index), 40);
                        }
                    }
                    const n = npcOf(id);
                    if (!n) throw new Error(`${label}: no npc ${id}`);
                    if (!q.dialogOpen()) { await q.talkTo(n); await q.waitUntil(() => q.dialogOpen() || ok(), 25); }
                    let shut = 0;
                    await q.converse(pats, () => { shut = q.dialogOpen() ? 0 : shut + 1; return (ok() && !q.dialogOpen()) || shut >= 3; }, maxTicks);
                }
                if (!ok()) throw new Error(`wt talk ${label}`);
            };
            const wtGive = async (label: string, item: number, id: number, ok: () => boolean, pats: RegExp[] = [], tries = 4) => {
                for (let i = 0; i < tries && !ok(); i++) {
                    await q.guard(label);
                    if (i > 0) q.stats.retries++;
                    if (!q.dialogOpen()) {
                        const n = npcOf(id);
                        if (!n) throw new Error(`${label}: no npc ${id}`);
                        if (!q.has(item)) throw new Error(`${label}: no item ${item}`);
                        await q.useOnNpc(item, n);
                        await q.waitUntil(() => q.dialogOpen() || ok(), 20);
                    }
                    let shut = 0;
                    await q.converse(pats, () => { shut = q.dialogOpen() ? 0 : shut + 1; return (ok() && !q.dialogOpen()) || shut >= 3; }, 60);
                    await q.waitUntil(ok, 6);
                }
                if (!ok()) throw new Error(`wt give ${label}`);
            };
            const wtPickup = async (label: string, id: number) => {
                for (let t = 0; t < 15; t++) {
                    if (await safePickup(id, 8)) return;
                    await waitTicks(q.s, 3);
                }
                throw new Error(`${label}: no ground item ${id}`);
            };
            const wtDrop = async (id: number) => { const it = q.inv().find((e: any) => e.id === id); if (it) { await q.s.direct({ type: 'dropItem', slot: it.slot, reason: 'SDK' }); await waitTicks(q.s, 1); } };

            const toTop = async () => {
                if (lvl() === 2) return;
                if (lvl() === 0) {
                    await wtGo('watchtower', 2549, 3121, 3);
                    await q.climb('climbing rocks', () => locOf(WT_L.rocks), /climb/i, () => lvl() === 1);
                }
                if (lvl() === 1) await q.climb('ladder up', () => locOf(WT_L.ladderUp1), /climb-up/i, () => lvl() === 2);
            };
            const toGround = async () => {
                if (lvl() === 2) {
                    const l2 = q.findLoc(l => l.id === WT_L.ladderDown2.id) ?? locOf(WT_L.ladderDown2);
                    await q.climb('ladder down', () => l2, /climb-down/i, () => lvl() === 1);
                }
                if (lvl() === 1) await q.climb('ladder top', () => locOf(WT_L.ladderTop1), /climb-down/i, () => lvl() === 0);
                if (inBox(2538, 3105, 2556, 3118)) await q.walk('tower door', [{ x: 2549, z: 3121, tol: 1 }]);
            };

            const islandIn = async () => {
                if (onIsland()) return;
                await wtGo('rope tree', 2500, 3087, 1);
                await q.step('rope swing', () => q.useOnLoc(ID.rope, locOf(WT_L.ropeTree)), () => onIsland(), 25, 4);
            };
            const islandOut = async () => {
                await wtGo('swing stand', 2511, 3091, 0);
                await wtOpLoc('swing off', WT_L.swingOut, () => !onIsland());
            };
            const cave = async (label: string, entry: WtL, exit: WtL, talker: number, pats: RegExp[], done: (m0: number) => boolean, pick: number[] = []) => {
                if (!inCaves()) {
                    await wtGo(`${label} entry`, entry.x, entry.z, 3);
                    await wtOpLoc(`${label} in`, entry, () => inCaves(), { ticks: 25 });
                }
                const m0 = wtMark();
                if (talker) await wtTalk(label, talker, pats, () => done(m0), 120);
                for (const id of pick) if (!q.has(id)) await wtPickup(`${label} pick ${id}`, id);
                await wtOpLoc(`${label} out`, exit, () => !inCaves());
            };
            const enclaveIn = async () => {
                if (inEnclave()) return;
                if (ePocket()) { await wtGo('gate1 inside', 2549, 3027, 0); await wtOpLoc('gate1 out', WT_L.gate1out, () => z() >= 3028); }
                if (!q.has(ID.nightshade)) await cave('cave2 nightshade', WT_L.cave2, WT_L.exit2, 0, [], () => true, [ID.nightshade]);
                if (!wCity()) {
                    await toGround();
                    if (prayerPts() < 20) await prayAt('ardougne monastery pre enclaveIn', 2604, 3208);
                    await wtGo('gate2 outside', 2504, 3062, 0);
                    await wtOpLoc('gate2 in', WT_L.gate2, () => x() <= 2503 && z() <= 3063);
                }
                await wtGo('enclave corner nw', 2500, 3052, 1);
                await wtGo('enclave ne', 2512, 3049, 1);
                await setPfm(true);
                await wtGo('enclave east', 2512, 3037, 1);
                await wtGo('enclave guard', 2508, 3038, 2);
                for (const ogre of (q.st()?.nearbyNpcs ?? []).filter((n: any) => n.id === WT_N.ogre && n.distance <= 5)) {
                    await q.attack(ogre);
                    await q.waitUntil(() => !(q.st()?.nearbyNpcs ?? []).some((n: any) => n.index === ogre.index), 45);
                }
                await wtGive('nightshade on guard', ID.nightshade, WT_N.enclaveGuard, () => inEnclave());
                await setPfm(false);
            };
            const enclaveOut = async () => {
                if (!inEnclave()) return;
                if (z() >= 9444 && z() < 9458 && x() <= 2595) {
                    await wtGo('enclave exit w', 2582, 9451, 1);
                    await wtGo('enclave exit nw', 2582, 9461, 1);
                    await wtGo('enclave exit ne', 2598, 9461, 1);
                }
                await wtGo('enclave exit', 2598, 9467, 1);
                await wtOpLoc('enclave exit', WT_L.enclaveExit, () => !inEnclave());
            };

            // 1. Wizard: start (skip Steps 1-18 when resuming or recovering Crystals)
            if (!resumeWtAtCrystal4 && !recoverWtStarted) {
            await toTop();
            let m = wtMark();
            await wtTalk('wizard start', WT_N.wizard, [/what's the matter/i, /spell doesn't work/i, /can I be of help/i], () => wtSeen(/try searching the surrounding area/i, m));

            // 2. Bush north of tower -> fingernails
            await toGround();
            await wtGo('nail bush', 2544, 3133, 1);
            await wtOpLoc('nail bush', WT_L.bush, () => q.has(ID.fingernails));

            // 3. Wizard with nails
            await toTop();
            m = wtMark();
            await wtTalk('wizard nails', WT_N.wizard, [/what do you suggest I do/i, /so what do I do/i], () => wtSeen(/tribal ogres often dislike/i, m));
            await wtDrop(ID.fingernails);

            // 4. Og -> Toban's key
            await toGround();
            await wtGo('og', 2506, 3114, 2);
            await setPfm(true);
            await wtTalk('og key', WT_N.og, [/I seek entrance to the city of ogres/i], () => q.has(ID.tobanKey));
            await setPfm(false);

            // 5. Rope on tree -> Grew's island -> Grew asks -> Jangerberries -> swing off
            await islandIn();
            await setPfm(true);
            m = wtMark();
            await wtGo('grew', 2513, 3085, 3);
            for (const ogre of (q.st()?.nearbyNpcs ?? []).filter((n: any) => n.id === WT_N.ogre && n.distance <= 6)) {
                await q.attack(ogre);
                await q.waitUntil(() => !(q.st()?.nearbyNpcs ?? []).some((n: any) => n.index === ogre.index), 45);
            }
            await wtTalk('grew 1', WT_N.grew, [/don't eat me/i], () => wtSeen(/knock one of his teeth out|does it have our tooth|wants to be eaten/i, m));
            await wtGo('jangerberries on island', 2510, 3090, 2);
            await wtPickup('pickup jangerberries', ID.jangerberries);
            await setPfm(false);
            await islandOut();
            if (prayerPts() < 35) await prayAt('ardougne monastery pre gorad', 2604, 3208);

            // 6. Toban's plateau: Toban (dragon bones -> part 3), Gorad (tooth), chest (gold), ladder down
            await wtGo('toban cave', 2499, 2990, 2);
            await wtOpLoc("toban's cave", WT_L.tobanCave, () => onPlateau(), { ticks: 30 });
            m = wtMark();
            await wtGo('toban', 2576, 3027, 3);
            await wtTalk('toban 1', WT_N.toban, [/I seek entrance to the city of ogres/i, /I could do something for you/i], () => wtSeen(/bones of an adult dragon|did you bring the dragon bone/i, m));
            await wtGive('bones on toban', ID.dragonBones, WT_N.toban, () => q.has(ID.relicPart3));
            await setPfm(true);
            {
                const attackOp = (n: any) => n.optionsWithIndex?.find((o: any) => /^attack$/i.test(o.text))?.opIndex ?? 2;
                for (let k = 0; k < 12 && !q.has(ID.ogreTooth); k++) {
                    await q.guard('gorad');
                    if (!pfmOn() && prayerPts() > 0) await setPfm(true);
                    console.log(`[GORAD] k=${k} hp=${q.hp()} pts=${prayerPts()} pfm=${pfmOn()} t=${q.T()}`);
                    if (q.inv().length >= 28) throw new Error('gorad: no free slot for the tooth');
                    let g = npcOf(WT_N.gorad);
                    if (!g) { await wtGo('gorad', 2577, 3021, 3); g = npcOf(WT_N.gorad); }
                    if (!g) { await waitTicks(q.s, 5); continue; }
                    const t0 = q.T(), m0 = wtMark();
                    await q.s.direct({ type: 'interactNpc', npcIndex: g.index, optionIndex: attackOp(g), reason: 'SDK' });
                    await q.waitUntil(() => q.has(ID.ogreTooth) || wtSeen(/already under attack/i, m0) || !npcOf(WT_N.gorad), 60);
                    if (wtSeen(/already under attack/i, m0)) {
                        const o = (q.st()?.nearbyNpcs ?? []).filter((n: any) => n.id === WT_N.ogre && n.distance <= 3).sort((a: any, b: any) => a.distance - b.distance)[0];
                        if (o) { await q.s.direct({ type: 'interactNpc', npcIndex: o.index, optionIndex: attackOp(o), reason: 'SDK' }); await q.waitUntil(() => !npcOf(WT_N.ogre) || npcOf(WT_N.ogre).index !== o.index || q.T() - t0 > 80, 80); }
                    }
                    await q.waitUntil(() => q.has(ID.ogreTooth), 4);
                }
                if (!q.has(ID.ogreTooth)) throw new Error("Gorad's tooth");
            }
            await wtGo('toban chest', 2575, 3030, 1);
            await wtOpLoc("toban's chest", WT_L.tobanChest, () => q.has(ID.stolenGold));
            await setPfm(false);
            await wtOpLoc('plateau ladder', WT_L.tobanLadder, () => !onPlateau(), { ticks: 25 });
            await eatTo(68);

            // 7. Og: gold -> part 1 (walk south then east around Gu'Tanoth south wall with PFM to bypass dual-hunter ping-pong)
            await setPfm(true);
            await q.walk('toban south exit around gutanoth', [
                { x: 2502, z: 2978, tol: 2 },
                { x: 2529, z: 2987, tol: 2 },
                { x: 2562, z: 3015, tol: 2 },
            ]);
            await setPfm(false);
            await q.walk('toban east path north', [
                { x: 2562, z: 3040, tol: 2 },
                { x: 2555, z: 3065, tol: 2 },
                { x: 2526, z: 3088, tol: 2 },
                { x: 2514, z: 3098, tol: 2 },
            ]);
            if (prayerPts() < 25) await prayAt('ardougne monastery pre og2', 2604, 3208);
            await wtGo('og 2', 2506, 3114, 2);
            await setPfm(true);
            await wtTalk('og gold', WT_N.og, [], () => q.has(ID.relicPart1));
            await setPfm(false);

            // 8. Grew: tooth -> part 2 + crystal 1
            await eatTo(68);
            await wtGo('rope tree pre grew2', 2500, 3087, 1);
            await setPfm(true);
            await islandIn();
            await wtGo('grew 2', 2513, 3085, 3);
            for (const ogre of (q.st()?.nearbyNpcs ?? []).filter((n: any) => n.id === WT_N.ogre && n.distance <= 6)) {
                await q.attack(ogre);
                await q.waitUntil(() => !(q.st()?.nearbyNpcs ?? []).some((n: any) => n.index === ogre.index), 45);
            }
            await wtTalk('grew tooth', WT_N.grew, [/I've lost the relic part/i], () => q.has(ID.relicPart2));
            if (!q.has(ID.crystal1)) await wtTalk('grew crystal', WT_N.grew, [/I've lost the crystal/i], () => q.has(ID.crystal1));
            await setPfm(false);
            await islandOut();

            // 9. Wizard: 3 parts -> ogre relic
            await toTop();
            for (const p of [ID.relicPart1, ID.relicPart2, ID.relicPart3]) if (q.has(p)) await wtGive(`part ${p}`, p, WT_N.wizard, () => !q.has(p));
            if (!(await q.waitUntil(() => q.has(ID.ogreRelic), 20))) throw new Error('ogre relic');

            // 10. Relic on NW gate guard -> inside Gu'Tanoth
            await toGround();
            await wtGo('NW gate', 2509, 3062, 2);
            await wtGive('relic on guard', ID.ogreRelic, WT_N.guard2, () => x() <= 2503 && z() < 3064);
            await wtDrop(ID.ogreRelic);

            // 11. Rock cake + battlement
            {
                const stand = { x: 2506, z: 3024 };
                await q.walk('cake counter', [{ ...stand, tol: 0 }]);
                for (let t = 0; t < 150 && !q.has(ID.rockCake); t++) {
                    await q.guard('cake');
                    if (x() !== stand.x || z() !== stand.z) { await q.dash('cake stand', stand.x, stand.z, 0, 10); continue; }
                    const tr = npcOf(WT_N.trader2);
                    if (tr && Math.max(Math.abs((tr.tileX ?? tr.x) - stand.x), Math.abs((tr.tileZ ?? tr.z) - stand.z)) <= 3) { await waitTicks(q.s, 2); continue; }
                    await q.opLoc(locOf(WT_L.counter), 1);
                    await q.waitUntil(() => q.has(ID.rockCake), 3);
                }
                if (!q.has(ID.rockCake)) throw new Error('rock cake');
            }
            await eatTo(68);
            await q.walk('battlement', [
                { x: 2506, z: 3033, tol: 1 },
                { x: 2508, z: 3034, tol: 1 },
                { x: 2510, z: 3034, tol: 1 },
                { x: 2510, z: 3044, tol: 2 },
                { x: 2510, z: 3053, tol: 1 },
                { x: 2500, z: 3053, tol: 2 },
                { x: 2499, z: 3043, tol: 2 },
                { x: 2500, z: 3037, tol: 2 },
                { x: 2500, z: 3024, tol: 1 },
                { x: 2501, z: 3017, tol: 1 },
                { x: 2502, z: 3012, tol: 1 },
                { x: 2506, z: 3011, tol: 0 },
            ]);
            await wtOpLoc('battlement', WT_L.battlement, () => jumpPocket(), { pats: [/but I am a friend to ogres/i], tries: 8 });

            // 12. Chasm jump + death rune on city guard -> map
            await wtGo('chasm', 2531, 3026, 0);
            await wtOpLoc('chasm jump', WT_L.jump1, () => ledgeBox(), { pats: [/okay, I'll pay it/i], tries: 8 });
            await wtGive('death rune on guard', ID.death, WT_N.cityGuard, () => q.has(ID.skavidMap));

            // 13. Back out of Gu'Tanoth
            const ledge = () => ledgeBox() || (sameRegion(2530, 3029) && !sameRegion(2549, 3031));
            if (ledge()) await wtOpLoc('jump back', WT_L.jump2, () => !ledge());
            if (jumpPocket()) { await wtGo('battlement east', 2508, 3011, 0); await wtOpLoc('battlement back', WT_L.battlement, () => x() <= 2506); }
            if (wCity()) {
                if (z() < 3024) {
                    await q.walk('bridge out of south city', [
                        { x: 2502, z: 3012, tol: 1 },
                        { x: 2501, z: 3017, tol: 1 },
                        { x: 2500, z: 3024, tol: 1 },
                        { x: 2500, z: 3037, tol: 2 },
                        { x: 2499, z: 3043, tol: 2 },
                        { x: 2500, z: 3053, tol: 2 },
                        { x: 2500, z: 3061, tol: 2 },
                        { x: 2503, z: 3062, tol: 1 },
                    ]);
                }
                await wtGo('gate2 inside', 2503, 3062, 0);
                await wtOpLoc('gate2 out', WT_L.gate2, () => x() >= 2504 && z() >= 3060 && z() <= 3070);
            }

            // 14. Caves 5, 4, 3, 2 (+ nightshade), 1
            const understood = (m0: number) => wtSeen(/skavid understood you/i, m0);
            await cave('cave5', WT_L.cave5, WT_L.exit5, WT_N.scared, [/okay, okay, I'm not going to hurt you/i], m0 => wtSeen(/those will gets you started/i, m0));
            await cave('cave4', WT_L.cave4, WT_L.exit4, WT_N.talker3, [/^cur\.$/i], understood);
            await cave('cave3', WT_L.cave3, WT_L.exit3, WT_N.talker2, [/^ar\.$/i], understood);
            await cave('cave2', WT_L.cave2, WT_L.exit2, WT_N.talker1, [/^ig\.$/i], understood, [ID.nightshade]);
            await cave('cave1', WT_L.cave1, WT_L.exit1, WT_N.talker4, [/^nod\.$/i], understood);

            // 15. East gate -> gold bar on guard1 (pushes out first, lets in second)
            for (let k = 0; k < 3 && !ePocket(); k++) {
                await wtGo('east gate', 2549, 3031, 3);
                const m0 = wtMark();
                await wtGive('gold to guard1', ID.goldBar, WT_N.guard1, () => ePocket() || wtSeen(/pushes you outside/i, m0), [], 3);
                if (!ePocket()) await waitTicks(q.s, 2);
            }
            if (!ePocket()) throw new Error('east gate (gold bar)');

            // 16. Cave 6 -> Mad Skavid (crystal 2) + 2nd nightshade
            await wtGo('cave6 entry', 2528, 3012, 1);
            await wtOpLoc('cave6 in', WT_L.cave6, () => inCaves(), { ticks: 25 });
            for (let k = 0; k < 8 && !q.has(ID.crystal2); k++) {
                await q.guard('mad skavid');
                const m0 = wtMark();
                const n = npcOf(WT_N.mad);
                if (!n) throw new Error('no mad skavid');
                await q.talkTo(n);
                await q.waitUntil(() => q.dialogOpen(), 25);
                for (let w = 0; w < 40 && !q.has(ID.crystal2); w++) {
                    await q.guard('mad skavid');
                    const d: any = q.s.sdk.getDialog();
                    if (!d?.isOpen) { if (w > 3) break; await waitTicks(q.s, 1); continue; }
                    if (d.isWaiting) { await waitTicks(q.s, 1); continue; }
                    const opts = (d.options ?? []).filter((o: any) => !/click here to continue/i.test(o.text));
                    if (opts.length) {
                        const want = wtSeen(/ar cur/i, m0) ? /^gor\.$/i : wtSeen(/bidith ig/i, m0) ? /^cur\.$/i : wtSeen(/cur tanath/i, m0) ? /^bidith\.$/i : /^gor\.$/i;
                        const o = opts.find((e: any) => want.test(e.text)) ?? opts[0];
                        await q.s.sdk.sendClickDialog(o.index);
                    } else await q.s.sdk.sendClickDialog(0);
                    await waitTicks(q.s, 1);
                }
                await q.converse([], () => !q.dialogOpen(), 10);
            }
            if (!q.has(ID.crystal2)) throw new Error('mad skavid crystal');
            if (q.cnt(ID.nightshade) < 2) await wtPickup('cave6 nightshade', ID.nightshade);
            await wtOpLoc('cave6 out', WT_L.exit6, () => !inCaves());

            // 17. Enclave 1st entry + exit
            await enclaveIn();
            await enclaveOut();

            // 18. Wizard -> brew potion -> enchant potion
            await toTop();
            m = wtMark();
            await wtTalk('wizard potion', WT_N.wizard, [], () => wtSeen(/brushing up herblore and magic/i, m));
            await q.step('guam vial', () => q.useOnItem(ID.guamLeaf, ID.vialWater), () => q.has(ID.guamVial), 6, 3);
            await q.step('janger vial', () => q.useOnItem(ID.jangerberries, ID.guamVial), () => q.has(ID.guamJangerVial), 6, 3);
            await q.step('ogre potion', () => q.useOnItem(ID.groundBatBones, ID.guamJangerVial), () => q.has(ID.ogrePotion), 6, 3);
            await wtGive('potion on wizard', ID.ogrePotion, WT_N.wizard, () => q.has(ID.magicOgrePotion));
            } else if (recoverWtStarted) {
                if (!q.has(ID.crystal1)) {
                    await toGround();
                    await wtGo('rope tree reclaim', 2500, 3087, 1);
                    await setPfm(true);
                    await islandIn();
                    await wtGo('grew reclaim', 2513, 3085, 3);
                    for (const ogre of (q.st()?.nearbyNpcs ?? []).filter((n: any) => n.id === WT_N.ogre && n.distance <= 6)) {
                        await q.attack(ogre);
                        await q.waitUntil(() => !(q.st()?.nearbyNpcs ?? []).some((n: any) => n.index === ogre.index), 45);
                    }
                    await wtTalk('grew reclaim crystal1', WT_N.grew, [/I've lost the crystal/i], () => q.has(ID.crystal1));
                    await setPfm(false);
                    await islandOut();
                }
                if (!q.has(ID.skavidMap)) {
                    await toGround();
                    if (!wCity()) {
                        await wtGo('gate2 outside reclaim', 2504, 3062, 0);
                        await wtOpLoc('gate2 in reclaim', WT_L.gate2, () => x() <= 2503 && z() <= 3063);
                    }
                    await setPfm(true);
                    await q.walk('battlement reclaim', [
                        { x: 2506, z: 3033, tol: 1 },
                        { x: 2508, z: 3034, tol: 1 },
                        { x: 2510, z: 3034, tol: 1 },
                        { x: 2510, z: 3044, tol: 2 },
                        { x: 2510, z: 3053, tol: 1 },
                        { x: 2500, z: 3053, tol: 2 },
                        { x: 2499, z: 3043, tol: 2 },
                        { x: 2500, z: 3037, tol: 2 },
                        { x: 2500, z: 3024, tol: 1 },
                        { x: 2501, z: 3017, tol: 1 },
                        { x: 2502, z: 3012, tol: 1 },
                        { x: 2506, z: 3011, tol: 0 },
                    ]);
                    await wtOpLoc('battlement reclaim over', WT_L.battlement, () => jumpPocket(), { tries: 8 });
                    await wtGo('chasm reclaim', 2531, 3026, 0);
                    await wtOpLoc('chasm jump reclaim', WT_L.jump1, () => ledgeBox(), { pats: [/okay, I'll pay it/i], tries: 8 });
                    await wtTalk('city guard reclaim map', WT_N.cityGuard, [/I have lost the map you gave me/i], () => q.has(ID.skavidMap));
                    const ledgeR = () => ledgeBox() || (sameRegion(2530, 3029) && !sameRegion(2549, 3031));
                    if (ledgeR()) await wtOpLoc('jump back reclaim', WT_L.jump2, () => !ledgeR());
                    if (jumpPocket()) { await wtGo('battlement east reclaim', 2508, 3011, 0); await wtOpLoc('battlement back reclaim', WT_L.battlement, () => x() <= 2506); }
                    if (wCity()) {
                        await q.walk('bridge out of south city reclaim', [
                            { x: 2502, z: 3012, tol: 1 },
                            { x: 2501, z: 3017, tol: 1 },
                            { x: 2500, z: 3024, tol: 1 },
                            { x: 2500, z: 3037, tol: 2 },
                            { x: 2499, z: 3043, tol: 2 },
                            { x: 2500, z: 3053, tol: 2 },
                            { x: 2500, z: 3061, tol: 2 },
                            { x: 2503, z: 3062, tol: 1 },
                        ]);
                        await wtOpLoc('gate2 out reclaim', WT_L.gate2, () => x() >= 2504 && z() >= 3060 && z() <= 3070);
                    }
                    await setPfm(false);
                }
                if (!q.has(ID.crystal2)) {
                    for (let k = 0; k < 3 && !ePocket(); k++) {
                        await wtGo('east gate reclaim', 2549, 3031, 3);
                        await wtOpLoc('east gate in reclaim', WT_L.gate1out, () => ePocket(), { ticks: 15 });
                    }
                    if (!ePocket()) throw new Error('east gate reclaim failed');
                    await wtGo('cave6 reclaim entry', 2528, 3012, 1);
                    await wtOpLoc('cave6 reclaim in', WT_L.cave6, () => inCaves(), { ticks: 25 });
                    await wtTalk('mad skavid reclaim crystal2', WT_N.mad, [/But I've lost it/i], () => q.has(ID.crystal2));
                    await wtOpLoc('cave6 reclaim out', WT_L.exit6, () => !inCaves());
                    if (ePocket()) {
                        await wtGo('gate1 inside post crystal2', 2549, 3027, 0);
                        await wtOpLoc('gate1 out post crystal2', WT_L.gate1out, () => z() >= 3028);
                    }
                }
            }

            // 19. Enclave: 6 shamans (crystal 3) + Rock of Dalgroth (crystal 4)
            await toGround();
            if (ePocket()) {
                await wtGo('gate1 inside pre enclave', 2549, 3027, 0);
                await wtOpLoc('gate1 out pre enclave', WT_L.gate1out, () => z() >= 3028);
            }
            await eatTo(70);
            if (prayerPts() < 40) await prayAt('ardougne monastery pre enclave', 2604, 3208);
            if (!q.has(ID.crystal3) || !q.has(ID.crystal4)) {
                await enclaveIn();
                await setPfMagic(true);
                try {
                    if (!q.has(ID.crystal3)) {
                        if (q.has(ID.magicOgrePotion)) {
                            for (let k = 0; k < 40 && !q.has(ID.crystal3); k++) {
                                await q.guard('shamans');
                                let sh = npcOf(WT_N.shaman);
                                if (!sh) { await wtGo('shamans', 2592, 9439, 4); sh = npcOf(WT_N.shaman); }
                                if (!sh) { await waitTicks(q.s, 5); continue; }
                                if (!q.has(ID.magicOgrePotion)) { if (await q.waitUntil(() => q.has(ID.crystal3), 6)) break; throw new Error('shamans: no magic ogre potion'); }
                                const m0 = wtMark();
                                if (!q.dialogOpen()) await q.useOnNpc(ID.magicOgrePotion, sh);
                                await q.waitUntil(() => wtSeen(/dissolves/i, m0) || q.has(ID.crystal3), 15);
                                await q.converse([], () => !q.dialogOpen(), 15);
                            }
                        } else {
                            for (const [wx, wz, lbl] of [
                                [2614, 9461, 'enclave ne edge'],
                                [2617, 9448, 'enclave east edge'],
                                [2617, 9437, 'shaman robe spawn crystal3'],
                            ] as Array<[number, number, string]>) {
                                await wtGo(lbl, wx, wz, 2).catch(() => q.dash(`${lbl} dash`, wx, wz, 2, 25));
                            }
                            await wtPickup('shaman robe pickup crystal3', ID.shamanRobe);
                            for (let r = 0; r < 6 && !q.has(ID.crystal3); r++) {
                                const sr = q.inv().find((i: any) => i.id === ID.shamanRobe);
                                if (sr) {
                                    await q.s.direct({ type: 'useInventoryItem', slot: sr.slot, optionIndex: 1, reason: 'SDK search shaman_robe crystal3' });
                                    await q.waitUntil(() => q.has(ID.crystal3), 5);
                                }
                            }
                        }
                        if (!q.has(ID.crystal3)) throw new Error('crystal 3 (6 shamans / shaman_robe)');
                    }
                    if (!q.has(ID.crystal4)) {
                        const rockRoute: Array<[number, number, string]> = x() > 2600
                            ? [
                                [2617, 9448, 'enclave east edge back'],
                                [2614, 9461, 'enclave ne edge back'],
                                [2598, 9461, 'enclave north corridor'],
                                [2582, 9461, 'enclave nw corridor'],
                                [2582, 9451, 'enclave west corridor'],
                                [2590, 9448, 'rock of dalgroth'],
                            ]
                            : [
                                [2582, 9461, 'enclave nw corridor'],
                                [2582, 9451, 'enclave west corridor'],
                                [2590, 9448, 'rock of dalgroth'],
                            ];
                        for (const [wx, wz, lbl] of rockRoute) {
                            await wtGo(lbl, wx, wz, 2).catch(() => q.dash(`${lbl} dash`, wx, wz, 2, 25));
                        }
                        await wtOpLoc('rock of dalgroth', WT_L.rock, () => q.has(ID.crystal4), { op: 2, ticks: 15 });
                    }
                    await enclaveOut();
                } finally {
                    await setPfMagic(false).catch(() => {});
                }
            }

            // 20. Wizard + lever -> Watch Tower complete -> clear UI -> read scroll -> ground
            await toTop();
            let m20 = wtMark();
            await wtTalk('wizard crystals', WT_N.wizard, [], () => wtSeen(/throw the lever|all the crystals|not activated/i, m20));
            await wtOpLoc('lever', WT_L.lever, () => questStateOf(q, 'Watch Tower') === 'complete' || q.has(ID.wtScroll), { ticks: 15 });
            await q.waitUntil(() => questStateOf(q, 'Watch Tower') === 'complete' && q.has(ID.wtScroll), 15);
            const hasUi = () => Boolean(q.st()?.interface?.isOpen || q.st()?.modalOpen);
            const clearUi = async () => {
                for (let i = 0; i < 4 && (q.dialogOpen() || hasUi()); i++) {
                    if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 12);
                    if (hasUi()) {
                        await q.s.direct({ type: 'closeModal', reason: 'SDK' });
                        await q.waitUntil(() => !hasUi(), 6);
                    }
                }
            };
            await clearUi();
            if (q.has(ID.wtScroll)) {
                let blockedByComplete = false;
                await q.step('read wt scroll', async () => {
                    await clearUi();
                    const s2 = q.inv().find((i: any) => i.id === ID.wtScroll);
                    if (s2) {
                        const reply: any = await q.s.direct({ type: 'useInventoryItem', slot: s2.slot, optionIndex: 1, reason: 'SDK' });
                        if (reply?.reason === 'progression_replan') { blockedByComplete = true; return; }
                    }
                    await q.converse([], () => !q.dialogOpen() && !q.has(ID.wtScroll), 15);
                }, () => blockedByComplete || !q.has(ID.wtScroll), 20, 3);
                await clearUi();
            }
            if (questStateOf(q, 'Watch Tower') !== 'complete') throw new Error('Watch Tower not complete');
            await toGround();
            wtActive = false;
        }
        }

        // Ensure post-Watchtower Rune Batch (100 Law + 100 Nature via RC-first, plus 220 Blood from Magic Guild since Blood has no Rev-289 altar)
        const s7LawNeed = Math.max(0, 100 - (availBank(ID.law) + q.cnt(ID.law)));
        const s7NatNeed = Math.max(0, 100 - (availBank(ID.nature) + q.cnt(ID.nature)));
        if (s7LawNeed > 0 || s7NatNeed > 0) {
            await runecraftRunePack(q, {
                ...(s7LawNeed > 0 ? { law: s7LawNeed } : {}),
                ...(s7NatNeed > 0 ? { nature: s7NatNeed } : {}),
            }, { reopenBank: false });
        }
        const s7LawRem = Math.max(0, 100 - (availBank(ID.law) + q.cnt(ID.law)));
        const s7NatRem = Math.max(0, 100 - (availBank(ID.nature) + q.cnt(ID.nature)));
        const s7BloodRem = Math.max(0, 220 - (availBank(ID.blood) + q.cnt(ID.blood)));
        if (s7LawRem + s7NatRem + s7BloodRem > 0) {
            if (q.cnt(ID.coins) < 12000 && availBank(ID.coins) > 0) {
                await q.walk('to yanille bank pre rune batch', [{ x: 2611, z: 3092, tol: 2 }]);
                await openBankChecked(q);
                await ctx.helpers.withdrawIds(q, [{ id: ID.coins, amount: availBank(ID.coins) }]);
                await closeBankChecked(q);
            }
            await q.walk('to magic guild door', [{ x: 2583, z: 3088, tol: 2 }]);
            await q.step('open magic guild west door in', () => {
                const d = q.findLoc(l => /door/i.test(l.name ?? '') && l.x === 2584 && (l.z === 3087 || l.z === 3088));
                return d ? q.opLoc(d, q.opIndex(d, /open/i)) : q.waitTicks(1);
            }, () => x() >= 2585, 10, 4);
            await q.walk('to magic guild stairs', [{ x: 2590, z: 3089, tol: 2 }]);
            await q.climb('magic guild up 1', () => q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => lvl() === 1);
            await q.walk('to magic store owner batch', [{ x: 2595, z: 3087, tol: 2 }]);
            await buyShopResilient(q, /^magic store owner$/i, [
                ...(s7LawRem > 0 ? [{ nameOrRe: 'Law rune', id: ID.law, wantTotal: q.cnt(ID.law) + s7LawRem, stackable: true }] : []),
                ...(s7NatRem > 0 ? [{ nameOrRe: 'Nature rune', id: ID.nature, wantTotal: q.cnt(ID.nature) + s7NatRem, stackable: true }] : []),
                ...(s7BloodRem > 0 ? [{ nameOrRe: 'Blood rune', id: ID.blood, wantTotal: q.cnt(ID.blood) + s7BloodRem, stackable: true }] : []),
            ]);
            await q.climb('magic guild down 0', () => q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))), /climb-down/i, () => lvl() === 0);
            await q.walk('to magic guild east door out', [{ x: 2596, z: 3088, tol: 1 }]);
            await q.step('open magic guild east door batch out', () => {
                const d = q.findLoc(l => /door/i.test(l.name ?? '') && l.x === 2597 && (l.z === 3087 || l.z === 3088));
                return d ? q.opLoc(d, q.opIndex(d, /open/i)) : q.waitTicks(1);
            }, () => x() >= 2597, 10, 4);
        }

        // =========================================================================
        // 5. [Biohazard Finish (+3 QP -> 84 QP, +31,250 Thieving)] — ZERO TELEPORTS!
        // =========================================================================
        if (questStateOf(q, 'Biohazard') !== 'complete') {
        if (q.has(ID.nightshade)) {
            const ns = q.inv().find((e: any) => e.id === ID.nightshade);
            if (ns) { await q.s.direct({ type: 'dropItem', slot: ns.slot, reason: 'SDK' }); await waitTicks(q.s, 1); }
        }
        await q.walk('to yanille bank pre biohazard', [{ x: 2611, z: 3092, tol: 2 }]);
        await unequipAll();
        await openBankChecked(q);
        await depositAllExcept(new Set([ID.coins]));
        await ctx.helpers.withdrawIds(q, [
            { id: ID.distillator, amount: 1 },
            { id: ID.law, amount: Math.min(4, availBank(ID.law)) },
            { id: ID.water, amount: Math.min(4, availBank(ID.water)) },
            ...(availBank(ID.priestRobe) > 0 ? [{ id: ID.priestRobe, amount: 1 }] : []),
            ...(availBank(ID.priestGown) > 0 ? [{ id: ID.priestGown, amount: 1 }] : []),
        ]);
        await withdrawFood(7);
        await closeBankChecked(q);
        await eatTo(65);

        const ELENA_DOOR = { id: 2054, x: 2592, z: 3339 };
        const bioCross = async (label: string, loc: { id: number; x: number; z: number }, op: RegExp, done: () => boolean) => {
            await q.step(label, () => {
                const l = q.locAt(loc.x, loc.z) ?? loc;
                return q.opLoc(l, q.opIndex(l, op));
            }, done, 10, 4);
        };
        const intoElena = async (label: string) => {
            await q.walk(`${label} to door`, [{ x: ELENA_DOOR.x, z: ELENA_DOOR.z, tol: 0 }]);
            await bioCross(label, ELENA_DOOR, /^open$/i, () => z() < ELENA_DOOR.z);
        };
        const outOfElena = async (label: string) => {
            await q.walk(`${label} to door`, [{ x: ELENA_DOOR.x, z: ELENA_DOOR.z - 1, tol: 0 }]);
            await bioCross(label, ELENA_DOOR, /^open$/i, () => z() >= ELENA_DOOR.z);
        };

        // Walk Yanille -> East Ardougne Elena (2592,3336) (NEVER cast any teleport while holding Plague sample!)
        await q.walk('to elena biohazard', [{ x: 2610, z: 3200, tol: 4 }, { x: ELENA_DOOR.x, z: ELENA_DOOR.z, tol: 0 }]);
        await intoElena('elena door in');
        await q.step('elena biohazard vials', () => { const e = q.npc(/^elena$/i); return e ? q.talkTo(e) : q.waitTicks(1); }, () => q.dialogOpen(), 15, 4);
        for (let i = 0; i < 80 && !(q.has(ID.plagueSample) && !q.dialogOpen()); i++) {
            await q.converse([], () => !q.dialogOpen(), 1);
            await waitTicks(q.s, 1);
        }
        if (!q.has(ID.plagueSample) || !q.has(ID.ethenea) || !q.has(ID.liquidHoney) || !q.has(ID.sulphuricBroline)) {
            throw new Error('Elena failed to hand over Plague sample and 3 vials');
        }
        await outOfElena('elena door out');

        // Take Charter Ship Ardougne Port (2679,3275) -> Brimhaven (2775,3234) -> walk East to Musa Point (2953,3148) -> Port Sarim (3032,3217) -> Rimmington Chemist (2934,3210)
        // (Ships are safe: teleport.rs2 only deletes plague_sample on spell teleports)
        await q.walk('to ardougne port', [{ x: 2679, z: 3275, tol: 3 }]);
        await charter('sail ardy to brimhaven', /^captain barnaby$/i, 2775, 3234, [/^yes please/i]);
        await q.walk('to musa point dock', [{ x: 2860, z: 3160, tol: 4 }, { x: 2953, z: 3148, tol: 3 }]);
        await charter('sail musa to port sarim', /^customs officer$/i, 3032, 3217, [/can i journey on this ship/i, /search away, i have nothing to hide/i, /^ok\.?$/i]);
        await q.walk('to chemist door', [{ x: 2932, z: 3214, tol: 1 }]);
        await q.openDoor('chemist door', 2932, 3213);

        // Chemist: MUST pick "It's ok, I'm Elena's friend." -> "I just need some touch paper for a guy called Guidor."
        await q.talk('chemist touch paper', /^chemist$/i, [/i'm elena's friend/i, /touch paper for a guy called guidor/i], () => q.has(ID.touchPaper), { x: 2934, z: 3210 }, 60);
        await closeDlg();
        if (!q.has(ID.plagueSample) || !q.has(ID.touchPaper)) throw new Error('Chemist failed or took Plague sample');

        // Hand 3 vials to Rimmington errand boys: Hops=Sulphuric broline, Chancy=Liquid honey, Da Vinci=Ethenea
        const BOYS = { x: 2933, z: 3218 };
        await q.talk('hops broline', /^hops$/i, [/vial of sulphuric broline/i], () => !q.has(ID.sulphuricBroline), BOYS, 40);
        await closeDlg();
        await q.talk('chancy honey', /^chancy$/i, [/vial of liquid honey/i], () => !q.has(ID.liquidHoney), BOYS, 40);
        await closeDlg();
        await q.talk('devinci ethenea', /^devinci$/i, [/vial of ethenea/i], () => !q.has(ID.ethenea), BOYS, 40);
        await closeDlg();

        // Walk Rimmington -> Varrock East Gate (3264,3405) -> SE Varrock Fancy Dress Shop (3281,3398) to buy Priest gown (426)
        const VGATE = { id: 2050, x: 3264, z: 3405 };
        await q.walk('to varrock east gate', [{ x: 3000, z: 3280, tol: 4 }, { x: 3110, z: 3350, tol: 4 }, { x: 3210, z: 3420, tol: 4 }, { x: VGATE.x - 1, z: VGATE.z, tol: 0 }]);
        for (let i = 0; i < 3 && x() < VGATE.x; i++) {
            await q.guard('varrock east gate');
            if (!q.dialogOpen()) { const g = q.locAt(VGATE.x, VGATE.z) ?? VGATE; await q.opLoc(g, q.opIndex(g, /^open$/i)); }
            for (let k = 0; k < 30 && x() < VGATE.x; k++) { await q.converse([], () => !q.dialogOpen(), 1); await waitTicks(q.s, 1); }
        }
        if (x() < VGATE.x) throw new Error('varrock east gate failed');
        await closeDlg();
        if (!q.has(ID.priestGown) || !q.has(ID.priestRobe)) {
            await buyAcrossShopsFallback(
                q,
                [
                    {
                        npc: /fancy dress shop owner|asyff/i,
                        walkTo: () => q.walk('to varrock asyff', [{ x: 3278, z: 3397, tol: 1 }, { x: 3281, z: 3398, tol: 2 }]),
                    },
                    {
                        npc: /^thessalia$/i,
                        walkTo: () => q.walk('to varrock thessalia', [{ x: 3206, z: 3417, tol: 2 }]),
                    },
                ],
                [
                    ...(!q.has(ID.priestGown) ? [{ id: ID.priestGown, wantTotal: 1, stackable: false }] : []),
                    ...(!q.has(ID.priestRobe) ? [{ id: ID.priestRobe, wantTotal: 1, stackable: false }] : []),
                ],
            );
            if (!q.has(ID.priestGown) || !q.has(ID.priestRobe)) {
                throw new Error(`Missing priest outfit after shop: 426=${q.cnt(ID.priestGown)} 428=${q.cnt(ID.priestRobe)}`);
            }
            recordDiscrepancy(
                SWEEP,
                'SE Varrock Fancy Dress NPC & Priest Gown Naming in Rev-289',
                'Guide / Biohazard calls SE Varrock tailor Asyff (3281,3398) selling Priest gown (426) + Priest robe (428)',
                'Rev-289 NPC is "Fancy dress shop owner" (fancyclothesstore) and BOTH 428 (stock10) and 426 (stock11) are named "Priest gown" — buy by exact item ID 426/428',
                'detail',
                q.T(),
            );
        }

        // Dancing Donkey Inn (3271,3390): reclaim 3 vials from Hops, Chancy, DeVinci
        const INN = { x: 3271, z: 3390 };
        await q.dash('to dancing donkey inn', INN.x, INN.z, 3, 30);
        await q.talk('hops varrock', /^hops$/i, [], () => q.has(ID.sulphuricBroline), INN, 40);
        await closeDlg();
        await q.talk('chancy varrock', /^chancy$/i, [], () => q.has(ID.liquidHoney), INN, 40);
        await closeDlg();
        await q.talk('devinci varrock', /^devinci$/i, [], () => q.has(ID.ethenea), INN, 40);
        await closeDlg();

        // Equip Priest gown (426) + Priest robe (428) -> enter Guidor's bedroom (3282,3382 -> 3285,3381) -> talk to Guidor
        await wear(ID.priestGown);
        await wear(ID.priestRobe);
        const GUIDOR_DOOR = { id: 2032, x: 3282, z: 3382 };
        await q.walk('to guidor door', [{ x: GUIDOR_DOOR.x, z: GUIDOR_DOOR.z, tol: 0 }]);
        await bioCross('guidor door', GUIDOR_DOOR, /^open$/i, () => x() > GUIDOR_DOOR.x);
        await q.talk('talk guidor', /^guidor$/i, [/assistance in stopping a plague/i, /sent by your old pupil elena/i, /that's why elena wanted you/i], () => !q.has(ID.plagueSample), { x: 3285, z: 3381 }, 60);
        await closeDlg();

        // Now Plague sample is consumed -> safe to teleport to Ardougne -> Elena -> King Lathas (Castle L1)!
        await safeTeleWithStaff(q, 'ardougne tele bio', 'magic:ardougne_teleport', 2661, 3305);
        await intoElena('elena door in 2');
        await q.talk('elena bio report', /^elena$/i, [], () => !q.dialogOpen(), { x: 2592, z: 3336 }, 40);
        await outOfElena('elena door out 2');
        const CASTLE_STAIRS = { id: 1722, x: 2571, z: 3295 };
        await q.walk('to ardy castle stairs', [{ x: CASTLE_STAIRS.x + 1, z: CASTLE_STAIRS.z, tol: 1 }]);
        await q.climb('ardy castle stairs up', () => q.locAt(CASTLE_STAIRS.x, CASTLE_STAIRS.z) ?? CASTLE_STAIRS, /climb-up|^climb$|walk-up/i, () => lvl() === 1);
        await q.walk('to lathas door', [{ x: 2574, z: 3293, tol: 0 }]);
        await q.openDoor('lathas door', 2575, 3293);
        await q.talk('lathas bio finish', /^king lathas$/i, [/^i don't understand/i], () => questStateOf(q, 'Biohazard') === 'complete', { x: 2578, z: 3293 }, 60);
        await closeDlg();
        await q.s.direct({ type: 'closeModal', reason: 'SDK' }).catch(() => {});
        if (questStateOf(q, 'Biohazard') !== 'complete') throw new Error('Biohazard not complete');
        await q.walk('to lathas door out', [{ x: 2576, z: 3293, tol: 0 }]);
        await q.openDoor('lathas door out', 2575, 3293);
        await q.climb('ardy castle stairs down', () => q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))), /climb-down/i, () => lvl() === 0);
        }

        // =========================================================================
        // 6. [Brimhaven Agility Arena (6 tickets -> 2x Toadflax) + Barcrawl #8 + Tribal Totem (+1 QP -> 85 QP)]
        // =========================================================================
        await q.walk('to ardy south bank s7', [{ x: 2653, z: 3284, tol: 2 }]);
        await unequipAll();
        await openBankChecked(q);
        await depositAllExcept(new Set([ID.coins]));
        await ctx.helpers.withdrawIds(q, [
            { id: ID.barcrawlCard, amount: 1 },
            { id: ID.law, amount: Math.min(5, availBank(ID.law)) },
            { id: ID.air, amount: Math.min(10, availBank(ID.air)) },
            { id: ID.water, amount: Math.min(5, availBank(ID.water)) },
        ]);
        await withdrawFood(10);
        await closeBankChecked(q);
        await eatTo(65);

        // Charter Ardougne Port (2683,3275) -> Brimhaven (2772,3234)
        await q.walk('to ardy port brim', [{ x: 2683, z: 3275, tol: 2 }]);
        await charter('sail to brimhaven', /^captain barnaby$/i, 2772, 3234, [/^yes please/i]);

        // Brimhaven Agility Arena: earn 6 Agility arena tickets (2996) -> trade Pirate Jackie for 2x Toadflax (2998)
        await q.walk('to agility arena entrance', [{ x: 2807, z: 3190, tol: 2 }]);
        const arenaPaid = () => (((q.s.client as any)?.varServ?.[BRIMHAVEN_ARENA.varpId] ?? 0) & BRIMHAVEN_ARENA.paidBitMask) !== 0;
        if (!arenaPaid()) {
            await q.talk('pay capn izzy', /^cap'n izzy/i, [/use the agility arena/i, /here's 200 coins/i], () => arenaPaid(), { x: 2807, z: 3190 }, 50);
            await closeDlg();
        }
        const cAny = q.s.client as any;
        const origActivate = cAny.activate;
        recordDiscrepancy(
            SWEEP,
            'LiteClient Drops HINT_ARROW Packets',
            'workers/agility/runner.ts:878 reads client.hintTileX/hintTileZ for Brimhaven pillars',
            'LiteClient (incoming.ts:560) drops ServerProt.HINT_ARROW (115) in default case; hook client.activate locally in sweep7.ts during Brimhaven Arena to decode hintTileX/Z',
            'bug',
            q.T(),
        );
        cAny.activate = function (this: any) {
            if (this.ptype0 === 115 && this.psize === 6) {
                const d: Uint8Array | undefined = this.conn?.in?.data;
                if (d) {
                    const ht = d[0] & 0xff;
                    if (ht >= 2 && ht <= 6) {
                        this.hintType = 2;
                        this.hintTileX = ((d[1] & 0xff) << 8) | (d[2] & 0xff);
                        this.hintTileZ = ((d[3] & 0xff) << 8) | (d[4] & 0xff);
                    } else if (ht === 255) {
                        this.hintType = 0;
                    }
                }
            }
            return origActivate.call(this);
        };
        try {
            await q.step('climb down arena', () => q.opLoc(q.findLoc(l => l.id === 3617) ?? { id: 3617, x: 2809, z: 3194 }, 1), () => z() >= 9000, 10, 4);

            const xs = BRIMHAVEN_ARENA.platformX;
            const zs = BRIMHAVEN_ARENA.platformZ;
            const toGrid = (wx = x(), wz = z()) => {
                let gx = 0, gz = 0;
                for (let i = 1; i < 5; i++) {
                    if (Math.abs(wx - xs[i]!) < Math.abs(wx - xs[gx]!)) gx = i;
                    if (Math.abs(wz - zs[i]!) < Math.abs(wz - zs[gz]!)) gz = i;
                }
                return { gx, gz, cx: xs[gx]!, cz: zs[gz]! };
            };
            type EdgeKind = 'obs' | 'plain' | 'trap';
            const edgeKey = (ax: number, az: number, bx: number, bz: number) =>
                ax < bx || (ax === bx && az < bz) ? `${ax},${az}-${bx},${bz}` : `${bx},${bz}-${ax},${az}`;
            const PLAIN_EDGES = new Set(['0,3-0,4', '2,0-2,1', '2,3-3,3']);
            const TRAP_EDGES = new Set([
                '0,2-0,3', '1,0-1,1', '3,2-4,2', // spikes (3582)
                '1,3-1,4', '3,1-4,1', '3,3-4,3', // pressure pads (3585)
                '1,1-2,1', '1,3-2,3', '2,2-2,3', // sawblades (3580)
                '1,2-2,2', '2,1-3,1', '3,2-3,3', // poison darts (3581)
            ]);
            const BLOCKED_EDGES = new Set(['0,2-1,2', '4,3-4,4']); // 3566 [aploc1] ropeswings over pit (sdk reachable=false)
            const getEdgeKind = (ax: number, az: number, bx: number, bz: number): EdgeKind => {
                const k = edgeKey(ax, az, bx, bz);
                if (PLAIN_EDGES.has(k)) return 'plain';
                if (TRAP_EDGES.has(k)) return 'trap';
                return 'obs';
            };
            const bfsNextPlatform = (sx: number, sz: number, tx: number, tz: number, avoidEdge?: string): { nx: number; nz: number } | undefined => {
                if (sx === tx && sz === tz) return undefined;
                const prev = new Map<string, string>();
                const seen = new Set<string>([`${sx},${sz}`]);
                const queue: Array<[number, number]> = [[sx, sz]];
                const dirs: Array<[number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1]];
                while (queue.length > 0) {
                    const [cx, cz] = queue.shift()!;
                    if (cx === tx && cz === tz) break;
                    // Prefer edges not equal to avoidEdge; still traverse avoidEdge if forced
                    const nbrs = dirs
                        .map(([dx, dz]) => [cx + dx, cz + dz] as [number, number])
                        .filter(([nx, nz]) => nx >= 0 && nx <= 4 && nz >= 0 && nz <= 4 && !BLOCKED_EDGES.has(edgeKey(cx, cz, nx, nz)))
                        .sort(([ax, az], [bx, bz]) => {
                            const aPen = avoidEdge === edgeKey(cx, cz, ax, az) ? 1 : 0;
                            const bPen = avoidEdge === edgeKey(cx, cz, bx, bz) ? 1 : 0;
                            return aPen - bPen;
                        });
                    for (const [nx, nz] of nbrs) {
                        const nk = `${nx},${nz}`;
                        if (seen.has(nk)) continue;
                        if (avoidEdge === edgeKey(cx, cz, nx, nz) && nbrs.some(([ox, oz]) => !seen.has(`${ox},${oz}`) && edgeKey(cx, cz, ox, oz) !== avoidEdge)) {
                            continue;
                        }
                        seen.add(nk);
                        prev.set(nk, `${cx},${cz}`);
                        queue.push([nx, nz]);
                    }
                }
                const targetKey = `${tx},${tz}`;
                if (!prev.has(targetKey)) return undefined;
                let cur = targetKey;
                while (prev.get(cur) !== `${sx},${sz}`) {
                    cur = prev.get(cur)!;
                }
                const [nx, nz] = cur.split(',').map(Number);
                return { nx: nx!, nz: nz! };
            };
            const allObsIds = new Set(BRIMHAVEN_ARENA.obstacleIds);
            const plankIds = new Set([3570, 3571, 3572]);
            const brokenPlanks = new Set<string>();
            const agilLv = skillLvl(q, 'Agility');
            let lastObsKey = '';
            let lastObsId = 0;
            let avoidEdgeKey = '';
            let taggedHint = '';
            const pitOutIfNeeded = async () => {
                if (lvl() < 3 && z() >= 9000) {
                    if (lastObsKey && plankIds.has(lastObsId)) brokenPlanks.add(lastObsKey);
                    const ropes = (q.st()?.nearbyLocs ?? [])
                        .filter((l: any) => l.id === BRIMHAVEN_ARENA.climbRopeId && l.reachable !== false)
                        .sort((a: any, b: any) => a.distance - b.distance);
                    const out = ropes[0] ?? q.findLoc(l => l.id === BRIMHAVEN_ARENA.climbRopeId);
                    if (out) {
                        await q.opLoc(out, 1);
                        await q.waitUntil(() => lvl() === 3, 12);
                    } else {
                        await waitTicks(q.s, 2);
                    }
                    return true;
                }
                return false;
            };
            const stepTowardPlatform = async (targetWx: number, targetWz: number) => {
                const { gx, gz, cx, cz } = toGrid();
                const tg = toGrid(targetWx, targetWz);
                const next = bfsNextPlatform(gx, gz, tg.gx, tg.gz, avoidEdgeKey);
                if (!next) {
                    avoidEdgeKey = '';
                    await waitTicks(q.s, 2);
                    return;
                }
                const { nx, nz } = next;
                const ncx = xs[nx]!, ncz = zs[nz]!;
                const dx = nx - gx, dz = nz - gz;
                const kind = getEdgeKind(gx, gz, nx, nz);
                const curEdge = edgeKey(gx, gz, nx, nz);

                if (kind === 'plain') {
                    await q.s.direct({ type: 'walkTo', x: ncx, z: ncz, running: true, reason: 'SDK' });
                    await q.waitUntil(() => (toGrid().gx === nx && toGrid().gz === nz && Math.abs(x() - ncx) <= 2 && Math.abs(z() - ncz) <= 2) || lvl() < 3, 14);
                    avoidEdgeKey = '';
                    return;
                }

                if (kind === 'trap') {
                    const trapX = cx + dx * 5;
                    const trapZ = cz + dz * 5;
                    await q.s.direct({ type: 'walkTo', x: trapX, z: trapZ, running: true, reason: 'SDK' });
                    const crossed = await q.waitUntil(() => ((x() - cx) * dx >= 6) || ((z() - cz) * dz >= 6) || lvl() < 3, 16);
                    if (crossed && lvl() === 3) {
                        await q.s.direct({ type: 'walkTo', x: ncx, z: ncz, running: true, reason: 'SDK' });
                        await q.waitUntil(() => (Math.abs(x() - ncx) <= 2 && Math.abs(z() - ncz) <= 2) || lvl() < 3, 8);
                        avoidEdgeKey = '';
                    } else if (lvl() === 3) {
                        avoidEdgeKey = curEdge;
                    }
                    return;
                }

                // Interactive obstacle in corridor between (cx,cz) and (ncx,ncz)
                const allNear = q.st()?.nearbyLocs ?? [];
                const minX = Math.min(cx, ncx), maxX = Math.max(cx, ncx);
                const minZ = Math.min(cz, ncz), maxZ = Math.max(cz, ncz);
                const brokenZ = new Set(
                    allNear
                        .filter((l: any) => l.id === 3576 && l.x > minX && l.x < maxX && Math.abs(l.z - cz) <= 3)
                        .map((l: any) => l.z),
                );
                const obsCands = allNear
                    .filter((l: any) => allObsIds.has(l.id)
                        && l.reachable !== false
                        && agilLv >= (BRIMHAVEN_ARENA.obstacleMinLevel.get(l.id) ?? 1)
                        && !brokenPlanks.has(`${l.id}:${l.x},${l.z}`)
                        && !(plankIds.has(l.id) && brokenZ.has(l.z))
                        && (dx !== 0
                            ? l.x > minX && l.x < maxX && Math.abs(l.z - cz) <= 3
                            : l.z > minZ && l.z < maxZ && Math.abs(l.x - cx) <= 3))
                    .sort((a: any, b: any) => (Math.abs(a.x - cx) + Math.abs(a.z - cz)) - (Math.abs(b.x - cx) + Math.abs(b.z - cz)));

                const obs = obsCands[0];
                if (!obs) {
                    // Walk closer to center if out of range / blocked view, otherwise avoid edge briefly
                    await q.s.direct({ type: 'walkTo', x: cx, z: cz, running: true, reason: 'SDK' });
                    await waitTicks(q.s, 3);
                    avoidEdgeKey = curEdge;
                    return;
                }
                const okKey = `${obs.id}:${obs.x},${obs.z}`;
                lastObsKey = okKey;
                lastObsId = obs.id;
                const res: any = await q.opLoc(obs, 1);
                if (res && res.success === false) {
                    avoidEdgeKey = curEdge;
                    return;
                }
                await q.waitUntil(() => (toGrid().gx === nx && toGrid().gz === nz && Math.abs(x() - ncx) <= 3 && Math.abs(z() - ncz) <= 3) || lvl() < 3, 24);
                if (lvl() === 3 && toGrid().gx === gx && toGrid().gz === gz) {
                    avoidEdgeKey = curEdge;
                } else {
                    avoidEdgeKey = '';
                }
            };
            const tagRe = /more than one pillar|received an Agility Arena Ticket|only get one ticket at a time/i;
            for (let t = 0; t < 1200 && q.cnt(ID.ticket) < 6; t++) {
                await q.guard('brimhaven agility arena');
                if (q.dialogOpen()) await closeDlg();
                if (await pitOutIfNeeded()) continue;
                const hx: number | undefined = cAny?.hintType === 2 && Number.isInteger(cAny?.hintTileX) ? cAny.hintTileX : undefined;
                const hz: number | undefined = cAny?.hintType === 2 && Number.isInteger(cAny?.hintTileZ) ? cAny.hintTileZ : undefined;
                const curHint = hx !== undefined && hz !== undefined ? `${hx},${hz}` : '';
                if (curHint && curHint !== taggedHint) {
                    const tg = toGrid(hx!, hz!);
                    const curG = toGrid();
                    if (curG.gx === tg.gx && curG.gz === tg.gz) {
                        const pillar = q.findLoc(l => BRIMHAVEN_ARENA.pillarLocIds.includes(l.id) && Math.abs(l.x - hx!) <= 1 && Math.abs(l.z - hz!) <= 1);
                        if (pillar && pillar.reachable !== false) {
                            const beforeTix = q.cnt(ID.ticket);
                            const beforeTags = q.msgCount(tagRe);
                            await q.opLoc(pillar, 1);
                            await q.waitUntil(() => q.cnt(ID.ticket) > beforeTix || q.msgCount(tagRe) > beforeTags || q.dialogOpen() || cAny?.hintTileX !== hx || cAny?.hintTileZ !== hz, 12);
                            if (q.dialogOpen()) await closeDlg();
                            if (q.cnt(ID.ticket) > beforeTix || q.msgCount(tagRe) > beforeTags) {
                                taggedHint = curHint;
                                console.log(`[BRIMHAVEN] tagged=${curHint} tickets=${q.cnt(ID.ticket)} t=${q.T()}`);
                            }
                            continue;
                        }
                        await q.s.direct({ type: 'walkTo', x: tg.cx, z: tg.cz, running: true, reason: 'SDK' });
                        await waitTicks(q.s, 3);
                        continue;
                    }
                    await stepTowardPlatform(hx!, hz!);
                } else {
                    const cleanable = q.inv().filter((i: any) => i.id === ID.unidGuam || i.id === ID.unidHarralander || i.id === ID.unidRanarr).slice(0, 5);
                    if (cleanable.length > 0) {
                        await batchProcess5PerTick(q, cleanable, (it: any) =>
                            q.s.direct({ type: 'useInventoryItem', slot: it.slot, optionIndex: 1, reason: 'SDK 5/t arena weave' }));
                    } else if (q.has(ID.knife)) {
                        const anyLogs = q.inv().find((i: any) => /logs/i.test(i.name ?? ''));
                        if (anyLogs) {
                            await q.useOnItem(ID.knife, anyLogs.id);
                        }
                        await waitTicks(q.s, 1);
                    } else {
                        await waitTicks(q.s, 2);
                    }
                }
            }
            if (q.cnt(ID.ticket) < 6) throw new Error(`Only earned ${q.cnt(ID.ticket)}/6 Agility Arena tickets`);

            for (let t = 0; t < 160 && z() >= 4000; t++) {
                await q.guard('exit brimhaven arena');
                if (q.dialogOpen()) await closeDlg();
                if (await pitOutIfNeeded()) continue;
                const curG = toGrid();
                if (curG.gx === 4 && curG.gz === 4) {
                    const up = q.findLoc(l => l.id === BRIMHAVEN_ARENA.ladderUp.id);
                    if (up && up.reachable !== false) {
                        await q.opLoc(up, 1);
                        await q.waitUntil(() => z() < 4000, 10);
                        continue;
                    }
                    await q.s.direct({ type: 'walkTo', x: 2805, z: 9590, running: true, reason: 'SDK' });
                    await waitTicks(q.s, 3);
                    continue;
                }
                await stepTowardPlatform(BRIMHAVEN_ARENA.ladderUp.x, BRIMHAVEN_ARENA.ladderUp.z);
            }
            if (z() >= 4000) throw new Error('Failed to climb out of Brimhaven Agility Arena');
        } finally {
            cAny.activate = origActivate;
        }

        // Trade Pirate Jackie the Fruit -> 2x Toadflax (com_89 = 3 tickets each = 6 tickets)
        await q.walk('to pirate jackie', [{ x: 2811, z: 3192, tol: 2 }]);
        await q.step('buy 2x toadflax', async () => {
            const pj = q.npc(/jackie/i);
            if (!pj) return q.waitTicks(1);
            await q.s.bot.interactNpc(pj, q.opIndex(pj, /trade/i));
            await q.waitUntil(() => !!q.st()?.interface?.isOpen, 8);
            const comp = componentId('agilityarena_trade:com_89');
            for (let k = 0; k < 2 && q.cnt(ID.toadflax) < 2; k++) {
                await q.s.direct({ type: 'clickComponent', componentId: comp, reason: 'SDK' });
                await waitTicks(q.s, 2);
            }
            await q.s.direct({ type: 'closeModal', reason: 'SDK' }).catch(() => {});
        }, () => q.cnt(ID.toadflax) >= 2, 20, 3);
        if (q.cnt(ID.toadflax) < 2) throw new Error(`Only got ${q.cnt(ID.toadflax)}/2 Toadflax`);

        // Barcrawl #8: Dead Man's Chest (2797,3155, 15 gp)
        await q.walk('to dead mans chest bc8', [{ x: 2797, z: 3155, tol: 2 }]);
        await stampBarcrawl('barcrawl dead mans', /^bartender$/i, 2797, 3155);

        // Buy up to 5x Swordfish/Lobster at Brimhaven Food Shop (Alfonse the Waiter 2792,3187)
        await q.walk('to brimhaven restaurant', [{ x: 2792, z: 3187, tol: 2 }]);
        await buyShopResilient(q, /alfonse|waiter|shop/i, [
            { nameOrRe: 'Swordfish', id: ID.swordfish, wantTotal: q.cnt(ID.swordfish) + 2, stackable: false },
            { nameOrRe: 'Lobster', id: ID.lobster, wantTotal: q.cnt(ID.lobster) + 3, stackable: false },
        ]);
        recordDiscrepancy(
            SWEEP,
            'Brimhaven Fish Restaurant Swordfish Stock Limit',
            'Guide L296 lists 5x Swordfish at Sweep 7 exit',
            'Brimhaven [fishrestaurant] (Alfonse the Waiter) only stocks 2x Swordfish (2900t restock); supplemented with 3x Lobster',
            'detail',
            q.T(),
        );

        // Start Tribal Totem at Kangai Mau (2791,3182) while already in Brimhaven to avoid 2 extra ship crossings
        if (questStateOf(q, 'Tribal Totem') === 'not started') {
            await q.walk('to kangai mau start', [{ x: 2791, z: 3182, tol: 2 }]);
            await q.talk('kangai start s7', /^kangai mau$/i, [/in search of adventure/i, /ok, i will get it back/i], () => questStateOf(q, 'Tribal Totem') === 'started', { x: 2791, z: 3182 }, 60);
            await closeDlg();
        }

        // Tribal Totem (+1 QP -> 85 QP, +44,375 Thieving): Ardougne Tele (fallback charter) -> bank (<= 26 slots) -> finish Totem!
        const ardyTeleOrCharter = async (tag: string) => {
            const canArdyTele = skillLvl(q, 'Magic') >= 51
                && q.cnt(ID.law) >= 2
                && (q.cnt(ID.water) >= 2 || worn(ID.staffWater) || q.has(ID.staffWater));
            if (canArdyTele) {
                const ok = await safeTeleWithStaff(q, `ardy tele ${tag}`, 'magic:ardougne_teleport', 2661, 3301, {
                    walkFallback: false,
                    required: false,
                }).catch(() => false);
                if (ok || q.near(2661, 3301, 45)) return;
            }
            await q.walk(`to brimhaven dock ${tag}`, [{ x: 2772, z: 3234, tol: 3 }]);
            await charter(`sail brimhaven to ardy ${tag}`, /^customs officer$/i, 2683, 3275, [/can i journey on this ship/i, /search away, i have nothing to hide/i, /^ok\.?$/i]);
        };
        await ardyTeleOrCharter('pre totem');
        await q.walk('to ardy bank pre totem', [{ x: 2653, z: 3284, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExcept(new Set([ID.coins, ID.barcrawlCard, ID.law, ID.water]));
        await closeBankChecked(q);

        await completeTotem(q);
        if (questStateOf(q, 'Tribal Totem') !== 'complete') {
            throw new Error(`Tribal Totem not complete: ${questStateOf(q, 'Tribal Totem')}`);
        }

        // Final Sweep 7 Checkpoint Bank Deposit & Verification (completeTotem ends at Kangai Mau in Brimhaven)
        if (x() > 2740 && z() < 3260) {
            await ardyTeleOrCharter('final s7');
        }
        await q.walk('to ardy bank final s7', [{ x: 2653, z: 3284, tol: 2 }]);
        await unequipAll();
        await openBankChecked(q);
        await depositAllExcept(new Set([ID.coins]));
        await closeBankChecked(q);

        const completedS7 = [
            'Observatory Quest',
            'Big Chompy Bird Hunting',
            'Watch Tower',
            'Biohazard',
            'Tribal Totem',
        ].filter(name => questStateOf(q, name) === 'complete');
        if (completedS7.length !== 5) {
            throw new Error(`Missing Sweep 7 completions (${completedS7.length}/5): ${completedS7.join(', ')}`);
        }

        const totalInvBank = (id: number) => q.cnt(id) + availBank(id);
        logCheckpoint(q, SWEEP, tracker, {
            expectedQp: 85,
            expectedCompleted: [
                "Cook's Assistant", 'Sheep Shearer', 'The Restless Ghost',
                'Rune Mysteries Quest', 'Romeo & Juliet', 'Shield of Arrav', 'Ernest the Chicken',
                "Witch's Potion", "Doric's Quest", 'Druidic Ritual', 'Imp Catcher',
                'Hazeel Cult', 'Clock Tower', "Monk's Friend", 'Sheep Herder',
                'Plague City', 'Waterfall Quest', 'Fight Arena', 'Tree Gnome Village',
                'Demon Slayer', "Gertrude's Cat", "Pirate's Treasure", 'Goblin Diplomacy',
                "Black Knight's Fortress", "The Knight's Sword", 'Vampire Slayer',
                'Prince Ali Rescue', 'The Tourist Trap',
                "Witch's House", 'Elemental Workshop', 'Murder Mystery', 'Sea Slug Quest',
                'Fishing Contest', 'Dwarf Cannon', 'The Grand Tree',
                'Observatory Quest', 'Big Chompy Bird Hunting', 'Watch Tower', 'Biohazard', 'Tribal Totem',
            ],
            expectedStarted: ['Lost City', 'Priest in Peril', 'Temple of Ikov'],
            expectedMinLevels: {
                Attack: 99, Smithing: 90, Strength: 83, Agility: 82, Magic: 79, Fishing: 78,
                Crafting: 76, Hitpoints: 72, Thieving: 68, Mining: 65,
                Woodcutting: 56, Cooking: 54, Prayer: 47, Firemaking: 31, Ranged: 30,
                Herblore: 28, Fletching: 15,
            },
        });
        await q.end(true, `Sweep 7 complete ticks=${q.T()} antipoison1=${totalInvBank(ID.antipoison1)} harralander=${totalInvBank(ID.harralander)} ranarr=${totalInvBank(ID.ranarrWeed)} toadflax=${totalInvBank(ID.toadflax)} law=${totalInvBank(ID.law)} nature=${totalInvBank(ID.nature)} blood=${totalInvBank(ID.blood)} batBones=${totalInvBank(ID.batBones)} dustyKey=${totalInvBank(ID.dustyKey)}`);
    } catch (e) {
        recordDiscrepancy(SWEEP, 'Sweep 7 Execution Error', 'Clean completion', String(e), 'bug', q.T());
        await safeEscapeCombat(q.s).catch(() => {});
        await q.fail(String(e));
    }
}

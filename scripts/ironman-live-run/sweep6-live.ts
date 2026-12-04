// Strict Ironman live run, quest sweep 6 (stage module for run-module.ts): its receipt passes at 73 quest points or
// more (stage-receipt.ts).

import { waitTicks } from '../../packages/core/src/ticks';
import { runQuestBall } from '../../scripts/generated/quest-ball';
import { runSeaSlugQuest } from '../../scripts/generated/quest-seaslug';
import { runQuestGrandTree } from '../../scripts/generated/quest-grandtree';
import { returnFishingContestTrophy } from '../../scripts/quest-walk';
import type { RunnerContext } from '../ironman-live-test/runner';
import {
    bestOwnedPickaxeId,
    buyShopResilient,
    combatCastOrMelee,
    createOwnKillLootGuard,
    fastKillAndLoot,
    fastMineRock,
    fastThieveKnight,
    hasAnyOwnedPickaxe,
    pickupSafeGroundItem,
    rechargePrayerOptimal,
    runecraftRunePack,
    safeTeleWithStaff,
    type FixedGroundSpawn,
} from './live-safety';

const SWEEP = 6;

export async function run(ctx: RunnerContext): Promise<void> {
    const {
        attachTracker,
        buyChecked,
        closeBankChecked,
        itemId,
        logCheckpoint,
        openBankChecked,
        questStateOf,
        recordDiscrepancy,
        skillLvl,
        withdrawIds,
    } = ctx.helpers;

    const ID = {
        coins: itemId('coins'),
        gamesNecklace: 3853,
        ringDueling: 2552,
        goldRing: itemId('gold_ring'),
        amuletAccuracy: 1478,
        gnomeAmulet: 589,
        silverlight: 2402,
        staffAir: itemId('staff_of_air'),
        staffWater: itemId('staff_of_water'),
        staffFire: itemId('staff_of_fire'),
        shortbow: itemId('shortbow'),
        bronzeArrow: itemId('bronze_arrow'),
        steelAxe: itemId('steel_axe'),
        bronzeAxe: itemId('bronze_axe'),
        bronzePick: itemId('bronze_pickaxe'),
        hammer: itemId('hammer'),
        knife: itemId('knife'),
        tinderbox: itemId('tinderbox'),
        spade: itemId('spade'),
        needle: itemId('needle'),
        thread: itemId('thread'),
        leather: itemId('leather'),
        coal: itemId('coal'),
        bucket: itemId('bucket_empty'),
        bucketSand: itemId('bucket_sand'),
        seaweed: itemId('seaweed'),
        sodaAsh: itemId('soda_ash'),
        moltenGlass: itemId('molten_glass'),
        unlitCandle: itemId('unlit_candle'),
        leatherGloves: itemId('leather_gloves'),
        cheese: itemId('cheese'),
        garlic: itemId('garlic'),
        fishingRod: itemId('fishing_rod'),
        fishingBait: itemId('fishing_bait'),
        potFlour: itemId('pot_flour'),
        swampPaste: itemId('swamppaste'),
        rope: itemId('rope'),
        barcrawlCard: 455,
        cannonNotes: 3,
        ammoMould: 4,
        wolfBones: itemId('wolf_bones'),
        logs: 1511,
        oakLogs: 1521,
        priestTop: 426,
        priestRobe: 428,
        // Grand Tree batch buys + Toad's legs
        chocDust: itemId('chocolate_dust'),
        equaLeaves: itemId('equa_leaves'),
        onion: itemId('onion'),
        tomato: itemId('tomato'),
        potato: itemId('potato'),
        cabbage: itemId('cabbage'),
        pineapple: itemId('pineapple'),
        vodka: itemId('vodka'),
        blurberrySpecial: itemId('premade_blurberry_special'),
        swampToad: 2150,
        toadsLegs: itemId('toads_legs'),
        // Runes
        air: itemId('airrune'),
        water: itemId('waterrune'),
        earth: itemId('earthrune'),
        fire: itemId('firerune'),
        chaos: itemId('chaosrune'),
        death: itemId('deathrune'),
        law: itemId('lawrune'),
        nature: itemId('naturerune'),
        // Food
        bread: itemId('bread'),
        cake: 1891,
        cake23: 1893,
        cakeSlice: 1895,
        chocSlice: 1901,
        chocCake: 1897,
        stew: 2003,
        shrimp: 315,
        banana: 1963,
        // Elemental Workshop
        ewBook: 2886,
        ewKey: 2887,
        ewBowl: 2888,
        ewLava: 2889,
        ewShield: 2890,
        ewOre: 2892,
        ewBar: 2893,
        // Murder Mystery
        mmPot: 1931,
        mmPaper: 1811,
        mmDagger: 1813,
        mmDaggerDust: 1814,
        mmPrint1: 1822,
        mmPrintOk: 1815,
        // Fishing Contest
        fcPass: 27,
        fcTrophy: 26,
        fcWorm: 25,
        fcCarp: 338,
    };

    const FOOD_IDS = [ID.cake, ID.cake23, ID.chocCake, ID.stew, ID.cakeSlice, ID.chocSlice, ID.bread, ID.shrimp];

    const q = await ctx.openQuest({
        cap: 35000,
        eatAt: 30,
        food: FOOD_IDS,
        reservedFood: {
            [ID.cheese]: 10,
            [ID.garlic]: 10,
            [ID.onion]: 10,
            [ID.tomato]: 10,
            [ID.potato]: 10,
            [ID.cabbage]: 10,
            [ID.pineapple]: 10,
            [ID.vodka]: 10,
            [ID.blurberrySpecial]: 10,
            [ID.toadsLegs]: 10,
            [ID.equaLeaves]: 10,
            [ID.banana]: 10,
            [ID.shrimp]: 0,
        },
        burst: true,
        keepAlive: true,
    });
    const tracker = attachTracker(q);
    const s6Guard = createOwnKillLootGuard();
    const S6_GROUND_SPAWNS: readonly FixedGroundSpawn[] = [
        { id: ID.thread, x: 3286, z: 3491, level: 0, radius: 6, label: 's6_thread_spawn' },
        { id: ID.swampToad, x: 2410, z: 3512, level: 0, radius: 14, label: 's6_gnome_swamp_toad' },
        { id: ID.seaweed, x: 2842, z: 3425, level: 0, radius: 24, label: 's6_catherby_seaweed' },
    ];
    const offS6Guard = q.s.onTick(() => s6Guard.observe(q.st(), q.T()));

    try {
        const x = () => q.pos()?.worldX ?? 0;
        const z = () => q.pos()?.worldZ ?? 0;
        const lvl = () => q.lvl();
        const worn = (id: number) => (q.st()?.equipment ?? []).some((e: any) => e?.id === id);
        const closeDlg = async () => { if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 10); };
        const availBank = (id: number) => q.st()?.bank?.items?.find((b: any) => b.id === id)?.count ?? 0;
        const bestAmulet = () => (worn(ID.amuletAccuracy) || q.has(ID.amuletAccuracy) || availBank(ID.amuletAccuracy) > 0)
            ? ID.amuletAccuracy
            : (worn(ID.gnomeAmulet) || q.has(ID.gnomeAmulet) || availBank(ID.gnomeAmulet) > 0)
                ? ID.gnomeAmulet
                : null;
        const pfmOn = () => !!q.st()?.prayers?.activePrayers?.[14];
        const prayerPts = () => q.st()?.prayers?.prayerPoints ?? 0;
        const setPfm = async (on: boolean) => {
            if (pfmOn() === on || (on && prayerPts() <= 0)) return;
            await q.step(`pfm ${on ? 'on' : 'off'}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: 14, reason: 'SDK' }), () => pfmOn() === on, 4, 3);
        };
        const wear = async (id: number) => {
            if (worn(id)) return;
            const item = q.inv().find((i: any) => i.id === id);
            if (!item) throw new Error(`Missing item to wear: ${id}`);
            const op = (item.optionsWithIndex ?? []).find((o: any) => /wear|wield/i.test(o.text))?.opIndex ?? 2;
            await q.step(`wear ${id}`, () => q.s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: op, reason: 'SDK' }), () => worn(id), 6, 3);
        };
        const unequipAll = async () => {
            for (const eq of [...(q.st()?.equipment ?? [])]) {
                await q.s.direct({ type: 'useEquipmentItem', slot: eq.slot, optionIndex: 1, reason: 'SDK' });
                await waitTicks(q.s, 1);
            }
        };
        const depositAllExcept = async (keep: ReadonlySet<number>) => {
            await ctx.helpers.depositAllExceptIds(q, keep);
        };
        const withdrawFood = async (targetTotal: number) => {
            await openBankChecked(q);
            const curFood = () => FOOD_IDS.reduce((s, id) => s + q.cnt(id), 0);
            for (const id of FOOD_IDS) {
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
                const ed = q.inv().find((it: any) => FOOD_IDS.includes(it.id));
                if (!ed) break;
                await q.s.direct({ type: 'useInventoryItem', slot: ed.slot, optionIndex: 1, reason: 'SDK' });
                await waitTicks(q.s, 3);
            }
        };
        const prayAt = async (_label: string, ax: number, az: number) => {
            await rechargePrayerOptimal(q, { fallbackAltar: { id: 409, x: ax, z: az } });
        };
        const DUEL_RINGS = [2552, 2554, 2556, 2558, 2560, 2562, 2564, 2566];
        const GAMES_NECKS = [3853, 3855, 3857, 3859, 3861, 3863, 3865, 3867];
        const findAnyId = (ids: readonly number[]) => ids.find(id => q.has(id));
        const findBankId = (ids: readonly number[]) => ids.find(id => availBank(id) > 0);
        const rubJewelTele = async (label: string, jewelId: number | readonly number[], optionRe: RegExp, tx: number, tz: number) => {
            const ids = Array.isArray(jewelId) ? jewelId : [jewelId];
            await q.step(label, async () => {
                const item = q.inv().find((i: any) => ids.includes(i.id));
                if (!item) throw new Error(`${label}: missing jewel ${ids.join('/')}`);
                const rubOp = (item.optionsWithIndex ?? []).find((o: any) => /rub/i.test(o.text))?.opIndex ?? 4;
                await q.s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: rubOp, reason: 'SDK' });
                await q.waitUntil(() => q.dialogOpen() || q.near(tx, tz, 15), 8);
                if (q.dialogOpen()) await q.converse([optionRe], () => q.near(tx, tz, 15) && !q.dialogOpen(), 12);
            }, () => q.near(tx, tz, 15), 15, 3);
            await closeDlg();
        };
        const stampBarcrawl = async (label: string, npcRe: RegExp, hx: number, hz: number) => {
            const signRe = /scrawls his signature|signs your card|signing 2 barcrawl|already.*barcrawl/i;
            const drinkRe = /gives you|serves you|hands you|passes you|pours|liverbane|fire toad|dragon bitter|supergrog/i;
            const sign0 = q.msgCount(signRe);
            const drink0 = q.msgCount(drinkRe);
            let done = false;
            await q.step(label, async () => {
                if (q.msgCount(signRe) > sign0 || q.msgCount(drinkRe) > drink0) { done = true; return; }
                const npc = q.npc(npcRe) ?? { name: label, x: hx, z: hz };
                await q.talkTo(npc as any);
                await q.converse(
                    [/alfred grimhand/i, /yes|okay|ok\b/i, /don't really want|give it a miss|nothing thanks/i],
                    () => {
                        if (q.msgCount(signRe) > sign0 || q.msgCount(drinkRe) > drink0) { done = true; return true; }
                        return false;
                    },
                    25,
                );
                if (q.msgCount(signRe) > sign0 || q.msgCount(drinkRe) > drink0) done = true;
            }, () => done || q.msgCount(signRe) > sign0, 35, 3);
            await q.waitUntil(() => q.msgCount(signRe) > sign0, 20);
            await closeDlg();
        };
        const pickup = (label: string, id: number, ticks = 15, tries = 5) =>
            q.step(label, () => pickupSafeGroundItem(q, s6Guard, [id], { maxDistance: 20, timeoutTicks: 6, extraAllowlist: S6_GROUND_SPAWNS }), () => q.has(id), ticks, tries);

        const exitEwAlcove = async () => {
            // North stairwell/alcove behind Odd Looking Wall is x:2708..2712, z:3496..3499; z<=3495 is outside on Seers street.
            if (x() >= 2708 && x() <= 2712 && z() >= 3496 && z() <= 3499) {
                const oddWall = () => q.locAt(2709, 3495) ?? { id: 3391, x: 2709, z: 3495 };
                await q.walk('to ew odd wall north', [{ x: 2709, z: 3496, tol: 0 }]);
                await q.step('ew odd wall out', () => q.has(ID.ewKey) ? q.useOnLoc(ID.ewKey, oddWall()) : q.opLoc(oddWall(), 1), () => z() <= 3495, 8, 5);
            }
        };
        await exitEwAlcove();

        const skipS6Steps0to3 = questStateOf(q, "Witch's House") === 'complete'
            && questStateOf(q, 'Elemental Workshop') === 'complete'
            && skillLvl(q, 'Firemaking') >= 31
            && skillLvl(q, 'Ranged') >= 30;
        if (!skipS6Steps0to3) {
        // =========================================================================
        // 0. [Al Kharid -> Lumbridge -> Port Sarim -> Entrana (Molten glass) -> Falador Bank]
        // =========================================================================
        await unequipAll();
        if (!q.near(3269, 3167, 8)) await q.walk('to al kharid bank s6 start', [{ x: 3269, z: 3167, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExcept(new Set([ID.coins, ...GAMES_NECKS, ...DUEL_RINGS, ID.needle, ID.thread]));
        let haveNeedle = q.has(ID.needle) || availBank(ID.needle) >= 1;
        let haveThread = q.cnt(ID.thread) >= 1 || availBank(ID.thread) >= 1;
        let haveSteelAxe = q.has(ID.steelAxe) || availBank(ID.steelAxe) >= 1;
        await withdrawIds(q, [
            { id: ID.bucket, amount: 1 },
            { id: ID.law, amount: availBank(ID.law) },
            { id: ID.air, amount: availBank(ID.air) },
            { id: ID.water, amount: availBank(ID.water) },
        ]);
        await closeBankChecked(q);

        // Dommik Crafting Shop (Thread + Needle for Elemental Workshop; Leather comes from workshop box_4)
        recordDiscrepancy(
            SWEEP,
            'Sweep 6 Entry Missing Thread, Needle, Leather, Coal, Rod, Bait, Molten Glass & Wolf Bones Sources (Guide L260, L280)',
            'Guide L260/L280 assumes Steel axe, Needle, Thread, Leather, 4x Coal, Fishing rod, 2x Bait, 3x Pot of flour, Swamp paste, Molten glass, and 3+ Wolf bones are pre-banked or self-supplied without listing acquisition steps',
            'sweep5.sav lacks Steel axe, Needle, Thread, Leather, Coal, Fishing rod, Bait, Pot of flour, Swamp paste, Molten glass, and Wolf bones. Acquire Thread+Needle at Dommik (3322,3194), Leather from elemental_workshop_box_4 (2724,9894), Steel axe at Bob (3231,3203), Molten glass via Entrana Seaweed+Sandpit+Range+Furnace, 5x Wolf bones on White Wolf Mountain, Fishing rod+Bait at Catherby Harry (2837,3443), 4x Coal at Coal Trucks (2574,3480), and Swamp paste+3x Pot of flour at Port Khazard (2663,3145)',
            'bug',
            q.T(),
        );

        if (!haveNeedle || !haveThread) {
            await q.walk('to dommik s6', [{ x: 3322, z: 3194, tol: 2 }]);
            await buyShopResilient(q, /^dommik$/i, [
                ...(!haveNeedle ? [{ nameOrRe: 'Needle', id: ID.needle, wantTotal: 1 }] : []),
                ...(!haveThread ? [{ nameOrRe: 'Thread', id: ID.thread, wantTotal: 2, stackable: true }] : []),
            ]);
            if (q.has(ID.needle)) haveNeedle = true;
            if (q.cnt(ID.thread) >= 1) haveThread = true;
        }

        // If Dommik was out of Thread on live server, check SE Varrock Fancy Dress Shop Owner (Asyff) and ground spawn (3286,3491)
        if (!haveThread) {
            await q.walk('to fancy clothes owner s6', [{ x: 3284, z: 3325, tol: 3 }, { x: 3284, z: 3395, tol: 1 }]);
            await q.openDoor('fancy shop door s6', 3284, 3396);
            await q.walk('inside fancy clothes s6', [{ x: 3281, z: 3398, tol: 2 }]);
            await buyShopResilient(q, /^fancy dress shop owner$/i, [
                { nameOrRe: 'Thread', id: ID.thread, wantTotal: 2, stackable: true },
            ]);
            await q.openDoor('fancy shop door out s6', 3284, 3396);
            if (q.cnt(ID.thread) >= 1) haveThread = true;
        }
        if (!haveThread) {
            await q.walk('to thread ground spawn s6', [{ x: 3286, z: 3491, tol: 1 }]);
            for (let t = 0; t < 140 && !q.has(ID.thread); t++) {
                await q.guard('thread ground spawn s6');
                if (!(await pickupSafeGroundItem(q, s6Guard, [ID.thread], { maxDistance: 10, timeoutTicks: 6, extraAllowlist: S6_GROUND_SPAWNS }))) {
                    await waitTicks(q.s, 2);
                }
            }
            if (q.cnt(ID.thread) >= 1) haveThread = true;
        }

        // Recharge Prayer at Lumbridge Church Altar (3243,3207), buy Steel axe at Bob (3231,3203), deposit Steel axe/Needle/Thread at Draynor Bank
        await prayAt('lumbridge altar s6', 3243, 3207);
        if (!haveSteelAxe) {
            await q.walk('to bob axes s6', [{ x: 3231, z: 3203, tol: 2 }]);
            await buyShopResilient(q, /^bob$/i, [
                { nameOrRe: 'Steel axe', id: ID.steelAxe, wantTotal: 1 },
            ]);
            if (q.has(ID.steelAxe)) haveSteelAxe = true;
        }
        await q.walk('to draynor bank pre entrana', [{ x: 3092, z: 3243, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExcept(new Set([ID.coins, ...GAMES_NECKS, ...DUEL_RINGS, ID.bucket, ID.law, ID.air, ID.water]));
        haveNeedle = haveNeedle || availBank(ID.needle) >= 1;
        haveThread = haveThread || availBank(ID.thread) >= 1;
        await closeBankChecked(q);

        // Final fallback: Rimmington Rommik (2946,3205) if Needle/Thread still missing
        if (!haveNeedle || !haveThread) {
            await q.walk('to rommik rimmington s6', [{ x: 2962, z: 3214, tol: 3 }, { x: 2946, z: 3205, tol: 2 }]);
            for (let attempt = 0; attempt < 4 && (!haveNeedle || !haveThread); attempt++) {
                if (attempt > 0) await waitTicks(q.s, 10);
                await buyShopResilient(q, /^rommik$/i, [
                    ...(!haveNeedle ? [{ nameOrRe: 'Needle', id: ID.needle, wantTotal: 1 }] : []),
                    ...(!haveThread ? [{ nameOrRe: 'Thread', id: ID.thread, wantTotal: 2, stackable: true }] : []),
                ]);
                haveNeedle = haveNeedle || q.has(ID.needle);
                haveThread = haveThread || q.cnt(ID.thread) >= 1;
            }
            if (!haveNeedle || !haveThread) {
                throw new Error(`Missing Needle or Thread after all sources (needle=${haveNeedle}, thread=${haveThread})`);
            }
        }

        // Skip dedicated S6 Entrana trip: Catherby Seaweed + Yanille Sandpit + Al Kharid Furnace supplies 3x Molten glass!
        // Falador Teleport -> Falador West Bank -> Witch's House prep
        await safeTeleWithStaff(q, 'falador tele s6', 'magic:falador_teleport', 2965, 3378, {
            onFallbackWalk: async () => {
                await q.walk('walk falador west s6', [{ x: 2965, z: 3378, tol: 2 }]);
            },
        });
        await q.walk('to fally west bank s6', [{ x: 2946, z: 3368, tol: 2 }]);
        await openBankChecked(q);
        await unequipAll();
        await depositAllExcept(new Set([ID.coins, ...GAMES_NECKS, ...DUEL_RINGS, ID.law, ID.air, ID.water]));
        const whAmu = bestAmulet();
        const whArrows = availBank(ID.bronzeArrow);
        await withdrawIds(q, [
            { id: ID.leatherGloves, amount: 1 },
            { id: ID.cheese, amount: 1 },
            { id: ID.silverlight, amount: 1 },
            ...(availBank(ID.shortbow) > 0 && whArrows > 0 ? [{ id: ID.shortbow, amount: 1 }, { id: ID.bronzeArrow, amount: whArrows }] : []),
            ...(whAmu ? [{ id: whAmu, amount: 1 }] : []),
        ]);
        await withdrawFood(10);
        await closeBankChecked(q);
        await eatTo(48);

        // =========================================================================
        // 1. [Witch's House: Full] (+4 QP -> 61 QP, +158,125 HP)
        // =========================================================================
        await wear(ID.leatherGloves);
        await wear(ID.silverlight);
        if (whAmu) await wear(whAmu);
        await rubJewelTele('games neck burthorpe', GAMES_NECKS, /burthorpe/i, 2207, 4940);
        await q.walk('to games stairs 0', [{ x: 2207, z: 4938, tol: 1 }]);
        await q.climb('games stairs 0->1', () => q.findLoc(l => l.id === 4622 && l.x === 2207 && l.z === 4935) ?? { id: 4622, x: 2207, z: 4935 }, /climb-up/i, () => lvl() === 1);
        await q.walk('to games stairs 1', [{ x: 2205, z: 4934, tol: 1 }]);
        await q.climb('games stairs 1->surface', () => q.findLoc(l => l.id === 4627 && l.x === 2205 && l.z === 4935) ?? { id: 4627, x: 2205, z: 4935 }, /climb-up/i, () => z() < 4000);
        await q.walk('to witches house boy', [{ x: 2928, z: 3456, tol: 2 }]);
        await runQuestBall({
            session: q.s,
            cap: 2500,
            eatAt: 30,
            food: FOOD_IDS,
            burst: true,
            keepAlive: true,
        });
        if (questStateOf(q, "Witch's House") !== 'complete') {
            throw new Error(`Witch's House not complete: ${questStateOf(q, "Witch's House")}`);
        }
        await eatTo(65);

        // =========================================================================
        // 2. [White Wolf Mountain -> 5x Wolf Bones (Ranged!) -> Catherby (Rod/Bait/Candle/Seaweed) -> Ranged 30]
        // =========================================================================
        if (q.has(ID.shortbow) && (q.has(ID.bronzeArrow) || worn(ID.bronzeArrow))) {
            await wear(ID.shortbow);
            if (q.has(ID.bronzeArrow)) await wear(ID.bronzeArrow);
        } else {
            await wear(ID.silverlight);
        }
        await q.walk('to wwm east base', [{ x: 2875, z: 3490, tol: 2 }]);
        // Kill lvl 25 pack_wolf spawns on WWM north slope (2838,3506) with Ranged + fastKillAndLoot (prayer flicked!) for 5x Wolf bones + Ranged XP
        await q.walk('to wwm wolves', [{ x: 2838, z: 3506, tol: 2 }]);
        const wolfGuard = createOwnKillLootGuard();
        await fastKillAndLoot(q, {
            label: 'wwm-wolves-ranged',
            guard: wolfGuard,
            npcFilter: (n: any) => /wolf/i.test(n.name ?? '') && !/big/i.test(n.name ?? '') && n.combatLevel > 0,
            lootIds: [ID.wolfBones, ID.bronzeArrow],
            stackableIds: new Set([ID.bronzeArrow]),
            done: () => q.cnt(ID.wolfBones) >= 5 && (skillLvl(q, 'Ranged') >= 30 || !(worn(ID.shortbow) || q.has(ID.shortbow)) || !(worn(ID.bronzeArrow) || q.has(ID.bronzeArrow))),
            recenter: { x: 2838, z: 3506, radius: 6 },
            prayerIndex: 14,
            maxLootDist: 12,
            maxTicks: 450,
            onBeforeTick: async () => {
                if (q.has(ID.bronzeArrow) && !worn(ID.bronzeArrow)) {
                    const arr = q.inv().find((i: any) => i.id === ID.bronzeArrow);
                    if (arr) await q.s.bot.equipItem(arr).catch(() => {});
                }
            },
        });
        if (q.cnt(ID.wolfBones) < 5) {
            recordDiscrepancy(SWEEP, 'WWM Wolf Bones Shortfall', '5x Wolf bones', `${q.cnt(ID.wolfBones)}x Wolf bones`, 'detail', q.T());
        }
        await q.walk('to catherby west of wwm', [{ x: 2837, z: 3443, tol: 2 }]);

        // Catherby: Harry's Fishing Shop (Fishing rod + 5x Fishing bait) + Candle Shop + 3x Beach Seaweed -> Soda ash
        await buyChecked(q, SWEEP, 'Catherby Harry Fishing Shop', /^harry$/i, [
            { nameOrRe: 'Fishing rod', id: ID.fishingRod, amount: 1 },
            { nameOrRe: 'Fishing bait', id: ID.fishingBait, amount: 5 },
        ]);
        await q.walk('to catherby beach seaweed', [{ x: 2842, z: 3425, tol: 3 }]);
        for (let sw = 0; sw < 25 && q.cnt(ID.seaweed) < 3; sw++) {
            await q.guard('catherby seaweed');
            if (!(await pickupSafeGroundItem(q, s6Guard, [ID.seaweed], { maxDistance: 20, timeoutTicks: 6, extraAllowlist: S6_GROUND_SPAWNS }))) {
                if (q.cnt(ID.seaweed) >= 1 && sw >= 8) break;
                await waitTicks(q.s, 2);
            }
        }
        if (q.has(ID.seaweed)) {
            await q.walk('to catherby range seaweed', [{ x: 2817, z: 3444, tol: 2 }]);
            while (q.has(ID.seaweed)) {
                const sa0 = q.cnt(ID.sodaAsh);
                const rng = q.findLoc(l => /range/i.test(l.name ?? '') && l.distance <= 8);
                if (!rng) break;
                await q.useOnLoc(ID.seaweed, rng);
                await q.waitUntil(() => q.cnt(ID.sodaAsh) > sa0, 8);
                if (q.cnt(ID.sodaAsh) <= sa0) break;
            }
        }
        await q.walk('to catherby candle shop', [{ x: 2799, z: 3439, tol: 2 }]);
        await buyChecked(q, SWEEP, 'Catherby Candle Maker', /^candle maker$/i, [
            { nameOrRe: 'Candle', id: ID.unlitCandle, amount: 1 },
        ]);

        // Catherby Bank: deposit Wolf bones/Rod/Bait/Candle/Soda ash/Gloves
        await q.walk('to catherby bank s6', [{ x: 2809, z: 3441, tol: 2 }]);
        await openBankChecked(q);
        await unequipAll();
        await depositAllExcept(new Set([ID.coins, ...GAMES_NECKS, ...DUEL_RINGS, ID.law, ID.air, ID.water]));
        const ironArrowId = itemId('iron_arrow');
        const crossId = itemId('crossbow');
        const boltId = itemId('bolt');
        if (skillLvl(q, 'Ranged') < 30) {
            const arrowCount = availBank(ID.bronzeArrow);
            const mbAmu = bestAmulet();
            await withdrawIds(q, [
                { id: ID.shortbow, amount: 1 },
                ...(arrowCount > 0 ? [{ id: ID.bronzeArrow, amount: arrowCount }] : []),
                ...(mbAmu ? [{ id: mbAmu, amount: 1 }] : []),
                { id: ID.silverlight, amount: 1 },
            ]);
            await withdrawFood(4);
            await closeBankChecked(q);
            if (q.cnt(ID.bronzeArrow) < 80) {
                await q.walk('to hickton arrows', [{ x: 2822, z: 3442, tol: 2 }]);
                await buyShopResilient(q, /^hickton$/i, [
                    { nameOrRe: /bronze arrow/i, id: ID.bronzeArrow, wantTotal: 120, stackable: true },
                    { nameOrRe: /iron arrow/i, id: ironArrowId, wantTotal: 120, stackable: true },
                ]);
            }
            let rangedMode: 'bow' | 'xbow' = 'bow';
            if (q.cnt(ID.bronzeArrow) > 0 && (q.has(ID.shortbow) || worn(ID.shortbow))) {
                await wear(ID.shortbow);
                await wear(ID.bronzeArrow);
            } else if (q.cnt(ironArrowId) > 0 && (q.has(ID.shortbow) || worn(ID.shortbow))) {
                await wear(ID.shortbow);
                await wear(ironArrowId);
            } else {
                await openBankChecked(q);
                if (availBank(crossId) > 0 && availBank(boltId) > 0) {
                    await withdrawIds(q, [{ id: crossId, amount: 1 }, { id: boltId, amount: availBank(boltId) }]);
                    await closeBankChecked(q);
                    await wear(crossId);
                    await wear(boltId);
                    rangedMode = 'xbow';
                } else {
                    await closeBankChecked(q);
                    await wear(ID.shortbow);
                    if (q.has(ID.bronzeArrow)) await wear(ID.bronzeArrow);
                }
            }
            if (mbAmu) await wear(mbAmu);

            // Finish Ranged -> 30 on nearby WWM / Catherby slope wolves (zero Ardy walk + Camelot Tele backtrack!)
            await q.walk('to wwm ranged finish', [{ x: 2838, z: 3506, tol: 2 }]);
            const mb5AmmoIds = rangedMode === 'xbow' ? [boltId] : [ID.bronzeArrow, ironArrowId];
            let mb5DryTicks = 0;
            const mb5Guard = createOwnKillLootGuard();
            await fastKillAndLoot(q, {
                label: 'mb5 ranged 30',
                guard: mb5Guard,
                npcFilter: (n: any) => /wolf/i.test(n.name ?? '') && !/big/i.test(n.name ?? '') && n.combatLevel > 0,
                lootIds: mb5AmmoIds,
                stackableIds: new Set(mb5AmmoIds),
                done: () => skillLvl(q, 'Ranged') >= 30 || mb5DryTicks >= 8,
                recenter: { x: 2838, z: 3506, radius: 6 },
                prayerIndex: 14,
                maxLootDist: 8,
                maxTicks: 600,
                onBeforeTick: async () => {
                    for (const aId of mb5AmmoIds) {
                        if (q.has(aId) && !worn(aId)) {
                            const it = q.inv().find((i: any) => i.id === aId);
                            if (it) await q.s.bot.equipItem(it).catch(() => {});
                        }
                    }
                    const anyAmmoOwned = mb5AmmoIds.some(aId => q.has(aId) || worn(aId));
                    if (anyAmmoOwned) {
                        mb5DryTicks = 0;
                    } else if (!mb5Guard.findSafeLoot(q.st(), mb5AmmoIds, q.T(), { maxDistance: 8, stackableIds: new Set(mb5AmmoIds) })) {
                        mb5DryTicks++;
                    }
                },
            });
            if (skillLvl(q, 'Ranged') < 30) {
                throw new Error(`MB#5 Ranged < 30 (outOfAmmo=${mb5DryTicks >= 8}): lvl=${skillLvl(q, 'Ranged')} xp=${q.xp('Ranged')}`);
            }
        } else {
            await closeBankChecked(q);
        }

        // =========================================================================
        // 3. [Seers Hub: MB#4 FM -> 31 (+ 2x Ashes) + Elemental Workshop + Barcrawl #5]
        // =========================================================================
        await q.walk('to seers bank mb4', [{ x: 2724, z: 3493, tol: 2 }]);
        await openBankChecked(q);
        await unequipAll();
        await depositAllExcept(new Set([ID.coins, ID.law, ID.air, ID.water]));
        const ewAmu = bestAmulet();
        await withdrawIds(q, [
            { id: availBank(ID.steelAxe) > 0 ? ID.steelAxe : ID.bronzeAxe, amount: 1 },
            { id: ID.tinderbox, amount: 1 },
            { id: ID.knife, amount: 1 },
            { id: ID.needle, amount: 1 },
            { id: ID.thread, amount: 1 },
            { id: ID.hammer, amount: 1 },
            { id: ID.bronzePick, amount: 1 },
            { id: ID.silverlight, amount: 1 },
            ...(ewAmu ? [{ id: ewAmu, amount: 1 }] : []),
            { id: ID.barcrawlCard, amount: 1 },
        ]);
        await withdrawFood(4);
        await closeBankChecked(q);
        await wear(ID.silverlight);
        if (ewAmu) await wear(ewAmu);

        // MB#4: Firemaking -> 31 (>= 7,952 XP in Rev-289) at Seers Oaks (2716,3485)
        // Note: 1 normal log = 1,000 XP (gets Lvl 10 -> 15+), then 4-5 Oak logs (1,500 XP each at 25x)
        const ashesId = 592;
        const burnLog = async (logId: number, stepIdx: number) => {
            const logItem = q.inv().find((i: any) => i.id === logId);
            if (!logItem) return;
            const c0 = q.cnt(logId);
            const cantBefore = q.msgCount(/can't light a fire here/i);
            const bp = q.pos();
            if (bp) s6Guard.recordSelfTile(bp.worldX, bp.worldZ, lvl(), q.T(), ashesId);
            await q.useOnItem(ID.tinderbox, logId);
            await q.waitUntil(() => q.cnt(logId) < c0 || q.msgCount(/can't light a fire here/i) > cantBefore, 30);
            const bpAfter = q.pos();
            if (bpAfter) s6Guard.recordSelfTile(bpAfter.worldX, bpAfter.worldZ, lvl(), q.T(), ashesId);
            if (q.cnt(logId) >= c0) {
                const offsets = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
                const [dx, dz] = offsets[stepIdx % offsets.length]!;
                await q.s.direct({ type: 'walkTo', x: 2716 + dx * ((stepIdx % 4) + 1), z: 3485 + dz, running: true, reason: 'SDK' });
                await waitTicks(q.s, 3);
            }
        };
        await q.walk('to seers lane mb4', [{ x: 2716, z: 3485, tol: 1 }]);
        for (let t = 0; t < 180 && skillLvl(q, 'Firemaking') < 31; t++) {
            await q.guard('mb4 fm 31');
            if (q.cnt(ashesId) < 2) {
                await pickupSafeGroundItem(q, s6Guard, [ashesId], { maxDistance: 10, timeoutTicks: 3 });
            }
            if (skillLvl(q, 'Firemaking') >= 15 && q.has(ID.oakLogs)) {
                await burnLog(ID.oakLogs, t);
            } else if (q.has(ID.logs)) {
                await burnLog(ID.logs, t);
            } else {
                const treeName = skillLvl(q, 'Firemaking') >= 15 ? /^oak$/i : /^tree$/i;
                const tr = q.findLoc(l => l.reachable !== false && treeName.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /chop/i.test(o.text)));
                if (tr) {
                    const targetLog = skillLvl(q, 'Firemaking') >= 15 ? ID.oakLogs : ID.logs;
                    const wantCount = targetLog === ID.logs ? 1 : 5;
                    const l0 = q.cnt(targetLog);
                    await q.opLoc(tr, q.opIndex(tr, /chop/i));
                    await q.waitUntil(() => q.cnt(targetLog) >= l0 + wantCount, 30);
                    await q.walk('to seers burn tile', [{ x: 2716 + (t % 5), z: 3485, tol: 1 }]);
                } else {
                    await q.walk('to seers trees', [{ x: 2716, z: 3485, tol: 2 }]);
                    await waitTicks(q.s, 2);
                }
            }
        }
        if (skillLvl(q, 'Firemaking') < 31) {
            throw new Error(`MB#4 FM < 31: lvl=${skillLvl(q, 'Firemaking')} xp=${q.xp('Firemaking')}`);
        }
        // Opportunistically loot up to 2x Ashes (592) if already on ground beside us
        for (let a = 0; a < 4 && q.cnt(ashesId) < 2; a++) {
            if (!(await pickupSafeGroundItem(q, s6Guard, [ashesId], { maxDistance: 10, timeoutTicks: 3 }))) break;
        }

        // Stamp Barcrawl #5 Forester's Arms (2690,3493, 18 gp); Coal x4 is mined right beside Lawgof (2576,3481)!
        await q.walk('to foresters arms bc5', [{ x: 2690, z: 3493, tol: 2 }]);
        await stampBarcrawl('barcrawl foresters', /^bartender$/i, 2690, 3493);

        // Elemental Workshop (+1 QP -> 62 QP, +125,000 Crafting, +125,700 Smithing)
        // Adapted from scripts/generated/quest-elemental.ts (gets Leather from box_4 inside workshop!)
        {
            const BOOKCASE = { id: 3389, x: 2716, z: 3481 };
            const ODDWALL = { id: 3391, x: 2709, z: 3495 };
            const STAIRS_DOWN = { id: 3415, x: 2710, z: 3497 };
            const BOX_BOWL = { id: 3394, x: 2717, z: 9894 };
            const BOX_LEATHER = { id: 3397, x: 2724, z: 9894 };
            const VALVE_R = { id: 3404, x: 2726, z: 9908 };
            const VALVE_L = { id: 3405, x: 2713, z: 9908 };
            const WATER_LEVER = { id: 3406, x: 2722, z: 9906 };
            const BELLOWS = { id: 3410, x: 2734, z: 9882 };
            const AIR_LEVER = { id: 3409, x: 2734, z: 9887 };
            const TROUGH = { id: 3414, x: 2714, z: 9871 };
            const FURNACE = { id: 3413, x: 2724, z: 9874 };
            const ROCK = { id: 3403, x: 2708, z: 9905 };
            const BENCH = { id: 3402, x: 2717, z: 9887 };
            const STAIRS_UP = { id: 3416, x: 2716, z: 9887 };
            const ewLoc = (l: { id: number; x: number; z: number }) => q.locAt(l.x, l.z) ?? l;
            const ewNear = async (label: string, l: { x: number; z: number }) => { if (!q.near(l.x, l.z, 2)) await q.walk(label, [{ x: l.x, z: l.z, tol: 2 }]); };

            await q.walk('to ew bookcase', [{ x: 2716, z: 3482, tol: 2 }]);
            await q.step('ew bookcase', () => q.opLoc(ewLoc(BOOKCASE), 1), () => q.has(ID.ewBook), 10, 4);
            await q.step('ew read book', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(ID.ewBook)!, optionIndex: 1, reason: 'SDK' }), () => q.msgCount(/flip the book open/i) > 0, 4, 3);
            await q.s.direct({ type: 'closeModal', reason: 'SDK' });
            await q.step('ew cut book', () => q.useOnItem(ID.knife, ID.ewBook), () => q.has(ID.ewKey), 4, 3);
            await q.openDoor('ew house door', 2713, 3483);
            await q.walk('to ew odd wall', [{ x: 2713, z: 3482, tol: 0 }, { x: 2709, z: 3494, tol: 0 }]);
            await q.step('ew key on wall', () => q.useOnLoc(ID.ewKey, ewLoc(ODDWALL)), () => z() >= 3496, 8, 5);
            await q.step('ew stairs down', () => q.opLoc(ewLoc(STAIRS_DOWN), 1), () => z() > 9000, 10, 4);

            await ewNear('to ew bowl box', BOX_BOWL);
            await q.step('ew bowl box', () => q.opLoc(ewLoc(BOX_BOWL), 1), () => q.has(ID.ewBowl), 8, 4);
            if (!q.has(ID.leather)) {
                await ewNear('to ew leather box', BOX_LEATHER);
                await q.step('ew leather box', () => q.opLoc(q.findLoc(l => l.x === BOX_LEATHER.x && l.z === BOX_LEATHER.z) ?? BOX_LEATHER, 1), () => q.has(ID.leather), 8, 4);
            }
            await ewNear('to ew right valve', VALVE_R);
            await q.step('ew right valve', () => q.opLoc(ewLoc(VALVE_R), 1), () => q.msgCount(/you turn the handle/i) >= 1, 8, 4);
            await ewNear('to ew left valve', VALVE_L);
            await q.step('ew left valve', () => q.opLoc(ewLoc(VALVE_L), 1), () => q.msgCount(/you turn the handle/i) >= 2, 8, 4);
            await ewNear('to ew water lever', WATER_LEVER);
            await q.step('ew water lever', () => q.opLoc(ewLoc(WATER_LEVER), 1), () => q.msgCount(/water wheel starting up/i) > 0, 8, 3);

            await ewNear('to ew bellows', BELLOWS);
            await q.step('ew fix bellows', () => q.opLoc(ewLoc(BELLOWS), 1), () => !q.has(ID.leather), 8, 4);
            await ewNear('to ew air lever', AIR_LEVER);
            await q.step('ew air lever', () => q.opLoc(ewLoc(AIR_LEVER), 1), () => q.msgCount(/bellows pump air/i) > 0, 8, 3);

            await ewNear('to ew trough', TROUGH);
            await q.step('ew fill bowl', () => q.useOnLoc(ID.ewBowl, ewLoc(TROUGH)), () => q.has(ID.ewLava), 8, 4);
            await ewNear('to ew furnace', FURNACE);
            await q.step('ew lava in furnace', () => q.useOnLoc(ID.ewLava, ewLoc(FURNACE)), () => q.msgCount(/bursts in to life/i) > 0, 10, 4);

            await ewNear('to ew rock', ROCK);
            const ewGuard = createOwnKillLootGuard();
            const elems = (): any[] => (q.st()?.nearbyNpcs ?? []).filter((n: any) => /^earth elemental$/i.test(n.name));
            let seen = new Set<number>(elems().map(n => n.index));
            let mine: number | undefined;
            for (let t = 0; t < 240 && !q.has(ID.ewOre); t++) {
                await q.guard('ew ore');
                ewGuard.observe(q.st(), q.T());
                if (await pickupSafeGroundItem(q, ewGuard, [ID.ewOre], { maxDistance: 10, timeoutTicks: 6 })) {
                    continue;
                }
                const e = mine !== undefined ? elems().find(n => n.index === mine) : undefined;
                if (e) {
                    ewGuard.noteAttacked(q.st(), e, q.T());
                    if (t % 4 === 0) await q.attack(e);
                } else {
                    const fresh = elems().find(n => !seen.has(n.index) && n.distance <= 2);
                    if (fresh) {
                        mine = fresh.index;
                        ewGuard.noteAttacked(q.st(), fresh, q.T());
                        await q.attack(fresh);
                    } else if (t % 5 === 0) {
                        seen = new Set(elems().map(n => n.index));
                        mine = undefined;
                        await q.opLoc(q.findLoc(l => l.id === ROCK.id) ?? ROCK, 1);
                    }
                }
                await waitTicks(q.s, 1);
            }
            if (!q.has(ID.ewOre)) throw new Error('Elemental Workshop: no elemental ore');

            await ewNear('to ew furnace 2', FURNACE);
            await q.step('ew smelt', () => q.useOnLoc(ID.ewOre, ewLoc(FURNACE)), () => q.has(ID.ewBar), 10, 4);
            await ewNear('to ew bench', BENCH);
            await q.step('ew shield', () => q.useOnLoc(ID.ewBar, ewLoc(BENCH)), () => q.has(ID.ewShield) && questStateOf(q, 'Elemental Workshop') === 'complete', 12, 4);
            await closeDlg();
            await q.s.direct({ type: 'closeModal', reason: 'SDK' }).catch(() => {});

            // Exit workshop back to Seers courtyard cleanly through Odd Looking Wall
            await ewNear('to ew stairs up', STAIRS_UP);
            await q.step('ew stairs up', () => q.opLoc(q.findLoc(l => l.id === STAIRS_UP.id || (/stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb/i.test(o.text)))) ?? STAIRS_UP, 1), () => z() < 9000, 10, 4);
            await exitEwAlcove();
        }
        }

        // =========================================================================
        // 4. [Port Khazard (Swamp paste + 3x Pot of flour + 2x Rope) -> Sea Slug -> Camelot -> Murder Mystery -> Fishing Contest -> Lawgof]
        // =========================================================================
        const needSeaSlug = questStateOf(q, 'Sea Slug Quest') !== 'complete';
        const needMurder = questStateOf(q, 'Murder Mystery') !== 'complete';
        const needKhazardSupplies = (needSeaSlug && !q.has(ID.swampPaste) && availBank(ID.swampPaste) === 0)
            || (needMurder && q.cnt(ID.potFlour) + availBank(ID.potFlour) < 3)
            || ((needSeaSlug || needMurder) && q.cnt(ID.rope) + availBank(ID.rope) < 2);

        if (needKhazardSupplies || needSeaSlug || (needMurder && q.cnt(ID.coins) < 16000)) {
        await q.walk('to seers bank pre khazard', [{ x: 2724, z: 3493, tol: 2 }]);
        await openBankChecked(q);
        await unequipAll();
        await depositAllExcept(new Set([ID.coins, ID.tinderbox, ID.law, ID.air, ID.water, ID.staffAir, ...DUEL_RINGS, ID.barcrawlCard]));
        if (!q.has(ID.staffAir) && availBank(ID.staffAir) > 0) await withdrawIds(q, [{ id: ID.staffAir, amount: 1 }]);
        await withdrawFood(4);
        await closeBankChecked(q);
        if (q.has(ID.staffAir)) await wear(ID.staffAir);

        // Ardougne Teleport (or walk) -> optional Knight GP top-up (for Magic Guild runes/Black Demon) -> Port Khazard General Store
        if (q.canCast('magic:ardougne_teleport') || (q.cnt(ID.law) >= 2 && (worn(ID.staffWater) || q.has(ID.staffWater)))) {
            await safeTeleWithStaff(q, 'ardy tele khazard', 'magic:ardougne_teleport', 2661, 3301);
        }
        if (q.cnt(ID.coins) < 16000 && skillLvl(q, 'Thieving') >= 55) {
            await q.walk('to ardy market gp topup', [{ x: 2661, z: 3306, tol: 2 }]);
            await fastThieveKnight(q, {
                targetGp: 16000,
                knightArea: { x: 2661, z: 3306 },
                foodIds: FOOD_IDS,
                eatAt: 25,
                onNeedFood: async () => false,
                maxTicks: 900,
            });
        }
        if (needKhazardSupplies) {
            await q.walk('to port khazard shop', [{ x: 2663, z: 3145, tol: 3 }]);
            await buyShopResilient(q, /^shop keeper$/i, [
                ...(availBank(ID.swampPaste) === 0 ? [{ nameOrRe: 'Swamp paste', id: ID.swampPaste, wantTotal: 1 }] : []),
                ...(availBank(ID.potFlour) < 3 ? [{ nameOrRe: 'Pot of flour', id: ID.potFlour, wantTotal: Math.max(0, 3 - availBank(ID.potFlour)) }] : []),
                ...(availBank(ID.rope) < 2 ? [{ nameOrRe: 'Rope', id: ID.rope, wantTotal: Math.max(0, 2 - availBank(ID.rope)) }] : []),
            ]);
        }

        // Sea Slug (+1 QP -> 63 QP, +179,375 Fishing -> 74)
        if (needSeaSlug) {
            await q.walk('to witchaven caroline', [{ x: 2716, z: 3302, tol: 3 }]);
            const ssOk = await runSeaSlugQuest(q.s, { cap: 2500, eatAt: 30, keepAlive: true });
            if (!ssOk || questStateOf(q, 'Sea Slug Quest') !== 'complete') {
                throw new Error(`Sea Slug not complete: ok=${ssOk} state=${questStateOf(q, 'Sea Slug Quest')}`);
            }
        }

        // Camelot Teleport (or walk) -> Seers Bank
        await safeTeleWithStaff(q, 'camelot tele mm', 'magic:camelot_teleport', 2757, 3478);
        }

        if (needMurder) {
        await q.walk('to seers bank mm', [{ x: 2724, z: 3493, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExcept(new Set([ID.coins, ID.potFlour, ID.law, ID.air, ID.water, ID.staffAir]));
        await withdrawIds(q, [
            { id: ID.potFlour, amount: 3 },
            ...(!q.has(ID.staffAir) && availBank(ID.staffAir) > 0 ? [{ id: ID.staffAir, amount: 1 }] : []),
        ]);
        await withdrawFood(2);
        await closeBankChecked(q);
        if (q.has(ID.staffAir)) await wear(ID.staffAir);

        // Murder Mystery (+3 QP -> 66 QP, +35,150 Crafting, +2,000 gp)
        // Adapted from scripts/generated/quest-murder.ts
        {
            type Lvl = { id: number; x: number; z: number; l: number; at?: { x: number; z: number } };
            interface Sus { name: string; npc: RegExp; home: { x: number; z: number; l: number }; barrel: Lvl; item: number; dust: number; print: number; poison: Lvl }
            const SUS: Record<string, Sus> = {
                anna: { name: 'Anna', npc: /^anna$/i, home: { x: 2734, z: 3575, l: 0 }, barrel: { id: 2656, x: 2733, z: 3575, l: 0, at: { x: 2734, z: 3575 } }, item: 1796, dust: 1797, print: 1816, poison: { id: 2650, x: 2730, z: 3572, l: 0 } },
                bob: { name: 'Bob', npc: /^bob$/i, home: { x: 2748, z: 3559, l: 0 }, barrel: { id: 2657, x: 2733, z: 3578, l: 0, at: { x: 2734, z: 3578 } }, item: 1798, dust: 1799, print: 1817, poison: { id: 2651, x: 2730, z: 3559, l: 0 } },
                carol: { name: 'Carol', npc: /^carol$/i, home: { x: 2734, z: 3581, l: 1 }, barrel: { id: 2658, x: 2733, z: 3581, l: 1, at: { x: 2734, z: 3581 } }, item: 1800, dust: 1801, print: 1818, poison: { id: 2652, x: 2736, z: 3573, l: 0 } },
                david: { name: 'David', npc: /^david$/i, home: { x: 2739, z: 3581, l: 0 }, barrel: { id: 2659, x: 2733, z: 3578, l: 1, at: { x: 2734, z: 3578 } }, item: 1802, dust: 1803, print: 1819, poison: { id: 2653, x: 2740, z: 3574, l: 1, at: { x: 2740, z: 3575 } } },
                elizabeth: { name: 'Elizabeth', npc: /^elizabeth$/i, home: { x: 2746, z: 3581, l: 1 }, barrel: { id: 2660, x: 2747, z: 3581, l: 1, at: { x: 2746, z: 3581 } }, item: 1804, dust: 1805, print: 1820, poison: { id: 2654, x: 2747, z: 3563, l: 0 } },
                frank: { name: 'Frank', npc: /^frank$/i, home: { x: 2742, z: 3577, l: 0 }, barrel: { id: 2661, x: 2747, z: 3577, l: 1, at: { x: 2746, z: 3577 } }, item: 1806, dust: 1807, print: 1821, poison: { id: 2655, x: 2746, z: 3573, l: 0 } },
            };
            const PAIRS: Record<number, [string, string]> = { 1809: ['anna', 'david'], 1808: ['bob', 'carol'], 1810: ['frank', 'elizabeth'] };
            const GUARD_IN = { x: 2739, z: 3577 };
            const WINDOW = { id: 2666, x: 2747, z: 3577 };
            const DAGGER_AT = { x: 2746, z: 3578 };
            const SACKS = { id: 2663, x: 2731, z: 3582 };
            const LADDER = { x: 2737, z: 3582 };
            const SALESMAN = { x: 2737, z: 3491 };
            const mmLoc = (l: { id: number; x: number; z: number }) => q.locAt(l.x, l.z) ?? l;
            const mmLadder = (re: RegExp) => () => q.findLoc(l => l.x === LADDER.x && l.z === LADDER.z && (l.optionsWithIndex ?? []).some((o: any) => re.test(o.text)));
            const toLevel = async (l: number) => {
                if (lvl() === l) return;
                await q.walk(`mm ladder ${l}`, [{ x: LADDER.x, z: LADDER.z - 1, tol: 1 }]);
                if (l === 1) await q.climb('mm ladder up', mmLadder(/climb-up/i), /climb-up/i, () => lvl() === 1);
                else await q.climb('mm ladder down', mmLadder(/climb-down/i), /climb-down/i, () => lvl() === 0);
            };
            const mmGoto = async (label: string, p: { x: number; z: number; l: number }, tol = 1) => { await toLevel(p.l); if (!q.near(p.x, p.z, tol)) await q.walk(label, [{ x: p.x, z: p.z, tol }]); };
            const mmCombine = async (label: string, a: number, b: number, ok: () => boolean) => {
                for (let i = 0; i < 4 && !ok(); i++) {
                    await closeDlg();
                    await waitTicks(q.s, 1);
                    if (ok()) break;
                    await (i % 2 === 0 ? q.useOnItem(a, b) : q.useOnItem(b, a));
                    await q.waitUntil(ok, 4);
                }
                if (!ok()) throw new Error(`mm combine ${label}`);
                await closeDlg();
            };
            const mmSearch = async (label: string, l: Lvl, ok: () => boolean, pats: RegExp[] = []) => {
                await mmGoto(`to ${label}`, l.at ? { ...l.at, l: l.l } : l, l.at ? 0 : 1);
                for (let i = 0; i < 4 && !ok(); i++) {
                    await closeDlg();
                    await q.opLoc(mmLoc(l), 2);
                    await q.waitUntil(() => ok() || q.dialogOpen(), 8);
                    await q.converse(pats, () => ok() && !q.dialogOpen(), 12);
                }
                if (!ok()) throw new Error(`mm search ${label}`);
                await closeDlg();
            };

            await q.walk('to sinclair guard', [{ x: 2741, z: 3574, tol: 2 }]);
            await q.openDoor('mm hall door', 2741, 3576);
            await q.talk('mm guard start', /^guard$/i, [/sure, i'll help/i, /what should i be doing to help again/i], () => q.sawText(/thanks a lot|look around and investigate/i), GUARD_IN, 40);
            await mmGoto('to mm dagger', { ...DAGGER_AT, l: 0 }, 1);
            await pickup('mm dagger', ID.mmDagger);
            await closeDlg();
            const thread = () => [1808, 1809, 1810].find(id => q.has(id));
            await mmSearch('mm window', { ...WINDOW, l: 0 }, () => thread() !== undefined);
            const pair = PAIRS[thread()!]!;
            const paperFor = async (n: number) => {
                while (q.cnt(ID.mmPaper) < n) {
                    const c0 = q.cnt(ID.mmPaper);
                    await mmSearch('mm sacks', { ...SACKS, l: 0 }, () => q.cnt(ID.mmPaper) > c0, [/yes, it might be useful/i]);
                }
            };
            await paperFor(2);
            await mmCombine('flour dagger', ID.mmDagger, ID.potFlour, () => q.has(ID.mmDaggerDust));
            await mmCombine('print dagger', ID.mmDaggerDust, ID.mmPaper, () => q.has(ID.mmPrint1));

            let murderer: Sus | undefined;
            for (const [i, k] of pair.entries()) {
                const s = SUS[k]!;
                if (i > 0) await paperFor(1);
                await mmSearch(`${s.name} barrel`, s.barrel, () => q.has(s.item));
                await mmCombine(`flour ${s.name}`, s.item, ID.potFlour, () => q.has(s.dust));
                await mmCombine(`print ${s.name}`, s.dust, ID.mmPaper, () => q.has(s.print));
                await mmCombine(`match ${s.name}`, s.print, ID.mmPrint1, () => q.has(ID.mmPrintOk) || !q.has(s.print));
                if (q.has(ID.mmPrintOk)) { murderer = s; break; }
            }
            if (!murderer) throw new Error('Murder Mystery: no print match');
            const m = murderer;
            await toLevel(0);
            await safeTeleWithStaff(q, 'camelot tele salesman', 'magic:camelot_teleport', 2757, 3478);
            await q.talk('mm poison salesman', /^poison salesman$/i, [/who did you sell poison/i], () => q.sawText(/they bought the last of my supplies/i), SALESMAN, 60);
            await q.walk('mm back to mansion', [{ x: 2740, z: 3520, tol: 3 }, { x: 2741, z: 3550, tol: 2 }, { x: m.home.l === 0 ? m.home.x : 2739, z: m.home.l === 0 ? m.home.z : 3577, tol: 3 }]);
            await toLevel(m.home.l);
            await q.talk(`${m.name} poison`, m.npc, [/why'd you buy poison/i], () => q.sawText(/why'd you buy poison/i), m.home, 60);
            await mmSearch(`${m.name} poison loc`, m.poison, () => q.sawText(/nobody's used poison here|nobody's cleaned it recently|definitely don't seem poisoned/i));
            await toLevel(0);
            await q.talk('mm guard end', /^guard$/i, [/i know who did it/i], () => questStateOf(q, 'Murder Mystery') === 'complete', GUARD_IN, 120);
            await closeDlg();
            await q.s.direct({ type: 'closeModal', reason: 'SDK' }).catch(() => {});
        }
        }

        // Fishing Contest (+1 QP -> 67 QP, +60,925 Fishing -> 78) + Dwarf Cannon Finish (+1 QP -> 68 QP)
        if (questStateOf(q, 'Fishing Contest') !== 'complete') {
        await q.walk('to seers bank fc', [{ x: 2724, z: 3493, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExcept(new Set([ID.coins]));
        await withdrawIds(q, [
            { id: ID.fishingRod, amount: 1 },
            { id: ID.fishingBait, amount: 5 },
            { id: ID.garlic, amount: 1 },
            { id: ID.spade, amount: 1 },
            { id: ID.cannonNotes, amount: 1 },
            { id: ID.ammoMould, amount: 1 },
            { id: ID.law, amount: availBank(ID.law) },
            { id: ID.air, amount: availBank(ID.air) },
            { id: ID.water, amount: availBank(ID.water) },
        ]);
        await closeBankChecked(q);

        // Adapted from scripts/generated/quest-fishingcompo.ts
        {
            const DWARF = { x: 2820, z: 3487 };
            const RAILING = { id: 51, x: 2662, z: 3500 };
            const VINE = { id: 58, x: 2631, z: 3498 };
            const GATE = { id: 47, x: 2642, z: 3442 };
            const BONZO = { x: 2641, z: 3439 };
            const PIPE = { id: 41, x: 2638, z: 3446 };
            const SPOT = { x: 2637, z: 3444 };
            const fcPass = 27, fcTrophy = 26, fcWorm = 25;

            await q.walk('to mountain dwarf', [{ x: DWARF.x, z: DWARF.z, tol: 3 }]);
            await q.talk('fc dwarf 1', /^mountain dwarf$/i, [/wondering what was down those stairs/i, /^why not\?$/i, /if you were my friend/i, /let's be friends/i, /how am i meant to do that/i, /fortunately i'm alright at fishing/i], () => q.has(fcPass), DWARF, 80);

            if (!q.blockDoor(0, 2649, 3469) || !q.blockDoor(0, 2650, 3469)) console.log('WARN mcgrubor gate not blocked');
            await q.walk('to fc railing', [{ x: 2731, z: 3484, tol: 3 }, { x: 2690, z: 3499, tol: 3 }, { x: 2681, z: 3508, tol: 2 }, { x: 2660, z: 3505, tol: 1 }, { x: RAILING.x - 1, z: RAILING.z, tol: 0 }]);
            const inWood = () => x() >= RAILING.x;
            await q.step('fc railing in', () => q.opLoc(q.locAt(RAILING.x, RAILING.z) ?? RAILING, 1), inWood, 8, 4);
            await q.walk('to fc vine', [{ x: 2667, z: 3485, tol: 2 }, { x: 2650, z: 3488, tol: 2 }, { x: VINE.x + 1, z: VINE.z, tol: 1 }]);
            await q.step('fc dig worm', () => q.opLoc(q.findLoc(l => [58, 2989, 2990].includes(l.id) && l.distance <= 6) ?? VINE, 1), () => q.has(fcWorm), 8, 4);
            await q.walk('back to fc railing', [{ x: 2650, z: 3488, tol: 2 }, { x: 2667, z: 3485, tol: 2 }, { x: RAILING.x, z: RAILING.z, tol: 0 }]);
            await q.step('fc railing out', () => q.opLoc(q.locAt(RAILING.x, RAILING.z) ?? RAILING, 1), () => !inWood(), 8, 4);

            await q.walk('to fc gate', [{ x: 2660, z: 3505, tol: 2 }, { x: 2683, z: 3502, tol: 2 }, { x: 2679, z: 3472, tol: 2 }, { x: 2666, z: 3462, tol: 2 }, { x: 2645, z: 3459, tol: 2 }, { x: GATE.x + 1, z: GATE.z, tol: 0 }]);
            const inComp = () => x() <= GATE.x;
            for (let i = 0; i < 4 && !inComp(); i++) {
                await q.guard('fc gate');
                await q.opLoc(q.findLoc(l => (l.id === 47 || l.id === 48) && l.x === GATE.x) ?? GATE, 1);
                await q.waitUntil(() => q.dialogOpen(), 8);
                await q.converse([], inComp, 20);
            }
            if (!inComp()) throw new Error('Fishing Contest gate failed');
            await closeDlg();
            await q.talk('fc bonzo', /^bonzo$/i, [/i'll enter the competition please/i], () => q.sawText(/spot is beside the willow|spot is now beside the pipes/i), BONZO, 60);

            await q.dash('to fc pipe', PIPE.x, PIPE.z, 0);
            await q.step('fc garlic', () => q.useOnLoc(ID.garlic, q.locAt(PIPE.x, PIPE.z) ?? PIPE), () => !q.has(ID.garlic), 8, 4);
            await closeDlg();

            const spot = () => (q.st()?.nearbyNpcs ?? []).find((n: any) => /fishing spot/i.test(n.name) && n.x === SPOT.x && n.z === SPOT.z);
            for (let t = 0; t < 160 && !q.has(fcTrophy); t++) {
                await q.guard('fc fishing');
                const d: any = q.s.sdk.getDialog();
                if (d?.isOpen && !d.isWaiting) { await q.s.sdk.sendClickDialog(0); await waitTicks(q.s, 1); continue; }
                const s = spot();
                if (s && t % 3 === 0) await q.s.direct({ type: 'interactNpc', npcIndex: s.index, optionIndex: s.optionsWithIndex?.find((o: any) => /fish/i.test(o.text))?.opIndex ?? 1, reason: 'SDK' });
                await waitTicks(q.s, 1);
            }
            if (!q.has(fcTrophy)) throw new Error('Fishing Contest: no trophy');
            await closeDlg();
            await returnFishingContestTrophy(q);
            await q.talk('fc dwarf 2', /^mountain dwarf$/i, [], () => questStateOf(q, 'Fishing Contest') === 'complete', DWARF, 60, true);
            await closeDlg();
            await q.s.direct({ type: 'closeModal', reason: 'SDK' }).catch(() => {});
        }
        }

        // Mine 4x Coal right beside Captain Lawgof (Coal Trucks 2576,3481 -> Lawgof 2571,3463)
        if (q.cnt(ID.coal) + availBank(ID.coal) < 4) {
            if (!hasAnyOwnedPickaxe(q, { includeBank: false })) {
                await q.walk('to seers bank coal pick', [{ x: 2724, z: 3493, tol: 2 }]);
                await openBankChecked(q);
                const pickId = bestOwnedPickaxeId(q) ?? ID.bronzePick;
                await withdrawIds(q, [{ id: pickId, amount: 1 }]);
                await closeBankChecked(q);
            }
            await q.walk('to coal trucks lawgof', [{ x: 2576, z: 3481, tol: 2 }]);
            await fastMineRock(q, {
                label: 'mine 4 coal lawgof',
                rockFilter: (l: any) => l.reachable !== false && ((/rocks|coal/i.test(l.name ?? '') && [2096, 2097].includes(l.id)) || /coal|rocks/i.test(l.name ?? '')) && (l.optionsWithIndex ?? []).some((o: any) => /mine/i.test(o.text)),
                oreId: ID.coal,
                done: () => q.cnt(ID.coal) >= 4,
                maxTicks: 320,
                waitTicksPerSwing: 12,
            });
            if (q.cnt(ID.coal) < 4) throw new Error(`Only mined ${q.cnt(ID.coal)}/4 Coal`);
        }

        // Dwarf Cannon finish at Captain Lawgof (Nulodion mould + notes already in pack from S5!)
        if (questStateOf(q, 'Dwarf Cannon') !== 'complete') {
        if (!q.has(ID.cannonNotes) || !q.has(ID.ammoMould)) {
            await q.walk('to seers bank dc', [{ x: 2724, z: 3493, tol: 2 }]);
            await openBankChecked(q);
            await withdrawIds(q, [
                ...(!q.has(ID.cannonNotes) ? [{ id: ID.cannonNotes, amount: 1 }] : []),
                ...(!q.has(ID.ammoMould) ? [{ id: ID.ammoMould, amount: 1 }] : []),
            ]);
            await closeBankChecked(q);
        }
        await q.walk('to lawgof s6', [{ x: 2571, z: 3463, tol: 3 }]);
        await q.talk('lawgof finish', /^dwarf commander$/i, [], () => questStateOf(q, 'Dwarf Cannon') === 'complete', { x: 2571, z: 3463 }, 60, true);
        await closeDlg();
        await q.s.direct({ type: 'closeModal', reason: 'SDK' }).catch(() => {});
        }

        // =========================================================================
        // 5. [Pre-Grand-Tree Magic Guild Runes + Seers Altar -> The Grand Tree + Barcrawl #6 + Gnome Batch Buys + 2x Toad's legs]
        // =========================================================================
        // Bank extra fishing items at Seers Bank -> Ring of Dueling to Castle Wars -> Yanille Magic Guild (buy Death/Chaos/Air/Law runes for Black Demon & Sweep 7!)
        if (questStateOf(q, 'The Grand Tree') !== 'complete') {
        const battlestaffId = itemId('battlestaff');
        const resumeGtStarted = questStateOf(q, 'The Grand Tree') === 'started';
        if (!resumeGtStarted) {
        await q.walk('to seers bank pre gt', [{ x: 2724, z: 3493, tol: 2 }]);
        await openBankChecked(q);
        const hasAirStaffPre = q.has(ID.staffAir) || worn(ID.staffAir) || availBank(ID.staffAir) > 0;
        const hasFireStaffPre = q.has(ID.staffFire) || worn(ID.staffFire) || availBank(ID.staffFire) > 0;
        const totalCoinsPre = q.cnt(ID.coins) + availBank(ID.coins);
        const wantFirePre = hasFireStaffPre ? 60 : 220;
        const wantAirPre = hasAirStaffPre ? 0 : (totalCoinsPre >= 30_000 ? 600 : 200);
        const wantLawPre = totalCoinsPre >= 35_000 ? 120 : 40;
        const rcAttemptPreGt = {
            ...(Math.max(0, wantFirePre - (q.cnt(ID.fire) + availBank(ID.fire))) > 0
                ? { fire: Math.max(0, wantFirePre - (q.cnt(ID.fire) + availBank(ID.fire))) }
                : {}),
            ...(wantAirPre > 0 && Math.max(0, wantAirPre - (q.cnt(ID.air) + availBank(ID.air))) > 0
                ? { air: Math.max(0, wantAirPre - (q.cnt(ID.air) + availBank(ID.air))) }
                : {}),
            ...(Math.max(0, 100 - (q.cnt(ID.nature) + availBank(ID.nature))) > 0
                ? { nature: Math.max(0, 100 - (q.cnt(ID.nature) + availBank(ID.nature))) }
                : {}),
            ...(Math.max(0, wantLawPre - (q.cnt(ID.law) + availBank(ID.law))) > 0
                ? { law: Math.max(0, wantLawPre - (q.cnt(ID.law) + availBank(ID.law))) }
                : {}),
        };
        if (Object.values(rcAttemptPreGt).some(v => v > 0)) {
            await runecraftRunePack(q, rcAttemptPreGt, { reopenBank: true }).catch(err => {
                console.log(`WARN sweep6 pre-GT runecraftRunePack: ${(err as Error)?.message ?? String(err)}`);
            });
            if (!q.st()?.bank?.isOpen) {
                await q.walk('to seers bank post rcpack', [{ x: 2724, z: 3493, tol: 2 }]);
                await openBankChecked(q);
            }
        }
        await depositAllExcept(new Set([ID.coins, ...DUEL_RINGS, ID.law, ID.air, ID.water, ID.fire, ID.chaos, ID.death, ID.staffAir]));
        const needGlassPrep = availBank(ID.moltenGlass) === 0 && !q.has(ID.moltenGlass);
        const sodaAvail = availBank(ID.sodaAsh);
        const bucketAvail = availBank(ID.bucket);
        await withdrawIds(q, [
            ...(availBank(ID.coins) > 0 ? [{ id: ID.coins, amount: q.cnt(ID.coins) + availBank(ID.coins) }] : []),
            ...(availBank(ID.law) > 0 ? [{ id: ID.law, amount: q.cnt(ID.law) + availBank(ID.law) }] : []),
            ...(availBank(ID.air) > 0 ? [{ id: ID.air, amount: q.cnt(ID.air) + availBank(ID.air) }] : []),
            ...(availBank(ID.water) > 0 ? [{ id: ID.water, amount: q.cnt(ID.water) + availBank(ID.water) }] : []),
            ...(availBank(ID.fire) > 0 ? [{ id: ID.fire, amount: q.cnt(ID.fire) + availBank(ID.fire) }] : []),
            ...(availBank(ID.chaos) > 0 ? [{ id: ID.chaos, amount: q.cnt(ID.chaos) + availBank(ID.chaos) }] : []),
            ...(availBank(ID.death) > 0 ? [{ id: ID.death, amount: q.cnt(ID.death) + availBank(ID.death) }] : []),
            ...(availBank(ID.staffAir) > 0 && !q.has(ID.staffAir) && !worn(ID.staffAir) ? [{ id: ID.staffAir, amount: 1 }] : []),
            ...(!findAnyId(DUEL_RINGS) && findBankId(DUEL_RINGS) ? [{ id: findBankId(DUEL_RINGS)!, amount: 1 }] : []),
            ...(needGlassPrep && sodaAvail > 0 ? [{ id: ID.sodaAsh, amount: Math.min(3, sodaAvail) }] : []),
            ...(needGlassPrep && bucketAvail > 0 ? [{ id: ID.bucket, amount: Math.min(Math.max(1, sodaAvail || 1), bucketAvail) }] : []),
        ]);
        const hasAirStaff = q.has(ID.staffAir) || worn(ID.staffAir) || availBank(ID.staffAir) > 0;
        const hasFireStaff = q.has(ID.staffFire) || worn(ID.staffFire) || availBank(ID.staffFire) > 0;
        const hasBattlestaff = q.has(battlestaffId) || worn(battlestaffId) || availBank(battlestaffId) > 0;
        const totalCoinsPostRc = q.cnt(ID.coins) + availBank(ID.coins);
        const fireDeficit = Math.max(0, (hasFireStaff ? 60 : 220) - (q.cnt(ID.fire) + availBank(ID.fire)));
        const airDeficit = hasAirStaff ? 0 : Math.max(0, (totalCoinsPostRc >= 30_000 ? 600 : 200) - (q.cnt(ID.air) + availBank(ID.air)));
        const natureDeficit = Math.max(0, 100 - (q.cnt(ID.nature) + availBank(ID.nature)));
        const lawDeficit = Math.max(0, (totalCoinsPostRc >= 35_000 ? 120 : 40) - (q.cnt(ID.law) + availBank(ID.law)));
        const wantDeath = totalCoinsPostRc >= 12000;
        await closeBankChecked(q);

        await rubJewelTele('duel ring cw runes', DUEL_RINGS, /castle wars/i, 2443, 3083);
        if (q.has(ID.bucket) && q.has(ID.sodaAsh)) {
            await q.walk('to yanille sandpit', [{ x: 2542, z: 3103, tol: 2 }]);
            for (let sb = 0; sb < 3 && q.has(ID.bucket); sb++) {
                const s0 = q.cnt(ID.bucketSand);
                await q.useOnLoc(ID.bucket, q.findLoc(l => /sand\s*pit/i.test(l.name ?? '')) ?? { id: 2645, x: 2542, z: 3103 });
                await q.waitUntil(() => q.cnt(ID.bucketSand) > s0, 10);
                if (q.cnt(ID.bucketSand) <= s0) break;
            }
        }
        await q.walk('to yanille magic guild', [{ x: 2583, z: 3088, tol: 2 }]);
        // Open Magic Guild door (2584,3088 / 2584,3087)
        await q.step('open magic guild door', () => {
            const d = q.findLoc(l => /door/i.test(l.name ?? '') && l.x === 2584 && (l.z === 3087 || l.z === 3088));
            return d ? q.opLoc(d, q.opIndex(d, /open/i)) : q.waitTicks(1);
        }, () => x() >= 2585, 10, 4);
        await q.walk('to magic guild stairs', [{ x: 2590, z: 3089, tol: 2 }]);
        await q.climb('magic guild stairs up', () => q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => lvl() === 1);
        await q.walk('to magic store owner', [{ x: 2595, z: 3087, tol: 2 }]);
        const mgTargets = [
            ...(!hasAirStaff ? [{ nameOrRe: 'Staff of air', id: ID.staffAir, wantTotal: 1, stackable: false }] : []),
            ...(wantDeath ? [{ nameOrRe: 'Death rune', id: ID.death, wantTotal: q.cnt(ID.death) + 35, stackable: true }] : []),
            { nameOrRe: 'Chaos rune', id: ID.chaos, wantTotal: q.cnt(ID.chaos) + 45, stackable: true },
            ...(fireDeficit > 0 ? [{ nameOrRe: 'Fire rune', id: ID.fire, wantTotal: q.cnt(ID.fire) + fireDeficit, stackable: true }] : []),
            ...(airDeficit > 0 ? [{ nameOrRe: 'Air rune', id: ID.air, wantTotal: q.cnt(ID.air) + airDeficit, stackable: true }] : []),
            ...(natureDeficit > 0 ? [{ nameOrRe: 'Nature rune', id: ID.nature, wantTotal: q.cnt(ID.nature) + natureDeficit, stackable: true }] : []),
            ...(lawDeficit > 0 ? [{ nameOrRe: 'Law rune', id: ID.law, wantTotal: q.cnt(ID.law) + lawDeficit, stackable: true }] : []),
            ...(!hasBattlestaff && q.cnt(ID.coins) >= 7500
                ? [{ nameOrRe: 'Battlestaff', id: battlestaffId, wantTotal: 1, stackable: false }]
                : []),
        ];
        if (mgTargets.length > 0) {
            await buyShopResilient(q, /^magic store owner$/i, mgTargets);
        }
        if (q.has(ID.sodaAsh) && q.has(ID.bucketSand) && findAnyId(DUEL_RINGS)) {
            await rubJewelTele('duel ring al kharid glass', DUEL_RINGS, /duel arena/i, 3315, 3235);
            await q.walk('to al kharid furnace glass', [{ x: 3274, z: 3186, tol: 2 }]);
            while (q.has(ID.sodaAsh) && q.has(ID.bucketSand)) {
                const mg0 = q.cnt(ID.moltenGlass);
                const fur = q.findLoc(l => /furnace/i.test(l.name ?? '')) ?? { id: 11666, x: 3274, z: 3186 };
                await q.useOnLoc(ID.sodaAsh, fur);
                await q.waitUntil(() => q.cnt(ID.moltenGlass) > mg0, 10);
                if (q.cnt(ID.moltenGlass) <= mg0) break;
            }
        }

        // Camelot Tele (or walk north if Law=0) -> Seers Altar (47/47 Prayer) -> Seers Bank
        await safeTeleWithStaff(q, 'camelot tele gt prep', 'magic:camelot_teleport', 2757, 3478, {
            onFallbackWalk: async () => {
                if (lvl() === 1 && x() >= 2585 && x() <= 2600 && z() >= 3080 && z() <= 3095) {
                    await q.climb('mg down gt walk', () => q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))), /climb-down/i, () => lvl() === 0);
                    await q.walk('to yanille door out gt', [{ x: 2585, z: 3088, tol: 1 }]);
                    await q.step('open mg door out gt', () => {
                        const d = q.findLoc(l => /door/i.test(l.name ?? '') && l.x === 2584 && (l.z === 3087 || l.z === 3088));
                        return d ? q.opLoc(d, q.opIndex(d, /open/i)) : q.waitTicks(1);
                    }, () => x() <= 2584, 10, 4);
                }
                await q.walk('walk camelot gt prep', [{ x: 2655, z: 3283, tol: 3 }, { x: 2757, z: 3478, tol: 3 }]);
            },
        });
        }
        if (!(x() >= 2463 && x() <= 2468 && z() >= 3493 && z() <= 3498)) {
        await prayAt('seers altar pre gt', 2694, 3462);
        await q.walk('to seers bank gt prep', [{ x: 2724, z: 3493, tol: 2 }]);
        await unequipAll();
        await openBankChecked(q);
        await depositAllExcept(new Set([ID.coins, ID.law, ID.air, ID.water, ID.fire, ID.chaos, ID.death, ID.staffAir, 784, 794, 789, 790, 791, 792]));
        const gtAmu = bestAmulet();
        const haveBoltRunes = q.cnt(ID.death) >= 25 || q.cnt(ID.chaos) >= 35;
        await withdrawIds(q, [
            ...(haveBoltRunes && availBank(ID.staffAir) > 0 && !q.has(ID.staffAir) && !worn(ID.staffAir) ? [{ id: ID.staffAir, amount: 1 }] : []),
            ...(haveBoltRunes && availBank(ID.staffFire) > 0 ? [{ id: ID.staffFire, amount: 1 }] : []),
            ...(availBank(battlestaffId) > 0 ? [{ id: battlestaffId, amount: 1 }] : []),
            ...(availBank(ID.silverlight) > 0 && availBank(battlestaffId) === 0 ? [{ id: ID.silverlight, amount: 1 }] : []),
            ...(gtAmu ? [{ id: gtAmu, amount: 1 }] : []),
            ...(availBank(794) > 0 && !q.has(794) ? [{ id: 794, amount: 1 }] : []),
            ...(availBank(784) > 0 && !q.has(784) ? [{ id: 784, amount: 1 }] : []),
            ...[789, 790, 791, 792].filter(id => !q.has(id) && availBank(id) > 0).map(id => ({ id, amount: 1 })),
            { id: ID.barcrawlCard, amount: 1 },
            ...(findBankId(DUEL_RINGS) ? [{ id: findBankId(DUEL_RINGS)!, amount: 1 }] : []),
        ]);
        // Keep <=7 food so Grand Tree never hits Narnode's inv_freespace < 4 check (king_narnode.rs2:108)
        await withdrawFood(7);
        await closeBankChecked(q);
        await eatTo(68);
        const preferAirStaff = (worn(ID.staffAir) || q.has(ID.staffAir)) && q.cnt(ID.fire) >= 120 && (q.cnt(ID.death) >= 25 || q.cnt(ID.chaos) >= 35);
        const preferFireStaff = (worn(ID.staffFire) || q.has(ID.staffFire)) && q.cnt(ID.air) >= 100 && (q.cnt(ID.death) >= 25 || q.cnt(ID.chaos) >= 35);
        if (preferAirStaff) await wear(ID.staffAir);
        else if (preferFireStaff) await wear(ID.staffFire);
        else if (q.has(battlestaffId)) await wear(battlestaffId);
        else if (q.has(ID.staffFire)) await wear(ID.staffFire);
        if (gtAmu) await wear(gtAmu);
        }

        if (z() < 3385 || x() >= 2500) {
            await q.walk('to gnome gate gt res', [{ x: 2461, z: 3380, tol: 2 }]);
            for (let i = 0; i < 4 && z() < 3385; i++) {
                await q.guard('gnome gate in res');
                const g = q.findLoc(l => l.id === 190 || (/gate/i.test(l.name ?? '') && Math.abs(l.x - 2459) <= 3 && Math.abs(l.z - 3383) <= 1));
                if (!g) { await waitTicks(q.s, 1); continue; }
                await q.opLoc(g, 1);
                await q.waitUntil(() => z() >= 3385 || q.dialogOpen(), 10);
                if (q.dialogOpen()) await q.converse([/a bit busy/i], () => !q.dialogOpen(), 20);
                await q.waitUntil(() => z() >= 3385, 6);
            }
        }
        if (!(x() >= 2463 && x() <= 2468 && z() >= 3493 && z() <= 3498) && lvl() === 0) {
            await q.walk('to grand tree door res', [{ x: 2465, z: 3490, tol: 1 }]);
            await q.step('tree door gt res', () => {
                const d = q.findLoc(l => /tree door/i.test(l.name ?? '') && Math.abs(l.z - 3492) <= 1);
                return d ? q.opLoc(d, q.opIndex(d, /open/i)) : q.waitTicks(1);
            }, () => z() >= 3493, 10, 4);
        }

        // Ensure >= 4 free inventory slots before Narnode gives 4 twigs (deposit excess on Grand Tree L1 Bank if packed)
        if (q.inv().length > 22) {
            if (lvl() === 0) {
                await q.walk('to gt ladder free', [{ x: 2467, z: 3495, tol: 1 }]);
                await q.climb('gt ladder up free', () => q.findLoc(l => /ladder/i.test(l.name ?? '') && Math.abs(l.x - 2466) <= 1 && Math.abs(l.z - 3495) <= 1 && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => lvl() === 1);
            }
            await q.walk('to gt bank free slots', [{ x: 2448, z: 3482, tol: 2 }]);
            await openBankChecked(q);
            await depositAllExcept(new Set([
                ID.coins, ID.law, ...DUEL_RINGS, ID.barcrawlCard,
                784, 794, 789, 790, 791, 792,
                battlestaffId,
                ID.cake, ID.chocCake, ID.stew,
            ]));
            await closeBankChecked(q);
            await q.walk('to gt ladder free down', [{ x: 2467, z: 3495, tol: 1 }]);
            await q.climb('gt ladder down free', () => q.findLoc(l => /ladder/i.test(l.name ?? '') && Math.abs(l.x - 2466) <= 1 && Math.abs(l.z - 3495) <= 1 && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))), /climb-down/i, () => lvl() === 0);
        }

        await q.walk('to narnode gt', [{ x: 2467, z: 3495, tol: 2 }]);

        // Run The Grand Tree (+5 QP -> 73 QP!), falling back to melee Black Demon + GT_FROM=140 if out of runes
        let gtRes: { ok: boolean; detail: string };
        try {
            if ([789, 790, 791, 792].every(id => q.has(id))) {
                process.env.GT_FROM = '120';
            } else if (q.has(794)) {
                process.env.GT_FROM = '110';
            }
            gtRes = await runQuestGrandTree({
                session: q.s,
                cap: 6000,
                burst: true,
                food: FOOD_IDS,
                eatAt: 30,
                keepAlive: true,
            });
        } catch (gtErr) {
            if (!/out of runes/i.test(String(gtErr))) throw gtErr;
            console.log('WARN Grand Tree Black Demon out of runes; switching to Battlestaff/Staff melee + PFM');
            try {
                if (!pfmOn() && prayerPts() > 0) await setPfm(true);
                for (let t = 0; t < 400; t++) {
                    await q.guard('demon melee fallback');
                    if (q.dialogOpen()) { const d: any = q.s.sdk.getDialog(); if (!d.isWaiting) await q.s.sdk.sendClickDialog(0); }
                    if (!pfmOn() && prayerPts() > 0) await setPfm(true);
                    if (q.hp() <= Math.min(35, Math.max(4, skillLvl(q, 'Hitpoints') - 3))) {
                        const ed = q.inv().find((it: any) => FOOD_IDS.includes(it.id));
                        if (ed) { await q.s.direct({ type: 'useInventoryItem', slot: ed.slot, optionIndex: 1, reason: 'SDK' }); await waitTicks(q.s, 3); continue; }
                    }
                    const dm = q.npc(/^black demon$/i);
                    if (!dm) break;
                    await combatCastOrMelee(q, dm, {
                        hasRunes: () => false,
                        meleeWeapons: [battlestaffId, ID.staffFire, ID.silverlight],
                        nowTick: q.T(),
                    });
                    await waitTicks(q.s, 1);
                }
            } finally {
                await setPfm(false).catch(() => {});
            }
            process.env.GT_FROM = '140';
            try {
                gtRes = await runQuestGrandTree({
                    session: q.s,
                    cap: 4000,
                    burst: true,
                    food: FOOD_IDS,
                    eatAt: 30,
                    keepAlive: true,
                });
            } finally {
                delete process.env.GT_FROM;
            }
        } finally {
            delete process.env.GT_FROM;
        }
        if (!gtRes.ok || questStateOf(q, 'The Grand Tree') !== 'complete') {
            throw new Error(`The Grand Tree failed: ${gtRes.detail} state=${questStateOf(q, 'The Grand Tree')}`);
        }
        // Close any leftover Grand Tree quest modal & climb out of Grand Tree underground tunnel if still z > 9000
        await closeDlg();
        await q.s.direct({ type: 'closeModal', reason: 'SDK' }).catch(() => {});
        if (z() > 9000) {
            await q.walk('to gt tunnel ladder', [{ x: 2463, z: 9896, tol: 2 }]);
            await q.climb('gt tunnel exit', () => q.findLoc(l => /ladder/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => z() < 4000);
        }
        }

        // Grand Tree L1: Barcrawl #6 Blurberry (2480,3490,1) + Blurberry Barman + Heckel Funch + Hudo batch buys!
        await q.walk('to gt ladder up', [{ x: 2467, z: 3495, tol: 1 }]);
        await q.climb('gt ladder up 1', () => q.findLoc(l => /ladder/i.test(l.name ?? '') && Math.abs(l.x - 2466) <= 1 && Math.abs(l.z - 3495) <= 1 && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => lvl() === 1);

        await q.walk('to blurberry bc6', [{ x: 2480, z: 3490, tol: 2 }]);
        await stampBarcrawl('barcrawl blurberry', /^blurberry$/i, 2480, 3490);

        // Deposit combat/quest items at Grand Tree L1 Bank (2448,3482,1) so Gnome grocery buys have 27 free slots
        await q.walk('to grand tree l1 bank pre shop', [{ x: 2448, z: 3482, tol: 2 }]);
        await unequipAll();
        await openBankChecked(q);
        await depositAllExcept(new Set([ID.coins]));
        await closeBankChecked(q);

        // Buy Premade Blurberry Special (for Death Plateau in Sweep 8)
        await q.walk('to blurberry barman', [{ x: 2482, z: 3487, tol: 2 }]);
        await buyShopResilient(q, /^barman$/i, [
            { nameOrRe: /blurberry special/i, id: ID.blurberrySpecial, wantTotal: 1 },
        ]);

        // Heckel Funch: Vodka, Pineapple, Chocolate dust, Equa leaves
        await q.walk('to heckel funch', [{ x: 2493, z: 3488, tol: 2 }]);
        await buyShopResilient(q, /^heckel funch$/i, [
            { nameOrRe: 'Vodka', id: ID.vodka, wantTotal: 1 },
            { nameOrRe: 'Pineapple', id: ID.pineapple, wantTotal: 1 },
            { nameOrRe: 'Chocolate dust', id: ID.chocDust, wantTotal: 1 },
            { nameOrRe: 'Equa leaves', id: ID.equaLeaves, wantTotal: 2 },
        ]);

        // Hudo: 2x Onion, 2x Tomato (+ Potato/Cabbage backup for Chompy)
        await q.walk('to hudo groceries', [{ x: 2448, z: 3509, tol: 2 }]);
        await buyShopResilient(q, /^hudo$/i, [
            { nameOrRe: 'Onion', id: ID.onion, wantTotal: 2 },
            { nameOrRe: 'Tomato', id: ID.tomato, wantTotal: 2 },
            { nameOrRe: 'Potato', id: ID.potato, wantTotal: 1 },
            { nameOrRe: 'Cabbage', id: ID.cabbage, wantTotal: 1 },
        ]);

        // Bank at Grand Tree L1 Bank (2448,3482,1) -> grab 2x Toad's legs from Gnome Swamp (2409,3514) -> bank cleanly!
        await q.walk('to grand tree l1 bank', [{ x: 2448, z: 3482, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExcept(new Set([ID.coins]));
        await closeBankChecked(q);

        await q.walk('to gt ladder down', [{ x: 2467, z: 3495, tol: 1 }]);
        await q.climb('gt ladder down 0', () => q.findLoc(l => /ladder/i.test(l.name ?? '') && Math.abs(l.x - 2466) <= 1 && Math.abs(l.z - 3495) <= 1 && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))), /climb-down/i, () => lvl() === 0);
        await q.dash('gt tree door out inside', 2465, 3493, 0, 12);
        await q.step('gt tree door out', () => {
            const d = q.findLoc(l => /tree door/i.test(l.name ?? '') && Math.abs(l.z - 3492) <= 1);
            return d ? q.opLoc(d, q.opIndex(d, /open/i)) : q.waitTicks(1);
        }, () => z() <= 3491, 10, 4);

        // Pick 2x Swamp toad -> pull legs -> 2x Toad's legs (for Tamayu / Agility potions!)
        await q.walk('to gnome swamp toads', [{ x: 2410, z: 3512, tol: 3 }]);
        for (let t = 0; t < 40 && q.cnt(ID.toadsLegs) < 2; t++) {
            await q.guard('toads legs');
            if (q.has(ID.swampToad)) {
                const l0 = q.cnt(ID.toadsLegs);
                await q.s.direct({ type: 'useInventoryItem', slot: q.slot(ID.swampToad)!, optionIndex: 1, reason: 'SDK' });
                await q.waitUntil(() => q.cnt(ID.toadsLegs) > l0, 6);
                continue;
            }
            if (!(await pickupSafeGroundItem(q, s6Guard, [ID.swampToad], { maxDistance: 14, timeoutTicks: 8, extraAllowlist: S6_GROUND_SPAWNS }))) {
                await waitTicks(q.s, 1);
            }
        }
        if (q.cnt(ID.toadsLegs) < 2) throw new Error(`Missing Toad's legs: ${q.cnt(ID.toadsLegs)}/2`);

        // Also grab Priest gown top (426) in Varrock? We'll pass Varrock in Biohazard S7, OR deposit Toad's legs at Gnome Stronghold Bank (2445,3425,1) -> clean Sweep 6 exit!
        await q.walk('to gnome stronghold bank stairs', [{ x: 2445, z: 3433, tol: 2 }]);
        await q.climb('gnome bank stairs up', () => q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => lvl() === 1);
        await q.walk('to gnome stronghold bank', [{ x: 2445, z: 3425, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExcept(new Set([ID.coins, ...GAMES_NECKS, ...DUEL_RINGS, ID.goldRing]));
        const gn = !findAnyId(GAMES_NECKS) ? findBankId(GAMES_NECKS) : undefined;
        const drEnd = !findAnyId(DUEL_RINGS) ? findBankId(DUEL_RINGS) : undefined;
        await withdrawIds(q, [
            ...(gn ? [{ id: gn, amount: 1 }] : []),
            ...(drEnd ? [{ id: drEnd, amount: 1 }] : []),
            ...(q.has(ID.goldRing) || availBank(ID.goldRing) === 0 ? [] : [{ id: ID.goldRing, amount: 1 }]),
        ]);
        await closeBankChecked(q);

        logCheckpoint(q, SWEEP, tracker, {
            expectedQp: 73,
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
            ],
            expectedStarted: ['Lost City', 'Priest in Peril', 'Temple of Ikov', 'Biohazard'],
            expectedMinLevels: {
                Attack: 99, Smithing: 90, Strength: 83, Agility: 82, Fishing: 78,
                Crafting: 75, Hitpoints: 72, Mining: 65, Thieving: 64, Magic: 63,
                Woodcutting: 56, Cooking: 54, Prayer: 47, Firemaking: 31, Ranged: 30,
                Herblore: 28, Fletching: 12,
            },
        });

        await q.end(true, `Sweep 6 complete ticks=${q.T()}`);
    } catch (e) {
        recordDiscrepancy(SWEEP, 'Sweep 6 Execution Error', 'Clean completion', String(e), 'bug', q.T());
        await q.fail(String(e));
    } finally {
        offS6Guard();
    }
}

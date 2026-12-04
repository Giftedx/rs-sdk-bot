// Strict Ironman live run, quest sweep 11 (stage module for run-module.ts): its receipt passes at 128 quest points or
// more (stage-receipt.ts).

import type { RunnerContext, QuestCtx } from '../ironman-live-test/runner';
import {
    bestOwnedPickaxeId,
    buyShopResilient,
    craftSpareTeleportJewellery,
    createOwnKillLootGuard,
    createPrayerFlicker,
    ensureTransportWarchest,
    equipBestOwned,
    fastKillAndLoot,
    maybeTriggerWeaponSpecial,
    openNearestBank,
    pickupSafeGroundItem,
    rechargePrayerOptimal,
    safeEscapeCombat,
    safeTeleWithStaff,
    threeTickCutCycle,
} from './live-safety';
import { dropSlotsBurst } from '../../packages/workers/src/gather/knife-reset';
import { componentId } from '../../packages/core/src/logout';
import { waitTicks } from '../../packages/core/src/ticks';

const SWEEP = 11;

const ID = {
    coins: 995,
    shark: 385,
    swordfish: 373,
    lobster: 379,
    tuna: 361,
    salmon: 329,
    chocSlice: 1901,
    trout: 333,
    bread: 2309,
    cake: 1891,
    cake23: 1893,
    cakeSlice: 1895,
    // Runes
    air: 556,
    water: 555,
    earth: 557,
    fire: 554,
    cosmic: 564,
    nature: 561,
    law: 563,
    // Staves & Prayer
    staffAir: 1381,
    staffWater: 1383,
    staffFire: 1387,
    ppot4: 2434,
    ppot3: 139,
    ppot2: 141,
    ppot1: 143,
    // Jewellery craft
    chisel: 1755,
    necklaceMould: 1597,
    goldBar: 2357,
    uncutSapphire: 1623,
    sapphire: 1607,
    sapphireNecklace: 1656,
    // Gear
    excalibur: 35,
    dragonMace: 1434,
    dragonLong: 1305,
    dfs: 1540,
    blackHelm: 1165,
    blackBody: 1125,
    blackLegs: 1077,
    runePlatebody: 1127,
    runePlatelegs: 1079,
    climbingBoots: 3105,
    iceGloves: 1580,
    zamorakCape: 2414,
    amuletAcc: 1478,
    amuletStr: 1725,
    amuletPower: 1731,
    gamesNecklaces: [3853, 3855, 3857, 3859, 3861, 3863, 3865, 3867],
    // Troll Stronghold
    keyPrison: 3135,
    keyGodric: 3136,
    keyEadgar: 3137,
    lawTalisman: 1458,
    // Eadgar's Ruse
    pineapple: 2114,
    chunks: 2116,
    vodka: 2015,
    alco: 3270,
    parrot: 3266,
    logs: 1511,
    grain: 1947,
    chicken: 2138,
    tinderbox: 590,
    pestle: 233,
    vial: 229,
    vialWater: 227,
    ranarrWeed: 257,
    ranarrUnf: 99,
    thistle: 3262,
    dried: 3263,
    ground: 3264,
    potion: 3265,
    robe: 3267,
    fakeMan: 3268,
    storeKey: 3269,
    goutweed: 3261,
    burnt: 2146,
    // Troll Romance
    knife: 946,
    bronzeAxe: 1351,
    steelAxe: 1353,
    bronzePickaxe: 1265,
    ironOre: 440,
    ironBar: 2351,
    rope: 954,
    mapleLogs: 1517,
    swampTar: 1939,
    wax: 30,
    cakeTin: 1887,
    sled: 4083,
    sledWaxed: 4084,
    sledWax: 4085,
    flower: 4086,
};

const ALL_COMPLETED_BEFORE_S11 = [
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
    'Death Plateau', "Merlin's Crystal", 'Lost City', 'Holy Grail',
    'Jungle Potion', 'Shilo Village', 'Tai Bwo Wannai Trio', 'Dragon Slayer',
    'Scorpion Catcher', "Hero's Quest",
    'Digsite Quest', 'Family Crest', 'Underground Pass',
    'Priest in Peril', 'Nature Spirit', 'Shades of Mortton', 'In Search of the Myreque', 'Haunted Mine',
];

function bankCount(q: QuestCtx, id: number): number {
    const b = (q.st()?.bank?.items ?? []).find((x: any) => x.id === id);
    return b?.count ?? 0;
}

const ALL_FOOD_IDS = [
    ID.shark,
    ID.swordfish,
    ID.lobster,
    ID.tuna,
    ID.salmon,
    ID.trout,
    ID.cake,
    ID.cake23,
    ID.chocSlice,
    ID.bread,
    ID.cakeSlice,
];

const PREHEAL_FOOD_ORDER = [
    ID.chocSlice,
    ID.bread,
    ID.cakeSlice,
    ID.cake23,
    ID.trout,
    ID.salmon,
    ID.tuna,
    ID.lobster,
    ID.swordfish,
    ID.shark,
];

function pickBankFood(q: QuestCtx, wantCount: number): Array<{ id: number; amount: number }> {
    const out: Array<{ id: number; amount: number }> = [];
    let rem = wantCount;
    for (const id of ALL_FOOD_IDS) {
        if (rem <= 0) break;
        const avail = bankCount(q, id);
        if (avail <= 0) continue;
        const take = Math.min(rem, avail);
        out.push({ id, amount: take });
        rem -= take;
    }
    return out;
}

function findBankItem(q: QuestCtx, ids: number[]): number | undefined {
    for (const id of ids) {
        if (q.has(id) || bankCount(q, id) > 0) return id;
    }
    return undefined;
}

async function preHealAtBank(q: QuestCtx, h: RunnerContext['helpers'], keepSet: Set<number>): Promise<void> {
    const baseHp = q.s.sdk.getSkill('Hitpoints')?.baseLevel ?? 93;
    if (q.hp() >= baseHp - 8) return;
    const toTake: Array<{ id: number; amount: number }> = [];
    let rem = 6;
    for (const fid of PREHEAL_FOOD_ORDER) {
        if (rem <= 0) break;
        const avail = bankCount(q, fid);
        if (avail <= 0) continue;
        const amt = Math.min(rem, avail);
        toTake.push({ id: fid, amount: amt });
        rem -= amt;
    }
    if (toTake.length === 0) return;
    await h.withdrawIds(q, toTake);
    await h.closeBankChecked(q);
    while (q.hp() < baseHp - 4) {
        const food = q.inv().find((it: any) => PREHEAL_FOOD_ORDER.includes(it.id));
        if (!food) break;
        const hp0 = q.hp();
        await q.s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK preheal s11' });
        await q.waitUntil(() => q.hp() > hp0 || !q.has(food.id), 4);
        await waitTicks(q.s, 2);
    }
    await h.openBankChecked(q);
    await h.depositAllExceptIds(q, keepSet);
}

async function rechargePrayerNearestVarrockOrMonastery(q: QuestCtx, minPts = 60): Promise<void> {
    const base = q.s.sdk.getSkill('Prayer')?.baseLevel ?? 83;
    await rechargePrayerOptimal(q, {
        minMissing: Math.max(1, base - minPts + 1),
        fallbackAltar: { id: 409, x: 3052, z: 3488, standX: 3052, standZ: 3489 },
    });
}

async function drinkPpotIfLow(q: QuestCtx, minPts = 22): Promise<void> {
    const pts = () => (q.st()?.prayers as any)?.prayerPoints ?? 0;
    if (pts() >= minPts) return;
    for (const id of [ID.ppot1, ID.ppot2, ID.ppot3, ID.ppot4]) {
        const it = q.inv().find((x: any) => x.id === id);
        if (!it) continue;
        const p0 = pts();
        await q.s.direct({ type: 'useInventoryItem', slot: it.slot, optionIndex: 1, reason: 'SDK drink ppot s11' });
        await q.waitUntil(() => pts() > p0, 4);
        break;
    }
}

async function teleWithStaff(
    q: QuestCtx,
    _h: RunnerContext['helpers'],
    label: string,
    comp: string,
    x: number,
    z: number,
): Promise<void> {
    const worn = (id: number) => (q.st()?.equipment ?? []).some((e: any) => e?.id === id);
    let useComp = comp;
    let tx = x;
    let tz = z;
    if (comp === 'magic:varrock_teleport' && (q.cnt(ID.fire) < 1 && !worn(ID.staffFire) && !q.has(ID.staffFire))) {
        if ((worn(ID.staffAir) || q.has(ID.staffAir) || q.cnt(ID.air) >= 3) && (worn(ID.staffWater) || q.has(ID.staffWater) || q.cnt(ID.water) >= 1) && q.cnt(ID.law) >= 1) {
            useComp = 'magic:falador_teleport';
            tx = 2965;
            tz = 3378;
        }
    }
    await safeTeleWithStaff(q, label, useComp, tx, tz);
    await equipBestOwned(q, [ID.dragonLong, ID.dragonMace, ID.excalibur]);
}

export async function run(ctx: RunnerContext): Promise<void> {
    const h = ctx.helpers;
    const s = await ctx.openBot(ctx.account);

    const sweepTracker = {
        peakSlots: 0,
        minHp: 99,
        minPrayer: 99,
        sample() {
            const invLen = s.sdk.getState()?.inventory?.length ?? 0;
            if (invLen > sweepTracker.peakSlots) sweepTracker.peakSlots = invLen;
            const hp = s.sdk.getSkill('Hitpoints')?.level ?? 0;
            if (hp > 0 && hp < sweepTracker.minHp) sweepTracker.minHp = hp;
            const pr = s.sdk.getSkill('Prayer')?.level ?? 0;
            if (pr < sweepTracker.minPrayer) sweepTracker.minPrayer = pr;
        },
    };
    const offSweepTrack = s.onTick(() => sweepTracker.sample());

    try {
        // =====================================================================
        // LEG 1: TROLL STRONGHOLD (124 -> 125 QP)
        // =====================================================================
        {
            const q = await ctx.openQuest({
                session: s,
                cap: 5000,
                eatAt: 42,
                food: ALL_FOOD_IDS,
                lumbridgeOk: true,
                burst: true,
            });
            try {
                if (h.questStateOf(q, 'Troll Stronghold') === 'complete') {
                    await q.end(true, 'Troll Stronghold already complete');
                } else {
                    const craftGamesNecklaces = async (): Promise<void> => {
                        while (q.has(ID.uncutSapphire) && q.has(ID.chisel)) {
                            const u0 = q.cnt(ID.uncutSapphire);
                            await q.step('cut sapphire gn s11', () => q.useOnItem(ID.chisel, ID.uncutSapphire), () => q.cnt(ID.uncutSapphire) < u0, 8, 3);
                        }
                        if (!q.has(ID.sapphire) || !q.has(ID.goldBar)) return;
                        if (q.cheb(2974, 3369) > 120) {
                            await q.walk('to barb falador road s11', [{ x: 3080, z: 3420, tol: 6 }, { x: 2965, z: 3395, tol: 5 }, { x: 2974, z: 3369, tol: 2 }]);
                        } else {
                            await q.walk('to fally furnace gn s11', [{ x: 2974, z: 3369, tol: 2 }]);
                        }
                        const fFur = () => q.findLoc(l => /furnace/i.test(l.name ?? '')) ?? { id: 2781, x: 2975, z: 3368 };
                        while (q.has(ID.goldBar) && q.has(ID.sapphire)) {
                            const s0 = q.cnt(ID.sapphireNecklace);
                            await q.step('craft sapph neck s11', async () => {
                                const f = fFur();
                                await q.useOnLoc(ID.goldBar, f);
                                await q.waitUntil(() => q.cheb(f.x, f.z) <= 3, 15);
                                await waitTicks(q.s, 2);
                                return q.s.direct({ type: 'clickComponentWithOption', componentId: 4239, optionIndex: 1, slot: 1, reason: 'SDK' });
                            }, () => q.cnt(ID.sapphireNecklace) > s0, 12, 4);
                        }
                        await q.s.direct({ type: 'closeModal', reason: 'SDK' }).catch(() => {});
                        if (q.has(ID.staffWater)) await h.equipById(q, ID.staffWater);
                        const hasWaterForEnchant = () => q.st()?.equipment?.some((e: any) => e?.id === ID.staffWater) || q.cnt(ID.water) >= 1;
                        while (q.has(ID.sapphireNecklace) && q.cnt(ID.cosmic) >= 1 && hasWaterForEnchant()) {
                            const g0 = q.cnt(3853);
                            await q.step('enchant games neck s11', () => {
                                const sn = q.inv().find((i: any) => i.id === ID.sapphireNecklace);
                                return sn ? q.s.direct({ type: 'spellOnItem', slot: sn.slot, spellComponent: componentId('magic:enchant_lvl1'), reason: 'SDK' }) : q.waitTicks(1);
                            }, () => q.cnt(3853) > g0, 10, 4);
                            await waitTicks(q.s, 2);
                        }
                        const staffEq = q.s.sdk.getEquipment().find((e: any) => e.id === ID.staffWater);
                        if (staffEq) {
                            await q.s.bot.unequipItem(staffEq);
                            await waitTicks(q.s, 1);
                        }
                    };

                    const alreadyCarryingGnMats =
                        q.has(ID.goldBar) &&
                        (q.has(ID.sapphire) || q.has(ID.uncutSapphire)) &&
                        q.has(ID.necklaceMould) &&
                        q.cnt(ID.cosmic) >= 1;
                    if (alreadyCarryingGnMats) {
                        await craftGamesNecklaces();
                    }

                    const bankTarget = q.cheb(2946, 3368) < q.cheb(3253, 3420)
                        ? { x: 2946, z: 3368, tol: 2 }
                        : { x: 3253, z: 3420, tol: 2 };
                    await q.walk('to bank start s11', [bankTarget]);
                    await h.openBankChecked(q);
                    await h.depositAllExceptIds(q, new Set([ID.coins]));
                    await preHealAtBank(q, h, new Set([ID.coins]));

                    const needGn = !findBankItem(q, ID.gamesNecklaces);
                    const needRanarrUnf = bankCount(q, ID.ranarrUnf) < 1 && bankCount(q, ID.vial) >= 1 && bankCount(q, ID.ranarrWeed) >= 1;
                    if (needGn || needRanarrUnf) {
                        const gnQty = Math.min(2, bankCount(q, ID.goldBar), bankCount(q, ID.uncutSapphire), bankCount(q, ID.cosmic));
                        const craftPack: Array<{ id: number; amount: number }> = [];
                        if (needGn && gnQty >= 1 && bankCount(q, ID.chisel) > 0 && bankCount(q, ID.necklaceMould) > 0 && bankCount(q, ID.staffWater) > 0) {
                            craftPack.push(
                                { id: ID.chisel, amount: 1 },
                                { id: ID.necklaceMould, amount: 1 },
                                { id: ID.goldBar, amount: gnQty },
                                { id: ID.uncutSapphire, amount: gnQty },
                                { id: ID.cosmic, amount: gnQty },
                                { id: ID.staffWater, amount: 1 },
                            );
                        }
                        if (needRanarrUnf) {
                            craftPack.push({ id: ID.vial, amount: 1 }, { id: ID.ranarrWeed, amount: 1 });
                        }
                        if (craftPack.length > 0) {
                            await h.withdrawIds(q, craftPack);
                        }
                        await h.closeBankChecked(q);

                        if (q.has(ID.vial) && q.has(ID.ranarrWeed)) {
                            await q.walk('to varrock fountain s11', [{ x: 3237, z: 3434, tol: 2 }]);
                            await q.step('fill vial varrock s11', () => q.useOnLoc(ID.vial, q.findLoc(l => l.id === 879 || /fountain/i.test(l.name ?? '')) ?? { id: 879, x: 3238, z: 3434 }), () => q.has(ID.vialWater), 10, 3);
                            if (q.has(ID.vialWater) && q.has(ID.ranarrWeed)) {
                                await q.step('mix ranarr unf s11', () => q.useOnItem(ID.ranarrWeed, ID.vialWater), () => q.has(ID.ranarrUnf), 8, 3);
                            }
                        }
                        if (needGn && q.has(ID.goldBar) && (q.has(ID.uncutSapphire) || q.has(ID.sapphire))) {
                            await craftGamesNecklaces();
                        }

                        await openNearestBank(q, 'to bank post prep s11', {
                            keepIds: new Set([ID.coins, ID.fire, ID.air, ID.water, ID.earth]),
                        });
                    }

                    const bestBody1 = bankCount(q, ID.runePlatebody) > 0 ? ID.runePlatebody : ID.blackBody;
                    const bestLegs1 = bankCount(q, ID.runePlatelegs) > 0 ? ID.runePlatelegs : ID.blackLegs;
                    const bestWep1 = bankCount(q, ID.dragonLong) > 0 ? ID.dragonLong : bankCount(q, ID.dragonMace) > 0 ? ID.dragonMace : ID.excalibur;
                    const bestAmu1 = bankCount(q, ID.amuletPower) > 0 ? ID.amuletPower : bankCount(q, ID.amuletStr) > 0 ? ID.amuletStr : ID.amuletAcc;
                    for (const gid of [ID.blackHelm, bestBody1, bestLegs1, ID.dfs, bestWep1, ID.climbingBoots, ID.iceGloves, ID.zamorakCape, bestAmu1]) {
                        if (!q.s.sdk.getEquipment().some((e: any) => e.id === gid) && bankCount(q, gid) > 0) {
                            await h.withdrawIds(q, [{ id: gid, amount: 1 }]);
                        }
                    }
                    if (!q.s.sdk.getEquipment().some((e: any) => e.id === ID.climbingBoots) && bankCount(q, ID.climbingBoots) === 0) {
                        h.recordDiscrepancy(
                            SWEEP,
                            'Troll Stronghold Climbing Boots',
                            'Climbing boots carried over from Death Plateau (S8)',
                            'Climbing boots missing from S8->S11 bank — buying from Tenzing (12 gp) on way up',
                            'bug',
                            q.T(),
                        );
                    }
                    if (!findBankItem(q, ID.gamesNecklaces) || bankCount(q, ID.law) < 20) {
                        await ensureTransportWarchest(q, {
                            minCoins: 40_000,
                            targetCoins: 85_000,
                            minLaw: h.skillLvl(q, 'Magic') >= 66 ? 50 : 0,
                            targetLaw: 300,
                            ensureStaves: true,
                            reopenBank: true,
                        });
                        await craftSpareTeleportJewellery(q, {
                            targetDuelRings: 4,
                            targetGamesNecks: 3,
                            reserveGoldBars: findBankItem(q, ID.gamesNecklaces) ? 6 : 0,
                        });
                        if (!q.st()?.bank?.isOpen) await h.openBankChecked(q);
                    }
                    const gn = findBankItem(q, ID.gamesNecklaces);
                    if (!gn) await q.fail('Missing Games necklace in bank');
                    const tsSharks = bankCount(q, ID.shark);
                    const tsFood = pickBankFood(q, 11);
                    if (tsSharks < 8) {
                        h.recordDiscrepancy(
                            SWEEP,
                            'Troll Stronghold Shark Stock',
                            '8x Shark available after S9-S10',
                            `Bank holds ${tsSharks} Shark after S9-S10 — taking ${tsFood.map(f => `${f.id}x${f.amount}`).join(', ')}`,
                            'detail',
                            q.T(),
                        );
                    }
                    const ppotId1 = findBankItem(q, [ID.ppot4, ID.ppot3, ID.ppot2, ID.ppot1]);
                    await h.withdrawIds(q, [
                        { id: gn!, amount: 1 },
                        ...(bankCount(q, ID.staffAir) > 0 && !q.s.sdk.getEquipment().some((e: any) => e.id === ID.staffAir) ? [{ id: ID.staffAir, amount: 1 }] : []),
                        ...(ppotId1 && !q.has(ppotId1) ? [{ id: ppotId1, amount: 1 }] : []),
                        { id: ID.law, amount: Math.min(4, q.cnt(ID.law) + bankCount(q, ID.law)) },
                        { id: ID.water, amount: Math.min(5, q.cnt(ID.water) + bankCount(q, ID.water)) },
                        { id: ID.air, amount: Math.min(15, q.cnt(ID.air) + bankCount(q, ID.air)) },
                        { id: ID.fire, amount: Math.min(10, q.cnt(ID.fire) + bankCount(q, ID.fire)) },
                        ...tsFood,
                    ]);
                    await h.closeBankChecked(q);
                    await equipBestOwned(q, [ID.dragonLong, ID.dragonMace, ID.excalibur]);
                    await equipBestOwned(q, [ID.runePlatebody, ID.blackBody]);
                    await equipBestOwned(q, [ID.runePlatelegs, ID.blackLegs]);
                    await equipBestOwned(q, [ID.amuletPower, ID.amuletStr, ID.amuletAcc]);
                    for (const gid of [ID.blackHelm, bestBody1, bestLegs1, ID.dfs, bestWep1, ID.climbingBoots, ID.iceGloves, ID.zamorakCape, bestAmu1]) {
                        if (q.has(gid)) await h.equipById(q, gid);
                    }

                    await rechargePrayerNearestVarrockOrMonastery(q);
                    await rubGamesNecklaceToBurthorpe(q, gn!);
                    await q.walk('to denulth', [{ x: 2896, z: 3532, tol: 2 }]);

                    // Guide line 359 says -> Denulth at end, whereas death_smithy.rs2:1-8 completes with Dunstan!
                    h.recordDiscrepancy(
                        SWEEP,
                        'Troll Stronghold Turn-in NPC',
                        'free BOTH Godric and Eadgar -> Denulth (+1 QP, Law talisman)',
                        'Quest completes with Dunstan (2919,3574) per death_smithy.rs2:1-8, not Denulth',
                        'detail',
                        q.T(),
                    );

                    await runTrollStronghold(q);

                    await teleWithStaff(q, h, 'varrock tele post troll', 'magic:varrock_teleport', 3212, 3424);
                    await q.walk('to post troll bank', [q.cheb(2946, 3368) < q.cheb(3253, 3420) ? { x: 2946, z: 3368, tol: 2 } : { x: 3253, z: 3420, tol: 2 }]);
                    await h.openBankChecked(q);
                    await h.depositAllExceptIds(q, new Set([ID.coins]));
                    await h.closeBankChecked(q);

                    await q.end(h.questStateOf(q, 'Troll Stronghold') === 'complete', 'Troll Stronghold complete');
                }
            } catch (e) {
                await safeEscapeCombat(q.s).catch(() => {});
                h.recordDiscrepancy(SWEEP, 'Troll Stronghold', 'Clean completion + Eadgar freed', String(e), 'bug', q.T());
                throw e;
            }
        }

        // =====================================================================
        // LEG 2: EADGAR'S RUSE (125 -> 126 QP, Herblore -> 86, Trollheim Tele)
        // =====================================================================
        {
            const q = await ctx.openQuest({
                session: s,
                cap: 8000,
                eatAt: 42,
                food: ALL_FOOD_IDS,
                reservedFood: { [ID.vodka]: 1, [ID.chunks]: 1, [ID.pineapple]: 1 },
                lumbridgeOk: true,
                burst: true,
            });
            try {
                if (h.questStateOf(q, "Eadgar's Ruse") === 'complete') {
                    await q.end(true, "Eadgar's Ruse already complete");
                } else {
                    const useArdyBank = q.cheb(2655, 3283) <= 80;
                    const useFaladorBank = !useArdyBank && q.cheb(2946, 3368) < q.cheb(3253, 3420);
                    const startBank = useArdyBank
                        ? { x: 2655, z: 3283, tol: 2 }
                        : useFaladorBank
                            ? { x: 2946, z: 3368, tol: 2 }
                            : { x: 3253, z: 3420, tol: 2 };
                    await q.walk('to bank start eadgar s11', [startBank]);
                    await h.openBankChecked(q);
                    await h.depositAllExceptIds(q, new Set([ID.coins]));
                    await preHealAtBank(q, h, new Set([ID.coins]));

                    // Check items: Vodka, Pineapple/chunks, Ranarr(unf), Pestle, Logs x2, Tinderbox, Grain x10, Raw chicken x5
                    const resumeEadgarStep4 =
                        h.questStateOf(q, "Eadgar's Ruse") === 'started' &&
                        (q.has(ID.ground) || bankCount(q, ID.ground) > 0) &&
                        !q.has(ID.parrot) &&
                        bankCount(q, ID.parrot) === 0;
                    const hasChunks = resumeEadgarStep4 || bankCount(q, ID.chunks) > 0;
                    const hasWholePineapple = !resumeEadgarStep4 && bankCount(q, ID.pineapple) > 0;
                    const hasVodka = resumeEadgarStep4 || bankCount(q, ID.vodka) > 0;
                    const hasGrain = bankCount(q, ID.grain) >= 10;
                    const hasChicken = bankCount(q, ID.chicken) >= 5;

                    if (!resumeEadgarStep4 && (!hasGrain || !hasChicken || (!hasChunks && hasWholePineapple))) {
                        h.recordDiscrepancy(
                            SWEEP,
                            "Eadgar's Ruse Entry Supplies",
                            'Pineapple chunks, 10x Grain, 5x Raw chicken ready at entry',
                            `Bank state: chunks=${hasChunks}, wholePineapple=${hasWholePineapple}, grain=${bankCount(q, ID.grain)}, chicken=${bankCount(q, ID.chicken)}`,
                            'detail',
                            q.T(),
                        );
                    }

                    const wPrep: Array<{ id: number; amount: number }> = [
                        ...(!resumeEadgarStep4 ? [{ id: ID.knife, amount: 1 }] : []),
                        ...(bankCount(q, ID.staffAir) > 0 && !q.s.sdk.getEquipment().some((e: any) => e.id === ID.staffAir) ? [{ id: ID.staffAir, amount: 1 }] : []),
                        { id: ID.law, amount: Math.min(10, q.cnt(ID.law) + bankCount(q, ID.law)) },
                        { id: ID.air, amount: Math.min(50, q.cnt(ID.air) + bankCount(q, ID.air)) },
                        { id: ID.water, amount: Math.min(18, q.cnt(ID.water) + bankCount(q, ID.water)) },
                        { id: ID.earth, amount: Math.min(15, q.cnt(ID.earth) + bankCount(q, ID.earth)) },
                        { id: ID.fire, amount: Math.min(20, q.cnt(ID.fire) + bankCount(q, ID.fire)) },
                    ];
                    if (!resumeEadgarStep4) {
                        if (hasChunks) wPrep.push({ id: ID.chunks, amount: 1 });
                        else if (hasWholePineapple) wPrep.push({ id: ID.pineapple, amount: 1 });
                        if (hasVodka) wPrep.push({ id: ID.vodka, amount: 1 });
                    }
                    if (hasGrain) wPrep.push({ id: ID.grain, amount: 10 });
                    if (hasChicken) wPrep.push({ id: ID.chicken, amount: 5 });
                    await h.withdrawIds(q, wPrep);
                    await h.closeBankChecked(q);

                    // Dice Pineapple -> Pineapple chunks if we had whole Pineapple
                    if (!resumeEadgarStep4 && !q.has(ID.chunks) && q.has(ID.pineapple)) {
                        await q.step('dice pineapple', () => q.useOnItem(ID.knife, ID.pineapple), () => q.dialogOpen() || q.has(ID.chunks), 8, 3);
                        await q.converse([/dice/i], () => q.has(ID.chunks) && !q.dialogOpen(), 15);
                    }
                    // Buy Vodka/Pineapple at Gnome Stronghold if missing (via Spirit Tree NE Varrock)
                    if (!resumeEadgarStep4 && (!q.has(ID.vodka) || !q.has(ID.chunks))) {
                        await q.walk('to varrock spirit tree', [{ x: 3180, z: 3507, tol: 2 }]);
                        await q.step('spirit tree gnome', () => {
                            const st = q.findLoc(l => /spirit tree/i.test(l.name ?? ''));
                            return st ? q.opLoc(st, q.opIndex(st, /talk|travel/i)) : q.waitTicks(1);
                        }, () => q.dialogOpen(), 12, 4);
                        await q.converse([/where can i go/i, /gnome stronghold/i], () => (q.pos()?.worldX ?? 3200) < 2600 && !q.dialogOpen(), 40);
                        await q.walk('to heckel funch', [{ x: 2491, z: 3488, tol: 2 }]);
                        await q.climb('grand tree stairs up 1', () => q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => q.lvl() === 1);
                        await buyShopResilient(q, /^heckel funch$/i, [
                            ...(!q.has(ID.vodka) ? [{ nameOrRe: /^vodka$/i, id: ID.vodka, wantTotal: 1, stackable: false }] : []),
                            ...(!q.has(ID.chunks) ? [{ nameOrRe: /^pineapple$/i, id: ID.pineapple, wantTotal: 1, stackable: false }] : []),
                        ]);
                        if (!q.has(ID.chunks) && q.has(ID.pineapple)) {
                            await q.step('dice pineapple 2', () => q.useOnItem(ID.knife, ID.pineapple), () => q.dialogOpen() || q.has(ID.chunks), 8, 3);
                            await q.converse([/dice/i], () => q.has(ID.chunks) && !q.dialogOpen(), 15);
                        }
                        await teleWithStaff(q, h, 'lumbridge tele eadgar prep', 'magic:lumbridge_teleport', 3221, 3218);
                    }

                    // Gather 5x Raw chicken & 10x Grain cleanly:
                    // When grain >= 10 (only chickens needed), use Falador South Farm (3017,3288) via 1t Falador tele or short walk!
                    if (q.cnt(ID.chicken) < 5) {
                        const needGrainWalk = q.cnt(ID.grain) < 10;
                        if (!needGrainWalk && q.cheb(3230, 3296) > 80) {
                            if (q.cheb(2946, 3368) > 100) {
                                await teleWithStaff(q, h, 'falador tele farm chickens s11', 'magic:falador_teleport', 2965, 3378);
                            }
                            await q.walk('to falador chicken farm door s11', [
                                { x: 3008, z: 3320, tol: 4 },
                                { x: 3021, z: 3293, tol: 1 },
                            ]);
                            await q.openDoor('falador farm door s11', 3020, 3293);
                            await q.walk('to falador chickens s11', [{ x: 3017, z: 3288, tol: 2 }]);
                            const falChkGuard = createOwnKillLootGuard();
                            await fastKillAndLoot(q, {
                                label: 'falador-chickens',
                                guard: falChkGuard,
                                npcFilter: n => /^chicken$/i.test(n.name ?? ''),
                                lootIds: [ID.chicken],
                                done: () => q.cnt(ID.chicken) >= 5,
                                recenter: { x: 3017, z: 3288, radius: 4 },
                                maxLootDist: 8,
                                maxTicks: 250,
                            });
                            if (q.cnt(ID.chicken) >= 5) {
                                await q.walk('to falador chicken door out s11', [{ x: 3019, z: 3293, tol: 1 }]);
                                await q.openDoor('falador farm door out s11', 3020, 3293);
                            }
                        }
                        if (q.cnt(ID.chicken) < 5) {
                            if (!q.near(3221, 3218, 80)) {
                                if (q.cheb(3253, 3420) <= 60) {
                                    await q.walk('walk to lumbridge chickens s11', [{ x: 3237, z: 3295, tol: 2 }]);
                                } else {
                                    await teleWithStaff(q, h, 'lumbridge tele chicken s11', 'magic:lumbridge_teleport', 3221, 3218);
                                }
                            }
                            await q.walk('to chicken gate', [{ x: 3237, z: 3295, tol: 1 }]);
                            await q.openDoor('chicken gate', 3237, 3295);
                            await q.walk('to lumbridge chickens', [{ x: 3230, z: 3296, tol: 3 }]);
                            const chkGuard = createOwnKillLootGuard();
                            await fastKillAndLoot(q, {
                                label: 'lumbridge-chickens',
                                guard: chkGuard,
                                npcFilter: n => /^chicken$/i.test(n.name ?? ''),
                                lootIds: [ID.chicken],
                                done: () => q.cnt(ID.chicken) >= 5,
                                recenter: { x: 3230, z: 3296, radius: 5 },
                                maxLootDist: 8,
                                maxTicks: 250,
                            });
                            if (q.cnt(ID.chicken) < 5) await q.fail(`Failed gathering Raw chicken (${q.cnt(ID.chicken)}/5)`);
                            await q.walk('to chicken gate out', [{ x: 3236, z: 3295, tol: 1 }]);
                            await q.openDoor('chicken gate out', 3237, 3295);
                        }
                    }
                    if (q.cnt(ID.grain) < 10) {
                        if (!q.near(3161, 3290, 90)) {
                            await teleWithStaff(q, h, 'lumbridge tele grain s11', 'magic:lumbridge_teleport', 3221, 3218);
                        }
                        await q.walk('to wheat gate', [{ x: 3161, z: 3290, tol: 1 }]);
                        await q.openDoor('wheat gate', 3161, 3291);
                        await q.walk('to wheat field', [{ x: 3159, z: 3299, tol: 3 }]);
                        for (let i = 0; i < 40 && q.cnt(ID.grain) < 10; i++) {
                            await q.guard('pick grain');
                            const w = q.findLoc(l => /^wheat$/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /pick/i.test(o.text)));
                            if (w) {
                                const g0 = q.cnt(ID.grain);
                                const pickOp = q.opIndex(w, /pick/i) || 1;
                                await q.s.direct({ type: 'interactLoc', x: w.x, z: w.z, locId: w.id, optionIndex: pickOp, reason: 'SDK fast grain' });
                                await q.waitUntil(() => q.cnt(ID.grain) > g0, 5);
                            } else {
                                await waitTicks(q.s, 1);
                            }
                        }
                    }

                    // Return to Varrock/Falador bank -> deposit Grain/Chicken (picked up later at Falador West Bank) and pack Eadgar kit
                    if (q.cheb(3253, 3420) > 160 && q.cheb(2946, 3368) > 110) {
                        await teleWithStaff(q, h, 'falador tele eadgar pack', 'magic:falador_teleport', 2965, 3378);
                    }
                    const packBank = q.cheb(2946, 3368) < q.cheb(3253, 3420) ? { x: 2946, z: 3368, tol: 2 } : { x: 3253, z: 3420, tol: 2 };
                    await q.walk('to bank eadgar pack', [packBank]);
                    await h.openBankChecked(q);
                    const keepEadgar = new Set([ID.coins, ID.vodka, ID.chunks, ID.law, ID.air, ID.water, ID.earth, ID.fire, ID.staffAir]);
                    await h.depositAllExceptIds(q, keepEadgar);

                    // Ensure Logs >= 2 (1 Parroty Pete + 1 Falador West Bank -> Eadgar)
                    const needLogs = Math.max(0, 2 - bankCount(q, ID.logs));
                    if (needLogs > 0) {
                        await h.withdrawIds(q, [
                            { id: bankCount(q, ID.steelAxe) > 0 ? ID.steelAxe : ID.bronzeAxe, amount: 1 },
                            ...(bankCount(q, ID.knife) > 0 && bankCount(q, ID.logs) > 0 ? [{ id: ID.knife, amount: 1 }, { id: ID.logs, amount: 1 }] : []),
                        ]);
                        await h.closeBankChecked(q);
                        await q.walk('to trees s11', [q.cheb(2946, 3368) < q.cheb(3253, 3420) ? { x: 2965, z: 3405, tol: 3 } : { x: 3246, z: 3440, tol: 3 }]);
                        const targetLogs = q.cnt(ID.logs) + needLogs;
                        for (let i = 0; i < 25 && q.cnt(ID.logs) < targetLogs; i++) {
                            const tr = q.findLoc(l => /^tree$/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /chop/i.test(o.text)));
                            if (tr) {
                                const c0 = q.cnt(ID.logs);
                                const chopOp = q.opIndex(tr, /chop/i) || 1;
                                const px = q.pos()?.worldX ?? 0;
                                const pz = q.pos()?.worldZ ?? 0;
                                if (q.has(ID.knife) && q.has(ID.logs) && Math.max(Math.abs(px - tr.x), Math.abs(pz - tr.z)) <= 1) {
                                    await threeTickCutCycle(q, {
                                        family: 'delayed',
                                        interact: () => q.s.direct({ type: 'interactLoc', x: tr.x, z: tr.z, locId: tr.id, optionIndex: chopOp, reason: 'SDK 3t logs s11' }),
                                    });
                                } else {
                                    await q.s.direct({ type: 'interactLoc', x: tr.x, z: tr.z, locId: tr.id, optionIndex: chopOp, reason: 'SDK fast logs s11' });
                                    await q.waitUntil(() => q.cnt(ID.logs) > c0, 12);
                                }
                            } else {
                                await waitTicks(q.s, 1);
                            }
                        }
                        await q.walk('to bank after logs s11', [q.cheb(2946, 3368) < q.cheb(3253, 3420) ? { x: 2946, z: 3368, tol: 2 } : { x: 3253, z: 3420, tol: 2 }]);
                        await h.openBankChecked(q);
                        await h.depositAllExceptIds(q, keepEadgar);
                    }

                    // Ensure Ranarr potion (unf) (99) is in bank (prefer banked Vial (229) + nearest fountain before druids/shop)
                    if (bankCount(q, ID.ranarrUnf) < 1) {
                        h.recordDiscrepancy(
                            SWEEP,
                            "Eadgar's Ruse Ranarr (unf)",
                            '1x Ranarr potion (unf) ready in bank',
                            `Bank holds ${bankCount(q, ID.ranarrUnf)} ranarr(unf) & ${bankCount(q, ID.ranarrWeed)} ranarr weed — preparing live`,
                            'bug',
                            q.T(),
                        );
                        if (bankCount(q, ID.ranarrWeed) < 1) {
                            for (const gid of [ID.blackHelm, ID.blackBody, ID.blackLegs, ID.dfs, ID.excalibur, ID.climbingBoots, ID.iceGloves, ID.zamorakCape, ID.amuletAcc]) {
                                if (!q.s.sdk.getEquipment().some((e: any) => e.id === gid) && bankCount(q, gid) > 0) {
                                    await h.withdrawIds(q, [{ id: gid, amount: 1 }]);
                                }
                            }
                            await h.withdrawIds(q, [
                                { id: ID.law, amount: Math.min(8, bankCount(q, ID.law)) },
                                { id: ID.air, amount: Math.min(30, bankCount(q, ID.air)) },
                                { id: ID.water, amount: Math.min(10, bankCount(q, ID.water)) },
                                { id: ID.fire, amount: Math.min(15, bankCount(q, ID.fire)) },
                                ...pickBankFood(q, 4),
                            ]);
                            await h.closeBankChecked(q);
                            for (const gid of [ID.blackHelm, ID.blackBody, ID.blackLegs, ID.dfs, ID.excalibur, ID.climbingBoots, ID.iceGloves, ID.zamorakCape, ID.amuletAcc]) {
                                if (q.has(gid)) await h.equipById(q, gid);
                            }
                            await teleWithStaff(q, h, 'falador tele druids s11', 'magic:falador_teleport', 2965, 3378);
                            await q.walk('to taverley ladder s11', [{ x: 2885, z: 3398, tol: 1 }]);
                            for (let i = 0; i < 6 && (q.pos()?.worldZ ?? 0) < 9000; i++) {
                                const st = q.findLoc(l => l.id === 1759 || (/ladder/i.test(l.name ?? '') && Math.abs(l.x - 2884) <= 2 && Math.abs(l.z - 3397) <= 2));
                                if (st) await q.opLoc(st, 1);
                                await q.waitUntil(() => (q.pos()?.worldZ ?? 0) > 9000, 8);
                            }
                            await q.walk('to taverley chaos druids s11', [
                                { x: 2886, z: 9817, tol: 2 },
                                { x: 2889, z: 9831, tol: 2 },
                                { x: 2910, z: 9830, tol: 2 },
                                { x: 2933, z: 9849, tol: 2 },
                            ]);
                            const UNID_HERBS = new Set([199, 201, 203, 205, 207, 209, 211, 213, 215, 217, 219, 2485, 3049, 3051]);
                            const JUNK_HERBS = new Set([249, 251, 253, 255, 259, 261, 263, 265, 267, 269, 2481, 2998, 3000]);
                            const druidGuard = createOwnKillLootGuard();
                            const druidWant = [...UNID_HERBS, ID.ranarrWeed, ID.vialWater, ID.law];
                            const druidStack = new Set([ID.law]);
                            await fastKillAndLoot(q, {
                                label: 'farm-ranarr-s11',
                                guard: druidGuard,
                                npcFilter: n => /^chaos druid$/i.test(n.name ?? '') && n.x >= 2925 && n.z >= 9840,
                                lootIds: druidWant,
                                stackableIds: druidStack,
                                done: () => q.cnt(ID.ranarrWeed) >= 1,
                                recenter: { x: 2933, z: 9849, radius: 5 },
                                maxLootDist: 10,
                                maxTicks: 2400,
                                onBeforeTick: async budget => {
                                    const unids = q.inv().filter((it: any) => UNID_HERBS.has(it.id)).slice(0, budget.remaining());
                                    if (unids.length > 0 && budget.consume(unids.length)) {
                                        await Promise.all(
                                            unids.map((it: any) => q.s.direct({ type: 'useInventoryItem', slot: it.slot, optionIndex: 1, reason: 'SDK 5/t herb' })),
                                        );
                                    }
                                    const junkSlots = q.inv().filter((it: any) => JUNK_HERBS.has(it.id)).map((it: any) => it.slot);
                                    const cap = budget.remaining();
                                    if (junkSlots.length > 0 && cap > 0) {
                                        const batch = junkSlots.slice(0, cap);
                                        if (batch.length > 0 && budget.consume(batch.length)) {
                                            await dropSlotsBurst(a => q.s.direct(a), batch, { perTick: batch.length });
                                        }
                                    }
                                },
                            });
                            if (q.cnt(ID.ranarrWeed) < 1) await q.fail('Failed farming Ranarr weed for Eadgars Ruse');
                            await teleWithStaff(q, h, 'varrock tele after ranarr s11', 'magic:varrock_teleport', 3212, 3424);
                            await openNearestBank(q, 'to bank after ranarr s11', { keepIds: keepEadgar });
                        }
                        if (bankCount(q, ID.vialWater) < 1) {
                            if (bankCount(q, ID.vial) >= 1) {
                                await h.withdrawIds(q, [{ id: ID.vial, amount: 1 }]);
                                await h.closeBankChecked(q);
                                if (q.cheb(3237, 3434) < q.cheb(2892, 3437)) {
                                    await q.walk('to varrock fountain s11 er', [{ x: 3237, z: 3434, tol: 2 }]);
                                    await q.step('fill vial varrock s11 er', () => q.useOnLoc(ID.vial, q.findLoc(l => l.id === 879 || /fountain/i.test(l.name ?? '')) ?? { id: 879, x: 3238, z: 3434 }), () => q.has(ID.vialWater), 10, 3);
                                    await q.walk('to varrock east bank vial s11 er', [{ x: 3253, z: 3420, tol: 2 }]);
                                } else {
                                    await q.walk('to taverley fountain s11 er', [{ x: 2892, z: 3437, tol: 2 }]);
                                    await q.step('fill vial taverley s11 er', () => q.useOnLoc(ID.vial, q.findLoc(l => l.id === 879 || /fountain/i.test(l.name ?? '')) ?? { id: 879, x: 2891, z: 3438 }), () => q.has(ID.vialWater), 10, 3);
                                    await q.walk('to falador west bank vial s11 er', [{ x: 2946, z: 3368, tol: 2 }]);
                                }
                                await h.openBankChecked(q);
                                await h.depositAllExceptIds(q, new Set([...keepEadgar, ID.vialWater]));
                            } else {
                                await h.withdrawIds(q, [
                                    { id: ID.law, amount: Math.min(4, bankCount(q, ID.law)) },
                                    { id: ID.air, amount: Math.min(15, bankCount(q, ID.air)) },
                                    { id: ID.water, amount: Math.min(10, bankCount(q, ID.water)) },
                                    { id: ID.fire, amount: Math.min(10, bankCount(q, ID.fire)) },
                                ]);
                                await h.closeBankChecked(q);
                                await teleWithStaff(q, h, 'fally tele jatix s11', 'magic:falador_teleport', 2965, 3378);
                                await q.walk('to jatix s11', [{ x: 2899, z: 3427, tol: 2 }]);
                                if (!q.st()?.shop?.isOpen) {
                                    const r = await q.s.bot.openShop(/^jatix$/i).catch(() => ({ success: false }));
                                    if (!r?.success && !q.st()?.shop?.isOpen) {
                                        await q.talk('jatix dialog s11', /^jatix$/i, [/what are you selling/i], () => !!q.st()?.shop?.isOpen, { x: 2899, z: 3427 }, 20).catch(() => {});
                                    }
                                }
                                await buyShopResilient(q, /^jatix$/i, [
                                    { nameOrRe: /^vial$/i, id: ID.vial, wantTotal: 1, stackable: false },
                                ]);
                                if (q.has(ID.vial)) {
                                    await q.walk('to taverley fountain s11', [{ x: 2892, z: 3437, tol: 2 }]);
                                    await q.step('fill vial at watersource s11', () => q.useOnLoc(ID.vial, q.findLoc(l => l.id === 879 || /fountain/i.test(l.name ?? '')) ?? { id: 879, x: 2891, z: 3438 }), () => q.has(ID.vialWater), 10, 3);
                                }
                                await q.walk('to falador west bank after vial s11', [{ x: 2946, z: 3368, tol: 2 }]);
                                await h.openBankChecked(q);
                                await h.depositAllExceptIds(q, new Set([...keepEadgar, ID.vialWater]));
                            }
                        }
                        await h.withdrawIds(q, [
                            { id: ID.ranarrWeed, amount: 1 },
                            ...(!q.has(ID.vialWater) ? [{ id: ID.vialWater, amount: 1 }] : []),
                        ]);
                        await h.closeBankChecked(q);
                        await q.step('mix ranarr unf', () => q.useOnItem(ID.ranarrWeed, ID.vialWater), () => q.has(ID.ranarrUnf), 8, 3);
                        await h.openBankChecked(q);
                        await h.depositAllExceptIds(q, keepEadgar);
                    }

                    if (resumeEadgarStep4) {
                        const erFood4 = pickBankFood(q, 3);
                        const ppotEr4 = findBankItem(q, [ID.ppot4, ID.ppot3, ID.ppot2, ID.ppot1]);
                        const gnEr4 = findBankItem(q, ID.gamesNecklaces);
                        await h.withdrawIds(q, [
                            ...(gnEr4 && !ID.gamesNecklaces.some(id => q.has(id)) ? [{ id: gnEr4, amount: 1 }] : []),
                            { id: ID.ranarrUnf, amount: 1 },
                            { id: ID.ground, amount: 1 },
                            { id: ID.logs, amount: 1 },
                            { id: ID.grain, amount: 10 },
                            { id: ID.chicken, amount: 5 },
                            ...(ppotEr4 && !q.has(ppotEr4) ? [{ id: ppotEr4, amount: 1 }] : []),
                            ...(bankCount(q, ID.staffAir) > 0 && !q.has(ID.staffAir) && !q.s.sdk.getEquipment().some((e: any) => e.id === ID.staffAir) ? [{ id: ID.staffAir, amount: 1 }] : []),
                            { id: ID.law, amount: Math.min(8, q.cnt(ID.law) + bankCount(q, ID.law)) },
                            { id: ID.air, amount: Math.min(40, q.cnt(ID.air) + bankCount(q, ID.air)) },
                            { id: ID.water, amount: Math.min(18, q.cnt(ID.water) + bankCount(q, ID.water)) },
                            { id: ID.fire, amount: Math.min(15, q.cnt(ID.fire) + bankCount(q, ID.fire)) },
                            ...erFood4,
                        ]);
                        await h.closeBankChecked(q);
                        if (q.cheb(3253, 3482) <= 80 || q.cheb(3052, 3488) <= 80) {
                            await rechargePrayerNearestVarrockOrMonastery(q, 60);
                        } else {
                            await drinkPpotIfLow(q, 45);
                        }
                        await runEadgarsRuse(q, h, true);
                    } else {
                        const erFood = pickBankFood(q, 5);
                        const ppotEr = findBankItem(q, [ID.ppot4, ID.ppot3, ID.ppot2, ID.ppot1]);
                        const gnEr = findBankItem(q, ID.gamesNecklaces);
                        await h.withdrawIds(q, [
                            ...(gnEr && !ID.gamesNecklaces.some(id => q.has(id)) ? [{ id: gnEr, amount: 1 }] : []),
                            { id: ID.ranarrUnf, amount: 1 },
                            { id: ID.pestle, amount: 1 },
                            { id: ID.logs, amount: 1 },
                            { id: ID.tinderbox, amount: 1 },
                            ...(ppotEr && !q.has(ppotEr) ? [{ id: ppotEr, amount: 1 }] : []),
                            ...(bankCount(q, ID.staffAir) > 0 && !q.has(ID.staffAir) && !q.s.sdk.getEquipment().some((e: any) => e.id === ID.staffAir) ? [{ id: ID.staffAir, amount: 1 }] : []),
                            { id: ID.law, amount: Math.min(10, q.cnt(ID.law) + bankCount(q, ID.law)) },
                            { id: ID.air, amount: Math.min(40, q.cnt(ID.air) + bankCount(q, ID.air)) },
                            { id: ID.water, amount: Math.min(18, q.cnt(ID.water) + bankCount(q, ID.water)) },
                            { id: ID.fire, amount: Math.min(15, q.cnt(ID.fire) + bankCount(q, ID.fire)) },
                            ...erFood,
                        ]);
                        await h.closeBankChecked(q);

                        h.recordDiscrepancy(
                            SWEEP,
                            "Eadgar's Ruse Inventory Slot Budget",
                            '23/28 entry carrying 10x Grain + 5x Chicken + Ranarr + Logs x2 + Vodka + Chunks + Cake x4',
                            '10x Grain + 5x Raw chicken are 15 unstackable slots; split bank pickup at Falador West Bank after hiding Parrot',
                            'bug',
                            q.T(),
                        );
                        if (q.cheb(3253, 3482) <= 80 || q.cheb(3052, 3488) <= 80) {
                            await rechargePrayerNearestVarrockOrMonastery(q, 60);
                        } else {
                            await drinkPpotIfLow(q, 45);
                        }

                        await teleWithStaff(q, h, 'ardougne tele eadgar', 'magic:ardougne_teleport', 2661, 3301);
                        await q.walk('to parroty pete', [{ x: 2611, z: 3285, tol: 2 }]);
                        await runEadgarsRuse(q, h);
                    }

                    await q.end(h.questStateOf(q, "Eadgar's Ruse") === 'complete', "Eadgar's Ruse complete");
                }
            } catch (e) {
                await safeEscapeCombat(q.s).catch(() => {});
                h.recordDiscrepancy(SWEEP, "Eadgar's Ruse", 'Clean completion + Trollheim Tele', String(e), 'bug', q.T());
                throw e;
            }
        }

        // =====================================================================
        // LEG 3: TROLL ROMANCE (126 -> 128 QP, Agility -> 91, Strength [99])
        // =====================================================================
        {
            const q = await ctx.openQuest({
                session: s,
                cap: 7000,
                eatAt: 42,
                food: ALL_FOOD_IDS,
                lumbridgeOk: true,
                burst: true,
            });
            try {
                if (h.questStateOf(q, 'Troll Romance') === 'complete') {
                    await q.end(true, 'Troll Romance already complete');
                } else {
                    const enterStrongholdViaSecret = async () => {
                        const SECRET = { id: 3762, x: 2827, z: 3647 };
                        const L0_STAIRS = { id: 3788, x: 2852, z: 10106 };
                        const PRISON_DOOR = { id: 3780, x: 2848, z: 10107 };
                        await q.walk('to secret door tr', [{ x: SECRET.x, z: SECRET.z - 1, tol: 1 }]);
                        await q.step('secret door tr', () => q.opLoc(q.locAt(SECRET.x, SECRET.z) ?? SECRET, 1), () => (q.pos()?.worldZ ?? 0) > 10000, 15, 5);
                        await q.walk('to l0 stairs tr', [{ x: L0_STAIRS.x, z: L0_STAIRS.z - 1, tol: 1 }]);
                        await q.step('l0 stairs tr', () => q.opLoc(q.locAt(L0_STAIRS.x, L0_STAIRS.z) ?? L0_STAIRS, 1), () => q.lvl() === 1, 15, 5);
                        await q.walk('to prison door tr', [{ x: PRISON_DOOR.x, z: PRISON_DOOR.z, tol: 0 }]);
                        await q.step('prison door tr', () => q.opLoc(q.locAt(PRISON_DOOR.x, PRISON_DOOR.z) ?? PRISON_DOOR, 1), () => (q.pos()?.worldX ?? 0) < PRISON_DOOR.x, 15, 5);
                    };

                    const hasFullTrKit = q.has(ID.ironBar) && q.has(ID.rope) && q.has(ID.mapleLogs) && q.has(ID.wax) && q.has(ID.swampTar) && q.has(ID.cakeTin);
                    const atSecretPocket = q.lvl() === 0
                        && (q.pos()?.worldX ?? 0) >= 2815 && (q.pos()?.worldX ?? 0) <= 2840
                        && (q.pos()?.worldZ ?? 0) >= 3628 && (q.pos()?.worldZ ?? 0) <= 3660;
                    if (hasFullTrKit && atSecretPocket) {
                        await equipBestOwned(q, [ID.dragonLong, ID.dragonMace, ID.excalibur]);
                        await drinkPpotIfLow(q, 55);
                        await enterStrongholdViaSecret();
                        await runTrollRomance(q, h);
                    } else {
                    // Walk from Sanfew to Falador West Bank (2946,3368) when already near Taverley/Falador
                    if (q.cheb(2946, 3368) > 85) {
                        await teleWithStaff(q, h, 'falador tele troll romance', 'magic:falador_teleport', 2965, 3378);
                    }
                    await q.walk('to falador west bank tr', [{ x: 2946, z: 3368, tol: 2 }]);
                    await h.openBankChecked(q);
                    await h.depositAllExceptIds(q, new Set([ID.coins]));
                    await preHealAtBank(q, h, new Set([ID.coins]));

                    // Check Maple logs (1x), Swamp tar (1x), Rope (1x), and Iron bar (1x)
                    const needMaple = bankCount(q, ID.mapleLogs) < 1;
                    const needTar = bankCount(q, ID.swampTar) < 1;
                    const needRope = bankCount(q, ID.rope) < 1;
                    const needIronBar = bankCount(q, ID.ironBar) < 1;
                    if (needMaple || needTar || needRope || needIronBar) {
                        const s11Pick = bestOwnedPickaxeId(q) ?? ID.bronzePickaxe;
                        await h.withdrawIds(q, [
                            ...(needMaple ? [{ id: ID.steelAxe, amount: 1 }] : []),
                            ...(needIronBar ? [{ id: s11Pick, amount: 1 }, ...(bankCount(q, ID.nature) > 0 ? [{ id: ID.nature, amount: Math.min(3, q.cnt(ID.nature) + bankCount(q, ID.nature)) }] : [])] : []),
                            ...(bankCount(q, ID.staffAir) > 0 && !q.s.sdk.getEquipment().some((e: any) => e.id === ID.staffAir) ? [{ id: ID.staffAir, amount: 1 }] : []),
                            { id: ID.law, amount: Math.min(8, q.cnt(ID.law) + bankCount(q, ID.law)) },
                            { id: ID.air, amount: Math.min(30, q.cnt(ID.air) + bankCount(q, ID.air)) },
                            { id: ID.water, amount: Math.min(10, q.cnt(ID.water) + bankCount(q, ID.water)) },
                            { id: ID.earth, amount: Math.min(10, q.cnt(ID.earth) + bankCount(q, ID.earth)) },
                            { id: ID.fire, amount: Math.min(needIronBar ? 25 : 10, q.cnt(ID.fire) + bankCount(q, ID.fire)) },
                        ]);
                        await h.closeBankChecked(q);

                        if (needIronBar) {
                            h.recordDiscrepancy(
                                SWEEP,
                                'Troll Romance Iron Bar',
                                '1x Iron bar banked from S1-8',
                                'Bank holds 0 Iron bar — mining 1 Iron ore in Rimmington & Superheating live',
                                'bug',
                                q.T(),
                            );
                            await q.walk('to rimmington iron mine', [{ x: 2978, z: 3239, tol: 2 }]);
                            for (let i = 0; i < 30 && !q.has(ID.ironOre); i++) {
                                await q.guard('mine iron tr');
                                const r = q.findLoc(l => (l.id === 2092 || l.id === 2093) && (l.optionsWithIndex ?? []).some((o: any) => /mine/i.test(o.text)));
                                if (r) {
                                    await q.opLoc(r, q.opIndex(r, /mine/i));
                                    await q.waitUntil(() => q.has(ID.ironOre), 15);
                                } else {
                                    await waitTicks(q.s, 2);
                                }
                            }
                            if (!q.has(ID.ironOre)) await q.fail('Failed to mine Iron ore for Troll Romance');
                            const superheat = componentId('magic:superheat_item');
                            if (q.cnt(ID.nature) >= 1 && q.cnt(ID.fire) >= 4) {
                                await q.step('superheat iron tr', () => q.s.direct({ type: 'spellOnItem', slot: q.slot(ID.ironOre)!, spellComponent: superheat, reason: 'SDK' }), () => q.has(ID.ironBar), 8, 3);
                            }
                            if (!q.has(ID.ironBar)) {
                                await q.walk('to fally furnace tr', [{ x: 2974, z: 3369, tol: 2 }]);
                                await q.step('smelt iron tr', () => q.useOnLoc(ID.ironOre, q.findLoc(l => /furnace/i.test(l.name ?? '')) ?? { id: 2781, x: 2975, z: 3368 }), () => q.has(ID.ironBar), 10, 4);
                            }
                        }

                        if (needMaple) {
                            await teleWithStaff(q, h, 'camelot tele maple', 'magic:camelot_teleport', 2757, 3478);
                            await q.walk('to seers maples', [{ x: 2727, z: 3500, tol: 3 }]);
                            for (let i = 0; i < 40 && !q.has(ID.mapleLogs); i++) {
                                await q.guard('chop maple');
                                const tr = q.findLoc(l => /^maple tree$/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /chop/i.test(o.text)));
                                if (tr) {
                                    await q.opLoc(tr, q.opIndex(tr, /chop/i));
                                    await q.waitUntil(() => q.has(ID.mapleLogs), 15);
                                } else {
                                    await waitTicks(q.s, 2);
                                }
                            }
                            if (!q.has(ID.mapleLogs)) await q.fail('Failed to chop Maple logs');
                        }
                        if (needRope) {
                            h.recordDiscrepancy(
                                SWEEP,
                                'Troll Romance Rope',
                                '1x spare Rope banked after S9',
                                'Bank holds 0 Rope after UPass — buying 1x Rope live before Troll Romance',
                                'detail',
                                q.T(),
                            );
                            if (q.near(2757, 3478, 80)) {
                                await q.walk('to arhein rope tr', [{ x: 2803, z: 3430, tol: 2 }]);
                                await buyShopResilient(q, /^arhein$/i, [{ nameOrRe: /^rope$/i, id: ID.rope, wantTotal: 1, stackable: false }]);
                            } else {
                                await teleWithStaff(q, h, 'ardy tele rope tr', 'magic:ardougne_teleport', 2661, 3301);
                                await q.walk('to aemad rope tr', [{ x: 2613, z: 3294, tol: 2 }]);
                                await buyShopResilient(q, /^aemad|kortan$/i, [{ nameOrRe: /^rope$/i, id: ID.rope, wantTotal: 1, stackable: false }]);
                            }
                        }
                        if (needTar) {
                            await teleWithStaff(q, h, 'lumbridge tele swamp tar', 'magic:lumbridge_teleport', 3221, 3218);
                            await q.walk('to swamp tar', [{ x: 3180, z: 3190, tol: 4 }]);
                            const tarGuard = createOwnKillLootGuard();
                            for (let i = 0; i < 30 && !q.has(ID.swampTar); i++) {
                                await q.guard('swamp tar');
                                if (!(await pickupSafeGroundItem(q, tarGuard, ID.swampTar, { stackableIds: new Set([ID.swampTar]), timeoutTicks: 8 }))) {
                                    await q.walk('swamp tar spawn 2', [{ x: 3182, z: 3165, tol: 3 }]);
                                }
                            }
                            if (!q.has(ID.swampTar)) await q.fail('Failed to pick Swamp tar');
                        }
                        if (needMaple || needTar || needRope) {
                            await teleWithStaff(q, h, 'falador tele tr bank', 'magic:falador_teleport', 2965, 3378);
                        }
                        await q.walk('to falador west bank tr 2', [{ x: 2946, z: 3368, tol: 2 }]);
                        await h.openBankChecked(q);
                        await h.depositAllExceptIds(q, new Set([ID.coins, ID.mapleLogs, ID.swampTar, ID.ironBar, ID.rope]));
                    }

                    // Withdraw Troll Romance kit & ensure combat gear + staves + ppot ready
                    const bestBody1 = bankCount(q, ID.runePlatebody) > 0 ? ID.runePlatebody : ID.blackBody;
                    const bestLegs1 = bankCount(q, ID.runePlatelegs) > 0 ? ID.runePlatelegs : ID.blackLegs;
                    const bestWep1 = bankCount(q, ID.dragonLong) > 0 ? ID.dragonLong : bankCount(q, ID.dragonMace) > 0 ? ID.dragonMace : ID.excalibur;
                    const bestAmu1 = bankCount(q, ID.amuletPower) > 0 ? ID.amuletPower : bankCount(q, ID.amuletStr) > 0 ? ID.amuletStr : ID.amuletAcc;
                    for (const gid of [ID.blackHelm, bestBody1, bestLegs1, ID.dfs, bestWep1, ID.climbingBoots, ID.iceGloves, ID.zamorakCape, bestAmu1]) {
                        if (!q.s.sdk.getEquipment().some((e: any) => e.id === gid) && bankCount(q, gid) > 0) {
                            await h.withdrawIds(q, [{ id: gid, amount: 1 }]);
                        }
                    }
                    if (!q.s.sdk.getEquipment().some((e: any) => e.id === ID.climbingBoots) && bankCount(q, ID.climbingBoots) === 0) {
                        h.recordDiscrepancy(
                            SWEEP,
                            'Troll Stronghold Climbing Boots',
                            'Climbing boots carried over from Death Plateau (S8)',
                            'Climbing boots missing from S8->S11 bank — buying from Tenzing (12 gp) on way up',
                            'bug',
                            q.T(),
                        );
                    }
                    const trFood = pickBankFood(q, 10);
                    const ppotTr = findBankItem(q, [ID.ppot4, ID.ppot3, ID.ppot2, ID.ppot1]);
                    const gnTr = q.cnt(ID.law) + bankCount(q, ID.law) <= 10 ? findBankItem(q, ID.gamesNecklaces) : undefined;
                    await h.withdrawIds(q, [
                        { id: ID.ironBar, amount: 1 },
                        { id: ID.rope, amount: 1 },
                        { id: ID.mapleLogs, amount: 1 },
                        { id: ID.wax, amount: 1 },
                        { id: ID.swampTar, amount: 1 },
                        { id: ID.cakeTin, amount: 1 },
                        ...(gnTr && !q.has(gnTr) ? [{ id: gnTr, amount: 1 }] : []),
                        ...(bankCount(q, ID.staffFire) > 0 && !q.has(ID.staffFire) ? [{ id: ID.staffFire, amount: 1 }] : []),
                        ...(bankCount(q, ID.staffAir) > 0 && !q.has(ID.staffAir) ? [{ id: ID.staffAir, amount: 1 }] : []),
                        ...(ppotTr && !q.has(ppotTr) ? [{ id: ppotTr, amount: 1 }] : []),
                        { id: ID.law, amount: Math.min(16, q.cnt(ID.law) + bankCount(q, ID.law)) },
                        { id: ID.fire, amount: Math.min(25, q.cnt(ID.fire) + bankCount(q, ID.fire)) },
                        { id: ID.air, amount: Math.min(20, q.cnt(ID.air) + bankCount(q, ID.air)) },
                        { id: ID.water, amount: Math.min(8, q.cnt(ID.water) + bankCount(q, ID.water)) },
                        ...trFood,
                    ]);
                    await h.closeBankChecked(q);
                    await equipBestOwned(q, [ID.dragonLong, ID.dragonMace, ID.excalibur]);
                    await equipBestOwned(q, [ID.runePlatebody, ID.blackBody]);
                    await equipBestOwned(q, [ID.runePlatelegs, ID.blackLegs]);
                    await equipBestOwned(q, [ID.amuletPower, ID.amuletStr, ID.amuletAcc]);
                    for (const gid of [ID.blackHelm, bestBody1, bestLegs1, ID.dfs, bestWep1, ID.climbingBoots, ID.iceGloves, ID.zamorakCape, bestAmu1]) {
                        if (q.has(gid)) await h.equipById(q, gid);
                    }
                    await drinkPpotIfLow(q, 55);

                    // Trollheim Teleport (or Games necklace -> secret way when Law runes <= 10) -> Stronghold -> Ug (2827, 10064, lvl 1)!
                    if (gnTr && q.has(gnTr) && q.cnt(ID.law) <= 10) {
                        await rubGamesNecklaceToBurthorpe(q, gnTr);
                        await secretWayUpToTrollRocks(q);
                        await q.walk('to back rocks tr gn', [{ x: 2833, z: 3627, tol: 0 }]);
                        await q.step('back rocks tr gn', () => q.opLoc(q.locAt(2833, 3628) ?? { id: 3748, x: 2833, z: 3628 }, 1), () => (q.pos()?.worldZ ?? 0) >= 3629, 15, 5);
                        await enterStrongholdViaSecret();
                    } else {
                        await teleWithStaff(q, h, 'trollheim tele start tr', 'magic:trollheim_teleport', 2890, 3679);
                        await q.walk('to stronghold door tr', [{ x: 2841, z: 3689, tol: 1 }]);
                        await q.step('stronghold door tr', () => {
                            const d = q.locAt(2839, 3689) ?? { id: 3771, x: 2839, z: 3689 };
                            return q.opLoc(d, 1);
                        }, () => (q.pos()?.worldZ ?? 0) > 10000 && q.lvl() === 2, 15, 5);
                        await q.walk('to l2 stairs tr', [{ x: 2843, z: 10107, tol: 1 }]);
                        await q.step('l2 stairs tr', () => {
                            const st = q.locAt(2843, 10108) ?? { id: 3789, x: 2843, z: 10108 };
                            return q.opLoc(st, 1);
                        }, () => q.lvl() === 1, 15, 5);
                    }

                    await runTrollRomance(q, h);
                    }
                }

                // Teleport Varrock (or Falador/Games necklace fallback when 0 Law runes) -> Varrock East Bank and deposit cleanly
                if (q.cnt(ID.law) >= 1) {
                    await teleWithStaff(q, h, 'varrock tele end s11', 'magic:varrock_teleport', 3212, 3424);
                } else {
                    const gnEnd = ID.gamesNecklaces.find(id => q.has(id));
                    if (gnEnd) await rubGamesNecklaceToBurthorpe(q, gnEnd);
                }
                if (q.cheb(3253, 3420) > 120) {
                    await q.walk('walk falador to barb end s11', [{ x: 2946, z: 3368, tol: 6 }, { x: 3080, z: 3420, tol: 6 }]);
                }
                await q.walk('to varrock east bank end s11', [{ x: 3253, z: 3420, tol: 2 }]);
                await h.openBankChecked(q);
                await h.depositAllExceptIds(q, new Set([ID.coins]));
                await h.closeBankChecked(q);

                h.logCheckpoint(q, SWEEP, sweepTracker as any, {
                    expectedQp: 128,
                    expectedCompleted: [
                        ...ALL_COMPLETED_BEFORE_S11,
                        'Troll Stronghold',
                        "Eadgar's Ruse",
                        'Troll Romance',
                    ],
                    expectedStarted: ['Temple of Ikov'],
                    expectedMinLevels: {
                        Herblore: 86,
                        Agility: 91,
                        Mining: 90,
                        Smithing: 92,
                        Magic: 88,
                        Cooking: 80,
                        Woodcutting: 64,
                        Fletching: 30,
                        Attack: 99,
                        Strength: 99,
                        Defence: 98,
                    },
                    maxExitSlots: 5,
                });

                await q.end(h.questStateOf(q, 'Troll Romance') === 'complete', 'Sweep 11 complete');
            } catch (e) {
                await safeEscapeCombat(q.s).catch(() => {});
                h.recordDiscrepancy(SWEEP, 'Troll Romance', 'Clean completion', String(e), 'bug', q.T());
                throw e;
            }
        }
    } finally {
        offSweepTrack();
    }
}

async function secretWayUpToTrollRocks(q: QuestCtx, opts: { keepMissilesOn?: boolean } = {}): Promise<void> {
    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    const loc = (l: { id: number; x: number; z: number }) => q.locAt(l.x, l.z) ?? q.findLoc((k: any) => k.id === l.id && Math.abs(k.x - l.x) <= 1 && Math.abs(k.z - l.z) <= 1) ?? l;
    const closeDlg = async () => { if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 12); };
    const TENZING_DOOR = { id: 3745, x: 2822, z: 3555 };
    const TENZING_BACK = { id: 3746, x: 2820, z: 3557 };
    const STILE = { id: 3730, x: 2817, z: 3562 };
    const ROCKS_S = { id: 3748, x: 2856, z: 3612 };
    await q.walk('to tenzing door', [{ x: TENZING_DOOR.x + 1, z: TENZING_DOOR.z, tol: 0 }]);
    await q.step('tenzing door', async () => {
        if (q.dialogOpen()) return q.converse([/i'm not the milkman/i], () => !q.dialogOpen(), 8);
        return q.opLoc(loc(TENZING_DOOR), 1);
    }, () => x() <= TENZING_DOOR.x, 10, 6);
    await closeDlg();
    if (!q.s.sdk.getEquipment().some((e: any) => e.id === ID.climbingBoots) && !q.has(ID.climbingBoots)) {
        await q.talk('buy climbing boots', /^tenzing$/i, [/can i buy some climbing boots/i, /ok, sounds good/i], () => q.has(ID.climbingBoots), { x: 2820, z: 3555 }, 40);
        await q.converse([/nothing, thanks/i, /no, thanks/i], () => !q.dialogOpen(), 15);
    }
    if (q.has(ID.climbingBoots) && !q.s.sdk.getEquipment().some((e: any) => e.id === ID.climbingBoots)) {
        const cb = q.inv().find((e: any) => e.id === ID.climbingBoots);
        if (cb) await q.s.bot.equipItem(cb);
    }
    await q.walk('to back door up', [{ x: TENZING_BACK.x, z: TENZING_BACK.z, tol: 0 }]);
    await q.step('back door up', async () => { await closeDlg(); return q.opLoc(loc(TENZING_BACK), 1); }, () => z() > TENZING_BACK.z, 10, 5);
    await q.walk('to stile up', [{ x: STILE.x, z: STILE.z - 1, tol: 0 }]);
    await q.step('stile up', async () => { await closeDlg(); return q.opLoc(loc(STILE), 1); }, () => z() > STILE.z, 12, 5);
    const PFMISS = 13;
    const setMissiles = async (on: boolean) => {
        const p: any = q.st()?.prayers;
        if ((q.s.sdk.getSkill('Prayer')?.baseLevel ?? 0) < 40 || !!p?.activePrayers?.[PFMISS] === on || (on && (p?.prayerPoints ?? 0) <= 0)) return;
        await q.step(`missiles ${on}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: PFMISS, reason: 'SDK' }), () => !!(q.st() as any)?.prayers?.activePrayers?.[PFMISS] === on, 3, 3);
    };
    await setMissiles(true);
    try {
        await q.walk('secret way up', [
            { x: 2817, z: 3586, tol: 2 },
            { x: 2830, z: 3595, tol: 2 },
            { x: 2843, z: 3606, tol: 1 },
            { x: 2847, z: 3608, tol: 1 },
            { x: 2852, z: 3609, tol: 1 },
            { x: ROCKS_S.x, z: ROCKS_S.z - 1, tol: 0 },
        ]);
        await q.step('troll rocks up', async () => { await closeDlg(); return q.opLoc(loc(ROCKS_S), 1); }, () => z() >= 3613, 15, 5);
    } finally {
        if (!opts.keepMissilesOn) {
            await setMissiles(false).catch(() => {});
        }
    }
}

async function secretWayDownFromTrollRocks(q: QuestCtx): Promise<void> {
    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    const loc = (l: { id: number; x: number; z: number }) => q.locAt(l.x, l.z) ?? q.findLoc((k: any) => k.id === l.id && Math.abs(k.x - l.x) <= 1 && Math.abs(k.z - l.z) <= 1) ?? l;
    const closeDlg = async () => { if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 12); };
    const TENZING_DOOR = { id: 3745, x: 2822, z: 3555 };
    const TENZING_BACK = { id: 3746, x: 2820, z: 3557 };
    const STILE = { id: 3730, x: 2817, z: 3562 };
    const PFMISS = 13;
    const setMissiles = async (on: boolean) => {
        const p: any = q.st()?.prayers;
        if ((q.s.sdk.getSkill('Prayer')?.baseLevel ?? 0) < 40 || !!p?.activePrayers?.[PFMISS] === on || (on && (p?.prayerPoints ?? 0) <= 0)) return;
        await q.step(`missiles ${on}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: PFMISS, reason: 'SDK' }), () => !!(q.st() as any)?.prayers?.activePrayers?.[PFMISS] === on, 3, 3);
    };
    await setMissiles(true);
    try {
        await q.walk('secret way back', [{ x: 2843, z: 3606, tol: 2 }, { x: 2830, z: 3594, tol: 2 }, { x: 2817, z: 3584, tol: 2 }, { x: STILE.x, z: STILE.z + 2, tol: 0 }]);
    } finally {
        await setMissiles(false).catch(() => {});
    }
    await q.step('stile back', async () => { await closeDlg(); return q.opLoc(loc(STILE), 1); }, () => z() < STILE.z, 12, 5);
    await q.walk('to back door down', [{ x: TENZING_BACK.x, z: TENZING_BACK.z + 1, tol: 0 }]);
    await q.step('back door down', async () => { await closeDlg(); return q.opLoc(loc(TENZING_BACK), 1); }, () => z() <= TENZING_BACK.z, 10, 5);
    await q.walk('to tenzing door in', [{ x: TENZING_DOOR.x, z: TENZING_DOOR.z, tol: 0 }]);
    await q.step('tenzing door out', async () => { await closeDlg(); return q.opLoc(loc(TENZING_DOOR), 1); }, () => x() > TENZING_DOOR.x, 10, 6);
}

async function rubGamesNecklaceToBurthorpe(q: QuestCtx, neckId: number): Promise<void> {
    const inGamesRoom = () => (q.pos()?.worldX ?? 0) < 2350 && (q.pos()?.worldZ ?? 0) >= 4800 && (q.pos()?.worldZ ?? 0) <= 5100;
    const item = q.inv().find((i: any) => i.id === neckId);
    const rubOp = (item?.optionsWithIndex ?? []).find((o: any) => /rub/i.test(o.text))?.opIndex ?? 4;
    await q.step('rub games necklace', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(neckId)!, optionIndex: rubOp, reason: 'SDK' }), () => q.dialogOpen() || inGamesRoom(), 10, 3);
    await q.converse([/burthorpe games rooms/i], () => inGamesRoom() && !q.dialogOpen(), 30);
    await q.walk('to games stairs', [{ x: 2207, z: 4936, tol: 1 }]);
    await q.climb('games stairs up 1', () => q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => (q.pos()?.worldZ ?? 0) < 4000, 5);
}

// =============================================================================
// 1. TROLL STRONGHOLD (adapted from scripts/generated/quest-troll.ts)
// =============================================================================
async function runTrollStronghold(q: QuestCtx): Promise<void> {
    const DENULTH = { x: 2896, z: 3528 };
    const DUNSTAN = { x: 2919, z: 3574 };
    const ROCKS_S = { id: 3748, x: 2856, z: 3612 };
    const ROCKS_TOP = { id: 3790, x: 2859, z: 3626 };
    const ROCKS_BOTTOM = { id: 3791, x: 2878, z: 3622 };
    const ROCKS_BACK = { id: 3748, x: 2833, z: 3628 };
    const ARENA_IN = { id: 3782, x: 2897, z: 3618 };
    const ARENA_OUT = { id: 3785, x: 2916, z: 3629 };
    const PASS_IN = { id: 3757, x: 2903, z: 3644 };
    const PASS_OUT = { id: 3758, x: 2906, z: 10036 };
    const SH_DOOR = { id: 3771, x: 2839, z: 3689 };
    const STAIRS_L2 = { id: 3789, x: 2843, z: 10108 };
    const PRISON_DOOR = { id: 3780, x: 2848, z: 10107 };
    const STAIRS_L1 = { id: 3789, x: 2852, z: 10107 };
    const GENERAL_HALL = { x: 2826, z: 10086 };
    const CELL_GODRIC = { id: 3767, x: 2832, z: 10078 };
    const CELL_EADGAR = { id: 3765, x: 2832, z: 10082 };
    const BACK_EXIT = { id: 3761, x: 2823, z: 10048 };

    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > 0) questDone = true; });
    try {
        const x = () => q.pos()?.worldX ?? 0;
        const z = () => q.pos()?.worldZ ?? 0;
        const loc = (l: { id: number; x: number; z: number }) => q.locAt(l.x, l.z) ?? q.findLoc((k: any) => k.id === l.id && Math.abs(k.x - l.x) <= 1 && Math.abs(k.z - l.z) <= 1) ?? l;
        const msgSince = (re: RegExp, t: number) => (q.st()?.gameMessages ?? []).some((m: any) => m.type === 0 && m.tick >= t && re.test(m.text));
        const closeDlg = async () => { if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 12); };
        const op = async (label: string, l: { id: number; x: number; z: number }, done: () => boolean, ticks = 15, tries = 5) => {
            await q.step(label, async () => { if (q.dialogOpen()) await closeDlg(); return q.opLoc(loc(l), 1); }, done, ticks, tries);
            await q.waitTicks(1);
        };
        const PFM = 14;
        const pfm = async (on: boolean) => {
            const p: any = q.st()?.prayers;
            if (!!p?.activePrayers?.[PFM] === on || (on && (p?.prayerPoints ?? 0) <= 0)) return;
            await q.step(`pfm ${on}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' }), () => !!(q.st() as any)?.prayers?.activePrayers?.[PFM] === on, 3, 3);
        };
        const tsGuard = createOwnKillLootGuard();
        const pickup = async (label: string, id: number) => {
            for (let i = 0; i < 20 && !q.has(id); i++) {
                await q.guard(label);
                tsGuard.observe(q.st(), q.T());
                if (i % 3 === 0) await pickupSafeGroundItem(q, tsGuard, id, { timeoutTicks: 4 });
                await q.waitTicks(1);
            }
            if (!q.has(id)) await q.fail(`pickup ${label}`);
        };
        const fight = async (label: string, re: RegExp, done: () => boolean, maxTicks: number, home?: { x: number; z: number }, useFlick = false) => {
            const pfmFlicker = useFlick ? createPrayerFlicker(PFM) : null;
            const t1 = q.T();
            while (!done() && q.T() - t1 < maxTicks) {
                await q.guard(label);
                tsGuard.observe(q.st(), q.T());
                if (pfmFlicker) await pfmFlicker.tick(q, true);
                if (q.dialogOpen()) { await closeDlg(); continue; }
                const n = q.npc(re);
                if (!n) { if (home) await q.walk(`${label} home`, [{ ...home, tol: 4 }]); else await q.waitTicks(2); continue; }
                tsGuard.noteAttacked(q.st(), n, q.T());
                await maybeTriggerWeaponSpecial(q);
                const attackOp = ((n as any).optionsWithIndex ?? []).find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2;
                await q.s.direct({ type: 'interactNpc', npcIndex: (n as any).index, optionIndex: attackOp, reason: 'SDK' });
                if (pfmFlicker) {
                    for (let wt = 0; wt < 4 && !done() && !q.dialogOpen(); wt++) {
                        await q.waitTicks(1);
                        await pfmFlicker.tick(q, true);
                    }
                } else {
                    await q.waitUntil(() => done() || q.dialogOpen(), 4);
                }
                tsGuard.observe(q.st(), q.T());
            }
            if (pfmFlicker) await pfmFlicker.tick(q, false);
            if (!done()) await q.fail(`fight ${label}`);
        };
        const pickpocket = async (label: string, re: RegExp, key: number) => {
            for (let i = 0; i < 15 && !q.has(key); i++) {
                await q.guard(label);
                const n = q.npc(re);
                if (!n) { await q.waitTicks(2); continue; }
                const opi = (n.optionsWithIndex ?? []).find((o: any) => /pickpocket/i.test(o.text))?.opIndex ?? 3;
                await q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: opi, reason: 'SDK' });
                await q.waitUntil(() => q.has(key), 8);
            }
            if (!q.has(key)) await q.fail(`pickpocket ${label}`);
        };

        await q.talk('denulth', /^denulth$/i, [/how goes your fight with the trolls/i, /anything i can do to help/i, /i'll get godric back/i], () => q.sawText(/god speed friend/i), DENULTH, 80);
        await secretWayUpToTrollRocks(q);
        await q.walk('to rocks top', [{ x: ROCKS_TOP.x - 1, z: ROCKS_TOP.z, tol: 0 }]);
        await op('rocks top', ROCKS_TOP, () => x() >= 2861);
        await q.walk('to rocks bottom', [{ x: ROCKS_BOTTOM.x - 1, z: ROCKS_BOTTOM.z, tol: 0 }]);
        await op('rocks bottom', ROCKS_BOTTOM, () => x() >= 2880);

        await q.walk('to arena door', [{ x: ARENA_IN.x - 1, z: ARENA_IN.z, tol: 0 }]);
        await op('arena door', ARENA_IN, () => x() >= ARENA_IN.x);
        await closeDlg();
        await drinkPpotIfLow(q, 25);
        try {
            await fight('dad', /^dad$/i, () => q.sawText(/stop! you win/i), 400, undefined, true);
            await q.converse([/i'll be going now/i], () => !q.dialogOpen(), 12);
        } finally {
            await pfm(false).catch(() => {});
        }

        await q.walk('to arena exit', [{ x: ARENA_OUT.x, z: ARENA_OUT.z - 1, tol: 0 }]);
        await op('arena exit', ARENA_OUT, () => z() >= ARENA_OUT.z);
        await q.walk('to pass', [{ x: PASS_IN.x, z: PASS_IN.z - 1, tol: 1 }]);
        await op('pass in', PASS_IN, () => z() > 9000);
        await q.walk('through pass', [{ x: PASS_OUT.x, z: PASS_OUT.z - 1, tol: 1 }]);
        await op('pass out', PASS_OUT, () => z() > 3600 && z() < 4000);
        await q.walk('to stronghold door', [{ x: SH_DOOR.x + 2, z: SH_DOOR.z, tol: 1 }]);
        await op('stronghold door', SH_DOOR, () => z() > 10000 && q.lvl() === 2);

        await q.walk('to general hall', [{ ...GENERAL_HALL, tol: 4 }]);
        await drinkPpotIfLow(q, 25);
        try {
            await fight('general', /^troll general$/i, () => !!tsGuard.findSafeLoot(q.st(), ID.keyPrison, q.T()) || q.has(ID.keyPrison), 500, GENERAL_HALL, true);
            await pickup('prison key', ID.keyPrison);
            await q.walk('to stairs l2', [{ x: STAIRS_L2.x, z: STAIRS_L2.z - 1, tol: 1 }]);
            await op('stairs l2', STAIRS_L2, () => q.lvl() === 1);
            await q.walk('to prison door', [{ x: PRISON_DOOR.x - 1, z: PRISON_DOOR.z, tol: 0 }]);
            await op('prison door', PRISON_DOOR, () => x() >= PRISON_DOOR.x + 1 || x() === PRISON_DOOR.x);
            await op('stairs l1', STAIRS_L1, () => q.lvl() === 0);

            await q.walk('to cells', [{ x: 2833, z: 10080, tol: 2 }]);
            await pickpocket('twig', /^twig$/i, ID.keyGodric);
            await pickpocket('berry', /^berry$/i, ID.keyEadgar);
            let t0 = q.s.tick();
            await q.walk('to godric cell', [{ x: CELL_GODRIC.x + 1, z: CELL_GODRIC.z, tol: 0 }]);
            await op('godric cell', CELL_GODRIC, () => !q.has(ID.keyGodric) || msgSince(/you unlock the cell door/i, t0));
            await closeDlg();
            t0 = q.s.tick();
            await q.walk('to eadgar cell', [{ x: CELL_EADGAR.x + 1, z: CELL_EADGAR.z, tol: 0 }]);
            await op('eadgar cell', CELL_EADGAR, () => !q.has(ID.keyEadgar) || msgSince(/you unlock the cell door/i, t0));
            await closeDlg();
        } finally {
            await pfm(false).catch(() => {});
        }
        await q.walk('to back exit', [{ x: BACK_EXIT.x + 1, z: BACK_EXIT.z + 1, tol: 1 }]);
        await op('back exit', BACK_EXIT, () => z() < 4000);

        await q.walk('to back rocks', [{ x: ROCKS_BACK.x, z: ROCKS_BACK.z + 1, tol: 0 }]);
        await op('back rocks', ROCKS_BACK, () => z() <= 3627);
        await q.walk('to troll rocks top', [{ x: ROCKS_S.x, z: ROCKS_S.z + 1, tol: 0 }]);
        await op('troll rocks down', ROCKS_S, () => z() <= 3611);
        await drinkPpotIfLow(q, 20);
        await secretWayDownFromTrollRocks(q);
        await q.walk('to smithy door', [{ x: 2921, z: 3570, tol: 0 }]);
        await q.openDoor('smithy door', 2921, 3571);
        await q.walk('into smithy', [{ x: 2921, z: 3573, tol: 1 }]);
        await q.talk('dunstan', /^dunstan$/i, [], () => questDone || q.has(ID.lawTalisman), DUNSTAN, 60);
        await q.waitUntil(() => questDone, 10);
    } finally {
        off();
    }
}

// =============================================================================
// 2. EADGAR'S RUSE (adapted from scripts/generated/quest-eadgar.ts + Falador Bank swap)
// =============================================================================
async function runEadgarsRuse(q: QuestCtx, h: RunnerContext['helpers'], resumeAtStep4 = false): Promise<void> {
    const PETE = { x: 2611, z: 3285 };
    const HATCH = { id: 4043, x: 2611, z: 3287 };
    const SANFEW = { x: 2897, z: 3426 };
    const SANFEW_STAIRS = { id: 1738, x: 2898, z: 3428 };
    const TEGID = { x: 2913, z: 3417 };
    const ROCKS_BACK = { id: 3748, x: 2833, z: 3628 };
    const SECRET = { id: 3762, x: 2827, z: 3647 };
    const L0_STAIRS = { id: 3788, x: 2852, z: 10106 };
    const PRISON_DOOR = { id: 3780, x: 2848, z: 10107 };
    const L1_STAIRS_TOP = { id: 3789, x: 2852, z: 10107 };
    const L1_STAIRS_S = { id: 3788, x: 2842, z: 10051 };
    const L2_STAIRS_N = { id: 3789, x: 2843, z: 10108 };
    const L1_KITCHEN_DOWN = { id: 3789, x: 2852, z: 10061 };
    const TOP_EXIT = { id: 3774, x: 2838, z: 10090 };
    const SH_DOOR = { id: 3771, x: 2839, z: 3689 };
    const CAVE_IN = { id: 3759, x: 2892, z: 3672 };
    const CAVE_OUT = { id: 3760, x: 2892, z: 10072 };
    const EADGAR = { x: 2890, z: 10086 };
    const BURNTMEAT = { x: 2844, z: 10057 };
    const DRAWERS = { id: 3816, x: 2852, z: 10049 };
    const RACK = { id: 3821, x: 2828, z: 10096 };
    const STORE_DOOR = { id: 3810, x: 2869, z: 10085 };
    const CRATE = { id: 3822, x: 2856, z: 10074 };

    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > 0) questDone = true; });
    try {
        const x = () => q.pos()?.worldX ?? 0;
        const z = () => q.pos()?.worldZ ?? 0;
        const lv = () => q.lvl();
        const loc = (l: { id: number; x: number; z: number }) => q.locAt(l.x, l.z) ?? q.findLoc((k: any) => k.id === l.id && Math.abs(k.x - l.x) <= 1 && Math.abs(k.z - l.z) <= 1) ?? l;
        const msgSince = (re: RegExp, t: number) => (q.st()?.gameMessages ?? []).some((m: any) => m.type === 0 && m.tick >= t && re.test(m.text));
        const closeDlg = async () => { if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 20); };
        const op = async (label: string, l: { id: number; x: number; z: number }, done: () => boolean, ticks = 15, tries = 5, opi = 1) => {
            await q.step(label, async () => { if (q.dialogOpen()) await closeDlg(); return q.opLoc(loc(l), opi); }, done, ticks, tries);
            await q.waitTicks(1);
        };
        const useLoc = async (label: string, item: number, l: { id: number; x: number; z: number }, done: () => boolean, ticks = 12) => {
            await q.step(label, async () => { if (q.dialogOpen()) await closeDlg(); return q.useOnLoc(item, loc(l)); }, done, ticks, 4);
            await closeDlg();
        };
        const useItem = async (label: string, a: number, b: number, done: () => boolean) => {
            await q.step(label, async () => { if (q.dialogOpen()) await closeDlg(); return q.useOnItem(a, b); }, done, 8, 4);
            await closeDlg();
        };
        const falador = async () => {
            await closeDlg();
            await teleWithStaff(q, h, 'falador teleport', 'magic:falador_teleport', 2965, 3378);
        };
        const MISSILES = 13;
        const missiles = async (on: boolean) => {
            const p: any = q.st()?.prayers;
            if (h.skillLvl(q, 'Prayer') < 40 || !!p?.activePrayers?.[MISSILES] === on || (on && (p?.prayerPoints ?? 0) <= 0)) return;
            await q.step(`missiles ${on}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: MISSILES, reason: 'SDK' }), () => !!(q.st() as any)?.prayers?.activePrayers?.[MISSILES] === on, 3, 3);
        };
        const toStronghold = async () => {
            await drinkPpotIfLow(q, 20);
            const gnHeld = ID.gamesNecklaces.find(id => q.has(id));
            if (gnHeld) {
                await rubGamesNecklaceToBurthorpe(q, gnHeld).catch(() => {});
            }
            await missiles(true);
            try {
                await secretWayUpToTrollRocks(q, { keepMissilesOn: true });
                await q.walk('to back rocks', [{ x: ROCKS_BACK.x, z: ROCKS_BACK.z - 1, tol: 0 }]);
                await op('back rocks', ROCKS_BACK, () => z() >= 3629);
                await q.walk('to secret door', [{ x: SECRET.x, z: SECRET.z - 1, tol: 1 }]);
                await op('secret door', SECRET, () => z() > 10000);
            } finally {
                await missiles(false).catch(() => {});
            }
        };
        const l0ToL1 = async () => {
            await q.walk('to l0 stairs', [{ x: L0_STAIRS.x, z: L0_STAIRS.z - 1, tol: 1 }]);
            await op('l0 stairs', L0_STAIRS, () => lv() === 1);
            await q.walk('to prison door in', [{ x: PRISON_DOOR.x, z: PRISON_DOOR.z, tol: 0 }]);
            await op('prison door out', PRISON_DOOR, () => x() < PRISON_DOOR.x);
        };
        const l1ToL0 = async () => {
            await q.walk('to prison door', [{ x: PRISON_DOOR.x - 1, z: PRISON_DOOR.z, tol: 0 }]);
            await op('prison door', PRISON_DOOR, () => x() >= PRISON_DOOR.x);
            await op('l1 stairs down', L1_STAIRS_TOP, () => lv() === 0);
        };
        const l1Out = async () => {
            await q.walk('to l1 stairs', [{ x: L1_STAIRS_S.x - 1, z: L1_STAIRS_S.z, tol: 1 }]);
            await op('l1 stairs up', L1_STAIRS_S, () => lv() === 2);
            await q.walk('to top exit', [{ x: TOP_EXIT.x - 1, z: TOP_EXIT.z, tol: 0 }]);
            await op('top exit', TOP_EXIT, () => z() < 4000);
        };
        const toEadgar = async () => {
            await q.walk('to eadgar cave', [{ x: CAVE_IN.x, z: CAVE_IN.z - 1, tol: 1 }]);
            await op('eadgar cave', CAVE_IN, () => z() > 10000 && lv() === 2);
        };
        const eadgarToL1 = async () => {
            await q.walk('to cave exit', [{ x: CAVE_OUT.x + 1, z: CAVE_OUT.z + 1, tol: 1 }]);
            await op('cave exit', CAVE_OUT, () => z() < 4000);
            await q.walk('to stronghold door', [{ x: SH_DOOR.x + 2, z: SH_DOOR.z, tol: 1 }]);
            await op('stronghold door', SH_DOOR, () => z() > 10000 && lv() === 2);
            await q.walk('to l2 stairs', [{ x: L2_STAIRS_N.x, z: L2_STAIRS_N.z - 1, tol: 1 }]);
            await op('l2 stairs', L2_STAIRS_N, () => lv() === 1);
        };
        const eadgar = async (label: string, pats: RegExp[], ok: () => boolean) => {
            await q.talk(label, /^eadgar$/i, [...pats, /no thanks, eadgar/i], ok, EADGAR, 100);
            await closeDlg();
        };
        const thistle = async () => {
            const SPOTS = [[2891, 3676], [2887, 3675], [2883, 3670], [2902, 3674], [2892, 3686]] as const;
            for (let i = 0; i < 12 && !q.has(ID.thistle); i++) {
                const n = q.npc(/^thistle$/i);
                if (!n) { const [sx, sz] = SPOTS[i % SPOTS.length]!; await q.walk('to thistle', [{ x: sx, z: sz, tol: 2 }]); continue; }
                const opi = (n.optionsWithIndex ?? []).find((o: any) => /pick/i.test(o.text))?.opIndex ?? (n.optionsWithIndex ?? [])[0]?.opIndex ?? 1;
                await q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: opi, reason: 'SDK' });
                await q.waitUntil(() => q.has(ID.thistle), 15);
            }
            if (!q.has(ID.thistle)) await q.fail('thistle');
            let lit = false;
            const tiles = ([[2895, 3672], [2894, 3676]] as const).slice().sort((a, b) => q.cheb(a[0], a[1]) - q.cheb(b[0], b[1]));
            for (const [fx, fz] of tiles) {
                await q.walk('to fire tile', [{ x: fx, z: fz, tol: 0 }]);
                const t0 = q.s.tick();
                await q.useOnItem(ID.tinderbox, ID.logs);
                await q.waitUntil(() => msgSince(/fire catches|can't light a fire/i, t0), 12);
                if (msgSince(/fire catches/i, t0)) { lit = true; break; }
            }
            if (!lit) await q.fail('fire');
            await q.waitTicks(2);
            const fire = () => q.findLoc((l: any) => /^fire$/i.test(l.name) && l.distance <= 3);
            await q.step('dry thistle', async () => { const f = fire(); if (f) await q.useOnLoc(ID.thistle, f); }, () => q.has(ID.dried), 10, 4);
            await closeDlg();
            await useItem('grind', ID.pestle, ID.dried, () => q.has(ID.ground));
        };

        if (!resumeAtStep4) {
            // 1. Pete + Parrot
            await q.talk('pete 1', /^parroty pete$/i, [/when did you add it/i], () => q.sawText(/vet had to nurse/i), PETE, 40);
            await q.talk('pete 2', /^parroty pete$/i, [/what do you feed them/i], () => q.sawText(/pineapple chunks/i), PETE, 40);
            await useItem('alco chunks', ID.chunks, ID.vodka, () => q.has(ID.alco));
            await q.walk('to hatch', [{ x: HATCH.x - 1, z: HATCH.z, tol: 1 }]);
            await useLoc('hatch', ID.alco, HATCH, () => q.has(ID.parrot), 15);
            await q.waitUntil(() => q.has(ID.parrot), 10);
            await falador();

            // 2. Sanfew
            await q.walk('to sanfew stairs', [{ x: SANFEW_STAIRS.x + 1, z: SANFEW_STAIRS.z + 1, tol: 1 }]);
            await q.climb('sanfew up', () => q.findLoc((l: any) => /stair/i.test(l.name) && l.distance <= 4), /climb-up|^climb$/i, () => lv() === 1);
            await q.talk('sanfew', /^sanfew$/i, [/any more work for me/i, /i'll do it/i], () => q.sawText(/thank you, adventurer/i), SANFEW, 60);
            await q.climb('sanfew down', () => q.findLoc((l: any) => /stair/i.test(l.name) && l.distance <= 4), /climb-down|^climb$/i, () => lv() === 0);
            await toStronghold();

            // 3. Burntmeat -> Thistle -> Eadgar -> Hide Parrot in Rack
            await l0ToL1();
            await q.talk('burntmeat 1', /^burntmeat$/i, [], () => q.sawText(/go fetch that for you then/i), BURNTMEAT, 60);
            await l1Out();
            await thistle();
            await toEadgar();
            await eadgar('eadgar 1', [], () => q.sawText(/first of all, i will need a parrot/i));
            await eadgar('eadgar 2', [], () => q.sawText(/that's the plan/i));
            await eadgarToL1();
            await l1ToL0();
            await q.walk('to rack', [{ x: RACK.x, z: RACK.z - 1, tol: 1 }]);
            const tRack = q.s.tick();
            await useLoc('hide parrot', ID.parrot, RACK, () => msgSince(/hide the parrot/i, tRack));

            // 4. Teleport Falador -> withdraw 1x Logs + 10x Grain + 5x Raw chicken at Falador West Bank -> Tegid!
            await falador();
            await q.walk('to falador west bank eadgar', [{ x: 2946, z: 3368, tol: 2 }]);
            await h.openBankChecked(q);
            await h.depositAllExceptIds(q, new Set([ID.coins, ID.ranarrUnf, ID.ground, ID.law, ID.air, ID.water, ID.earth, ID.fire, ID.staffAir, ID.staffFire, ID.ppot4, ID.ppot3, ID.ppot2, ID.ppot1, ...ID.gamesNecklaces, ...ALL_FOOD_IDS]));
            await h.withdrawIds(q, [
                { id: ID.logs, amount: 1 },
                { id: ID.grain, amount: 10 },
                { id: ID.chicken, amount: 5 },
            ]);
            await h.closeBankChecked(q);
        }

        // Talk to Eadgar with items -> Falador -> Tegid for Robe -> Eadgar!
        await toStronghold();
        await l0ToL1();
        await l1Out();
        await toEadgar();
        await eadgar('eadgar items', [], () => q.cnt(ID.grain) === 0 && q.sawText(/you now need/i));
        await falador();
        await q.talk('tegid', /^tegid$/i, [/sanfew won't be happy/i], () => q.has(ID.robe), TEGID, 60);
        await toStronghold();
        await l0ToL1();
        await l1Out();
        await toEadgar();

        // 7. Robe + Troll potion -> Rack -> Fake man -> Burntmeat -> Drawers -> Goutweed -> Sanfew
        await eadgar('eadgar robe', [], () => q.sawText(/back with that soon/i));
        await useItem('troll potion', ID.ground, ID.ranarrUnf, () => q.has(ID.potion));
        await eadgar('eadgar potion', [], () => !q.has(ID.potion));
        await eadgarToL1();
        await l1ToL0();
        await q.walk('to rack 2', [{ x: RACK.x, z: RACK.z - 1, tol: 1 }]);
        await op('rack', RACK, () => q.has(ID.parrot), 10);
        await closeDlg();
        await l0ToL1();
        await l1Out();
        await toEadgar();
        await eadgar('eadgar parrot', [], () => q.has(ID.fakeMan));

        await eadgarToL1();
        await q.walk('to burntmeat', [{ x: BURNTMEAT.x, z: BURNTMEAT.z + 1, tol: 2 }]);
        await q.talk('burntmeat 2', /^burntmeat$/i, [/i'll be going now/i], () => q.has(ID.burnt), BURNTMEAT, 60);
        await q.walk('to drawers', [{ x: DRAWERS.x, z: DRAWERS.z + 1, tol: 1 }]);
        for (let i = 0; i < 4 && !q.has(ID.storeKey); i++) {
            const d = q.findLoc((l: any) => /drawers/i.test(l.name) && Math.abs(l.x - DRAWERS.x) <= 2 && Math.abs(l.z - DRAWERS.z) <= 1);
            if (!d) { await q.waitTicks(1); continue; }
            await q.opLoc(d, q.opIndex(d, /search/i) === 1 && !(d.optionsWithIndex ?? []).some((o: any) => /search/i.test(o.text)) ? q.opIndex(d, /open/i) : q.opIndex(d, /search/i));
            await q.waitUntil(() => q.has(ID.storeKey), 6);
        }
        if (!q.has(ID.storeKey)) await q.fail('storeroom key');

        await q.walk('to kitchen stairs', [{ x: L1_KITCHEN_DOWN.x, z: L1_KITCHEN_DOWN.z - 1, tol: 1 }]);
        await op('kitchen stairs', L1_KITCHEN_DOWN, () => lv() === 0);
        await q.walk('to store door', [{ x: STORE_DOOR.x, z: STORE_DOOR.z - 1, tol: 0 }]);
        const tStore = q.s.tick();
        await op('store door', STORE_DOOR, () => msgSince(/you unlock the door/i, tStore) || z() >= STORE_DOOR.z);
        const outsideStore = () => z() < 10074 || (x() >= 2867 && z() < STORE_DOOR.z);
        for (let i = 0; i < 12 && !q.has(ID.goutweed); i++) {
            await q.guard('crate');
            if (q.dialogOpen()) await closeDlg();
            if (outsideStore()) {
                await q.walk('back to store door', [{ x: STORE_DOOR.x, z: STORE_DOOR.z - 1, tol: 0 }]);
                await op('store door back', STORE_DOOR, () => z() >= STORE_DOOR.z);
            }
            if (!(x() === CRATE.x && z() === CRATE.z + 1)) {
                if (i % 2 === 1) {
                    await q.s.direct({ type: 'walkTo', x: CRATE.x, z: CRATE.z + 1, running: true, reason: 'SDK' });
                    await q.waitUntil(() => x() === CRATE.x && z() === CRATE.z + 1, 25);
                } else {
                    await q.s.bot.walkTo(CRATE.x, CRATE.z + 1, 0, { timeout: 30_000 } as any).catch(() => undefined);
                }
            }
            if (x() === CRATE.x && z() === CRATE.z + 1) {
                await q.opLoc(loc(CRATE), 1);
                await q.waitUntil(() => q.has(ID.goutweed), 8);
            }
        }
        if (!q.has(ID.goutweed)) await q.fail('goutweed');
        await q.waitTicks(4);
        await falador();
        await q.walk('to sanfew stairs 2', [{ x: SANFEW_STAIRS.x + 1, z: SANFEW_STAIRS.z + 1, tol: 1 }]);
        await q.climb('sanfew up 2', () => q.findLoc((l: any) => /stair/i.test(l.name) && l.distance <= 4), /climb-up|^climb$/i, () => lv() === 1);
        await q.talk('sanfew end', /^sanfew$/i, [], () => questDone, SANFEW, 60);
        await q.waitUntil(() => questDone, 10);
    } finally {
        off();
    }
}

// =============================================================================
// 3. TROLL ROMANCE (adapted from scripts/generated/quest-trolllove.ts)
// =============================================================================
async function runTrollRomance(q: QuestCtx, h: RunnerContext['helpers']): Promise<void> {
    const UG = { x: 2827, z: 10064 };
    const AGA = { x: 2828, z: 10104 };
    const ARRG = { x: 2828, z: 10095 };
    const TENZING = { x: 2820, z: 3556 };
    const DUNSTAN = { x: 2919, z: 3574 };
    const PRISON_DOOR = { id: 3780, x: 2848, z: 10107 };
    const L1_STAIRS = { id: 3789, x: 2852, z: 10107 };
    const BACK_EXIT = { id: 3761, x: 2823, z: 10048 };
    const ROCKS_BACK = { id: 3748, x: 2833, z: 3628 };
    const ROCKS_S = { id: 3748, x: 2856, z: 3612 };
    const STILE = { id: 3730, x: 2817, z: 3562 };
    const TENZING_BACK = { id: 3746, x: 2820, z: 3557 };
    const TENZING_DOOR = { id: 3745, x: 2822, z: 3555 };
    const CAVE_IN = { id: 5007, x: 2820, z: 3743 };
    const CREVASSE = { id: 5025, x: 2772, z: 10233 };
    const BARRIER_1 = { id: 5015, x: 2772, z: 3835 };
    const BARRIER_2 = { id: 5015, x: 2785, z: 3771 };
    const FLOWERS = 5006;
    const SH_DOOR = { id: 3771, x: 2839, z: 3689 };
    const L2_STAIRS_N = { id: 3789, x: 2843, z: 10108 };
    const TROLLHEIM = { x: 2890, z: 3679 };
    const PFM = 14;

    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > 0) questDone = true; });
    try {
        const x = () => q.pos()?.worldX ?? 0;
        const z = () => q.pos()?.worldZ ?? 0;
        const lv = () => q.lvl();
        const worn = (id: number) => (q.st()?.equipment ?? []).some((e: any) => e?.id === id);
        const loc = (l: { id: number; x: number; z: number }) => q.locAt(l.x, l.z) ?? q.findLoc((k: any) => k.id === l.id && Math.abs(k.x - l.x) <= 1 && Math.abs(k.z - l.z) <= 1) ?? l;
        const closeDlg = async () => { if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 20); };
        const op = async (label: string, l: { id: number; x: number; z: number }, done: () => boolean, ticks = 15, tries = 5) => {
            await q.step(label, async () => { if (q.dialogOpen()) await closeDlg(); return q.opLoc(loc(l), 1); }, done, ticks, tries);
            await q.waitTicks(1);
        };
        const useItem = async (label: string, a: number, b: number, done: () => boolean) => {
            await q.step(label, async () => { if (q.dialogOpen()) await closeDlg(); return q.useOnItem(a, b); }, done, 8, 4);
            await closeDlg();
        };
        const wield = async (id: number) => {
            if (worn(id) || !q.has(id)) return;
            const opi = (q.inv().find((i: any) => i.id === id)?.optionsWithIndex ?? []).find((o: any) => /wield|wear|ride/i.test(o.text))?.opIndex ?? 2;
            await q.step(`wield ${id}`, () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(id)!, optionIndex: opi, reason: 'SDK' }), () => worn(id), 4, 3);
        };
        const pfm = async (on: boolean) => {
            const p: any = q.st()?.prayers;
            if (!!p?.activePrayers?.[PFM] === on || (on && (p?.prayerPoints ?? 0) <= 0)) return;
            await q.step(`pfm ${on}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' }), () => !!(q.st() as any)?.prayers?.activePrayers?.[PFM] === on, 3, 3);
        };
        const trollheim = async () => {
            await closeDlg();
            await teleWithStaff(q, h, 'trollheim teleport', 'magic:trollheim_teleport', TROLLHEIM.x, TROLLHEIM.z);
        };
        const toLevel1 = async () => {
            await q.walk('to stronghold door', [{ x: SH_DOOR.x + 2, z: SH_DOOR.z, tol: 1 }]);
            await op('stronghold door', SH_DOOR, () => z() > 10000 && lv() === 2);
            await q.walk('to l2 stairs', [{ x: L2_STAIRS_N.x, z: L2_STAIRS_N.z - 1, tol: 1 }]);
            await op('l2 stairs', L2_STAIRS_N, () => lv() === 1);
        };
        const ug = async (label: string, pats: RegExp[], ok: () => boolean) => {
            await q.talk(label, /^ug$/i, pats, ok, UG, 80);
            await closeDlg();
        };

        await ug('ug 1', [/awww, you poor troll/i, /don't worry now/i], () => q.sawText(/maybe ug not eat you/i));
        await q.talk('aga', /^aga$/i, [/love life/i, /i've got to go/i], () => q.sawText(/he will get trollweiss/i), AGA, 80);
        await closeDlg();

        await q.walk('to prison door', [{ x: PRISON_DOOR.x - 1, z: PRISON_DOOR.z, tol: 0 }]);
        await op('prison door', PRISON_DOOR, () => x() >= PRISON_DOOR.x);
        await op('l1 stairs down', L1_STAIRS, () => lv() === 0);
        await q.walk('to back exit', [{ x: BACK_EXIT.x + 1, z: BACK_EXIT.z + 1, tol: 1 }]);
        await op('back exit', BACK_EXIT, () => z() < 4000);
        await q.walk('to back rocks', [{ x: ROCKS_BACK.x, z: ROCKS_BACK.z + 1, tol: 0 }]);
        await op('back rocks', ROCKS_BACK, () => z() <= 3627);
        await q.walk('to troll rocks top', [{ x: ROCKS_S.x, z: ROCKS_S.z + 1, tol: 0 }]);
        await op('troll rocks down', ROCKS_S, () => z() <= 3611);
        await q.walk('secret way', [{ x: 2843, z: 3606, tol: 2 }, { x: 2830, z: 3594, tol: 2 }, { x: 2817, z: 3584, tol: 2 }, { x: STILE.x, z: STILE.z + 2, tol: 0 }]);
        await op('stile', STILE, () => z() < STILE.z, 12);
        await q.walk('to back door', [{ x: TENZING_BACK.x, z: TENZING_BACK.z + 1, tol: 0 }]);
        await op('back door', TENZING_BACK, () => z() <= TENZING_BACK.z, 10);
        await q.talk('tenzing', /^tenzing$/i, [/where i can find trollweiss/i, /what would i need to make such a sled/i], () => q.sawText(/why don't you ask dunstan/i), TENZING, 100);
        await closeDlg();
        await q.walk('to tenzing door in', [{ x: TENZING_DOOR.x, z: TENZING_DOOR.z, tol: 0 }]);
        await op('tenzing door out', TENZING_DOOR, () => x() > TENZING_DOOR.x, 10);
        await q.walk('to smithy door', [{ x: 2921, z: 3570, tol: 0 }]);
        await q.openDoor('smithy door', 2921, 3571);
        await q.walk('into smithy', [{ x: 2921, z: 3573, tol: 1 }]);
        await q.talk('dunstan 1', /^dunstan$/i, [/i need a sled/i, /^yes\.?$/i], () => q.sawText(/designs ready/i), DUNSTAN, 80);
        await closeDlg();
        await q.talk('dunstan 2', /^dunstan$/i, [/where can i get wax from/i, /see you/i], () => q.has(ID.sled), DUNSTAN, 80);
        await closeDlg();
        await useItem('sled wax', ID.swampTar, ID.wax, () => q.has(ID.sledWax));
        await useItem('wax sled', ID.sled, ID.sledWax, () => q.has(ID.sledWaxed));

        await trollheim();
        await q.walk('to ice cave', [{ x: CAVE_IN.x + 2, z: CAVE_IN.z, tol: 1 }]);
        await op('ice cave', CAVE_IN, () => z() > 10000);
        await drinkPpotIfLow(q, 20);
        await pfm(true);
        try {
            await q.walk('to crevasse', [
                { x: 2778, z: 10211, tol: 2 },
                { x: 2792, z: 10212, tol: 2 },
                { x: 2799, z: 10216, tol: 2 },
                { x: 2799, z: 10224, tol: 2 },
                { x: 2794, z: 10230, tol: 2 },
                { x: CREVASSE.x, z: CREVASSE.z - 1, tol: 1 },
            ]);
            await op('crevasse', CREVASSE, () => z() < 4000);
        } finally {
            await pfm(false).catch(() => {});
        }
        await q.walk('to barrier 1', [{ x: BARRIER_1.x, z: BARRIER_1.z + 1, tol: 0 }]);
        await wield(ID.sledWaxed);
        const s11SledGuard = createOwnKillLootGuard();
        s11SledGuard.recordSelfTile(2799, 3794, 0, q.T(), ID.sledWaxed);
        await op('ride 1', BARRIER_1, () => z() <= 3800, 40, 3);
        await q.waitUntil(() => q.near(2790, 3794, 0) || q.near(2799, 3794, 0), 30);
        if (q.near(2799, 3794, 1)) {
            await q.waitTicks(4);
            await closeDlg();
            const curPos = q.pos();
            if (curPos) s11SledGuard.recordSelfTile(curPos.worldX, curPos.worldZ, curPos.level ?? 0, q.T(), ID.sledWaxed);
            s11SledGuard.recordSelfTile(2799, 3794, 0, q.T(), ID.sledWaxed);
            for (let i = 0; i < 10 && !q.has(ID.sledWaxed) && !worn(ID.sledWaxed); i++) {
                if (i % 3 === 0) await pickupSafeGroundItem(q, s11SledGuard, ID.sledWaxed, { timeoutTicks: 4 });
                await q.waitTicks(1);
            }
        }
        for (let i = 0; i < 6 && !q.has(ID.flower); i++) {
            await q.guard('trollweiss');
            const f = q.findLoc((l: any) => l.id === FLOWERS);
            if (!f) { await q.walk('to flowers', [{ x: 2780, z: 3782, tol: 1 }]); continue; }
            await q.opLoc(f, (f.optionsWithIndex ?? []).find((o: any) => /pick/i.test(o.text))?.opIndex ?? 2);
            await q.waitUntil(() => q.has(ID.flower), 20);
        }
        if (!q.has(ID.flower)) await q.fail('trollweiss');
        await q.walk('to barrier 2', [{ x: BARRIER_2.x, z: BARRIER_2.z + 1, tol: 0 }]);
        await wield(ID.sledWaxed);
        await op('ride 2', BARRIER_2, () => z() <= 3740, 50, 3);
        await q.waitUntil(() => q.near(2794, 3719, 0), 30);

        await equipBestOwned(q, [ID.dragonLong, ID.dragonMace, ID.excalibur]);
        await wield(ID.dfs);
        await trollheim();
        await toLevel1();
        await ug('ug flower', [], () => !q.has(ID.flower) && q.sawText(/ok i'll do it/i));

        await equipBestOwned(q, [ID.dragonLong, ID.dragonMace, ID.excalibur]);
        await wield(ID.dfs);
        await drinkPpotIfLow(q, 25);
        const busyTrollUntil = new Map<number, number>();
        const fightXp = () => ['Attack', 'Strength', 'Defence', 'Ranged', 'Magic'].reduce((sum, k) => sum + q.xp(k), 0);
        const attacker = () => (q.st()?.nearbyNpcs ?? []).find((n: any) =>
            n.inCombat && n.distance <= 3 && !/^(arrg|ug|aga)$/i.test(n.name)
            && (busyTrollUntil.get(n.index) ?? 0) <= q.T()
            && (n.optionsWithIndex ?? []).some((o: any) => /attack/i.test(o.text)));
        for (let i = 0; i < 8 && z() > 4000; i++) {
            await q.guard('arrg talk');
            let zeroDmgRounds = 0;
            let lastTargetIdx = -1;
            for (let k = 0; k < 10; k++) {
                const a = attacker();
                if (!a) break;
                if (a.index !== lastTargetIdx) {
                    lastTargetIdx = a.index;
                    zeroDmgRounds = 0;
                }
                const xp0 = fightXp();
                const hp0 = a.hp;
                await q.attack(a);
                await q.waitUntil(() => {
                    const cur = (q.st()?.nearbyNpcs ?? []).find((m: any) => m.index === a.index);
                    return !cur || cur.hp === 0 || (typeof hp0 === 'number' && typeof cur.hp === 'number' && cur.hp < hp0) || fightXp() > xp0;
                }, 6);
                const after = (q.st()?.nearbyNpcs ?? []).find((m: any) => m.index === a.index);
                const dealtDmg = !after || after.hp === 0 || fightXp() > xp0 || (typeof hp0 === 'number' && typeof after.hp === 'number' && after.hp < hp0);
                if (dealtDmg) {
                    zeroDmgRounds = 0;
                } else if (++zeroDmgRounds >= 2) {
                    busyTrollUntil.set(a.index, q.T() + 40);
                    zeroDmgRounds = 0;
                }
            }
            const n = q.npc(/^arrg$/i);
            if (!n) { await q.walk('to arrg', [{ x: ARRG.x, z: ARRG.z - 1, tol: 2 }]); continue; }
            await q.talkTo(n);
            await q.waitUntil(() => q.dialogOpen(), 20);
            let shut = 0;
            await q.converse([/i am here to kill you/i], () => { shut = q.dialogOpen() ? 0 : shut + 1; return z() < 4000 || shut >= 10; }, 80);
        }
        if (z() > 4000) await q.fail('arrg talk');
        await closeDlg();
        const arrgFlicker = createPrayerFlicker(PFM);
        try {
            let seen = false, gone = 0;
            const t1 = q.T();
            while (gone < 3 && q.T() - t1 < 500) {
                await q.guard('arrg');
                await arrgFlicker.tick(q, true);
                if (q.dialogOpen()) { await closeDlg(); continue; }
                const n = q.npc(/^arrg$/i);
                if (!n) { if (seen) gone++; await q.waitTicks(1); continue; }
                seen = true; gone = 0;
                if (!(n.optionsWithIndex ?? []).some((o: any) => /attack/i.test(o.text)) && n.distance > 6) { await q.waitTicks(1); continue; }
                await maybeTriggerWeaponSpecial(q);
                await q.attack(n);
                for (let wt = 0; wt < 6 && q.npc(/^arrg$/i) && !q.dialogOpen(); wt++) {
                    await q.waitTicks(1);
                    await arrgFlicker.tick(q, true);
                }
            }
            await arrgFlicker.tick(q, false);
            if (gone < 3) await q.fail('arrg');
        } finally {
            await pfm(false).catch(() => {});
        }
        await q.waitTicks(2);
        await trollheim();
        await toLevel1();
        await ug('ug end', [], () => questDone);
        await q.waitUntil(() => questDone, 10);
    } finally {
        off();
    }
}

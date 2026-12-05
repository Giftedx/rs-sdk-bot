// Strict Ironman live run, quest sweep 10 (stage module for run-module.ts): its receipt passes at 124 quest points or
// more (stage-receipt.ts).

import type { RunnerContext, QuestCtx } from '../ironman-live-test/runner';
import {
    GLOBAL_IRONMAN_STACKABLE_LOOT,
    PICKAXE_IDS,
    batchProcess5PerTick,
    bestOwnedPickaxeId,
    buyShopResilient,
    combatCastOrMelee,
    createOwnKillLootGuard,
    createPrayerFlicker,
    ensureBestPickaxe,
    ensureTransportWarchest,
    equipBestOwned,
    fastKillAndLoot,
    fastMineRock,
    findNearestBank,
    isNpcTargetingMe,
    isNpcTargetingOtherPlayer,
    isPlayerTargetingNpc,
    pickaxeTierById,
    pickupSafeGroundItem,
    rechargePrayerOptimal,
    resolveSelfSlot,
    runecraftRunePack,
    safeEscapeCombat,
    safeTeleWithStaff,
    type FixedGroundSpawn,
} from './live-safety';
import { dropSlotsBurst } from '../../packages/workers/src/gather/knife-reset';
import { componentId } from '../../packages/core/src/logout';
import { waitTicks } from '../../packages/core/src/ticks';
import { priestPerilJournalStage } from '../../packages/core/src/guild-facts';
import { readQuestJournalStage } from '../../scripts/generated/quest-lib';

const SWEEP = 10;

const ID = {
    coins: 995,
    shark: 385,
    lobster: 379,
    tuna: 361,
    chocSlice: 1901,
    trout: 333,
    cake: 1891,
    cake23: 1893,
    cakeSlice: 1895,
    // Runes & staves
    air: 556,
    water: 555,
    earth: 557,
    fire: 554,
    death: 560,
    nature: 561,
    blood: 565,
    law: 563,
    staffAir: 1381,
    staffFire: 1387,
    zamorakStaff: 2417,
    // Gear
    excalibur: 35,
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
    ghostspeak: 552,
    // Priest in Peril
    bucket: 1925,
    ess: 1436,
    goldKey: 2944,
    ironKey: 2945,
    murky: 2953,
    blessedWater: 2954,
    wolfbane: 2952,
    // Nature Spirit
    sickleMould: 2976,
    silverOre: 442,
    silverBar: 2355,
    silverSickle: 2961,
    blessedSickle: 2963,
    pouchEmpty: 2957,
    pouch: 2958,
    bowl: 2964,
    mirror: 2966,
    nsJournal: 2967,
    spell: 2968,
    usedSpell: 2969,
    mushroom: 2970,
    stem: 2972,
    pear: 2974,
    applePie: 2323,
    meatPie: 2327,
    // Shades of Mortton
    serumBook: 3395,
    remains: 3396,
    serum: [3414, 3412, 3410, 3408],
    tarromin: 253,
    ranarrWeed: 257,
    ranarrUnf: 99,
    vialWater: 227,
    ashes: 592,
    tarrominUnf: 95,
    plank: 960,
    brick: 3420,
    paste: 1941,
    hammer: 2347,
    tinderbox: 590,
    logs: 1511,
    bronzeAxe: 1351,
    steelAxe: 1353,
    olive: [3424, 3422, 3426, 3428],
    sacred: [3432, 3430, 3434, 3436],
    pyreLogs: 3438,
    // Myreque
    nails: 1539,
    steelBar: 2353,
    steelDagger: 1207,
    steelMace: 1424,
    steelSword: 1281,
    steelLongsword: 1295,
    steelWarhammer: 1339,
    // Haunted Mine
    liftKey: 4078,
    rewardKey: 4077,
    fungus: 4075,
    chisel: 1755,
    salveShard: 4082,
    // Tools & Regicide messenger scroll
    pickaxe: 1265,
    ironOre: 440,
    coal: 453,
    ironBar: 2351,
    kingsSummons: 3206,
};

const ALL_COMPLETED_BEFORE_S10 = [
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
];

function bankCount(q: QuestCtx, id: number): number {
    const b = (q.st()?.bank?.items ?? []).find((x: any) => x.id === id);
    return b?.count ?? 0;
}

const ALL_FOOD_IDS = [
    ID.shark,
    ID.lobster,
    ID.tuna,
    ID.cake,
    ID.chocSlice,
    ID.trout,
    ID.cake23,
    ID.cakeSlice,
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

function wantsAirStaff(q: QuestCtx, minAir = 25): boolean {
    return (q.cnt(ID.air) + bankCount(q, ID.air)) < minAir
        && (bankCount(q, ID.staffAir) > 0 || q.has(ID.staffAir) || q.s.sdk.getEquipment().some((e: any) => e.id === ID.staffAir));
}

async function teleWithAirStaff(q: QuestCtx, _h: RunnerContext['helpers'], label: string, spell: string, tx: number, tz: number): Promise<void> {
    await safeTeleWithStaff(q, label, spell, tx, tz, {
        onFallbackWalk: async () => {
            if ((q.pos()?.worldZ ?? 0) > 9000 && q.near(2910, 9825, 80)) {
                await q.walk('to taverley exit ladder s10', [{ x: 2884, z: 9798, tol: 2 }]);
                await q.climb('taverley exit ladder s10', () => q.locAt(2884, 9797, /ladder/i) ?? { id: 1755, x: 2884, z: 9797 }, /climb-up/i, () => (q.pos()?.worldZ ?? 9999) < 9000);
            }
            await q.walk(`${label} walk`, [{ x: tx, z: tz, tol: 4 }]);
        },
    });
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
        // TRIP A: PRIEST IN PERIL + NATURE SPIRIT + SHADES OF MORT'TON (114 -> 120 QP)
        // =====================================================================
        if (!(
            h.questStateOf({ s } as any, 'Priest in Peril') === 'complete'
            && h.questStateOf({ s } as any, 'Nature Spirit') === 'complete'
            && h.questStateOf({ s } as any, 'Shades of Mortton') === 'complete'
        )) {
        {
            const q = await ctx.openQuest({
                session: s,
                cap: 15000,
                eatAt: 42,
                food: [...ALL_FOOD_IDS, ID.applePie, ID.meatPie],
                lumbridgeOk: true,
                burst: true,
            });
            try {
                const pipDone = h.questStateOf(q, 'Priest in Peril') === 'complete';
                const nsDone = h.questStateOf(q, 'Nature Spirit') === 'complete';
                const haveMortMyreKitOnSelf = (pipDone
                    && (q.has(ID.silverSickle) || q.has(ID.blessedSickle))
                    && q.cnt(ID.vialWater) >= 2
                    && q.cnt(ID.ashes) >= 2
                    && q.has(ID.logs)
                    && q.has(ID.tinderbox)
                    && q.has(ID.hammer)
                    && (q.has(ID.ghostspeak) || q.s.sdk.getEquipment().some((e: any) => e.id === ID.ghostspeak)))
                    || (nsDone
                        && (q.has(ID.serumBook) || ID.serum.some(id => q.has(id)))
                        && q.has(ID.logs)
                        && q.has(ID.tinderbox)
                        && q.has(ID.hammer));
                if (!haveMortMyreKitOnSelf) {
                // Teleport to Varrock East Bank (withdraw tele runes / Staff of air at nearest bank if starting without runes)
                if (!q.near(3253, 3420, 30)) {
                    const startBank = findNearestBank(q);
                    if (q.cheb(startBank.x, startBank.z) <= 65 && (!q.has(ID.law) || !q.has(ID.fire) || (q.cnt(ID.air) < 3 && !q.has(ID.staffAir)))) {
                        await q.walk(`to ${startBank.name} start s10`, [{ x: startBank.x, z: startBank.z, tol: 2 }]);
                        await h.openBankChecked(q);
                        await h.depositAllExceptIds(q, new Set([ID.coins]));
                        await h.withdrawIds(q, [
                            ...(wantsAirStaff(q, 6) ? [{ id: ID.staffAir, amount: 1 }] : []),
                            { id: ID.law, amount: Math.min(2, bankCount(q, ID.law)) },
                            { id: ID.air, amount: Math.min(6, bankCount(q, ID.air)) },
                            { id: ID.fire, amount: Math.min(2, bankCount(q, ID.fire)) },
                        ]);
                        await h.closeBankChecked(q);
                    }
                    await teleWithAirStaff(q, h, 'varrock tele start s10', 'magic:varrock_teleport', 3212, 3424);
                }
                await q.walk('to varrock east bank s10', [{ x: 3253, z: 3420, tol: 2 }]);
                await ensureTransportWarchest(q, {
                    minLaw: 25,
                    minNature: 15,
                    minDuelCharges: 4,
                    minGamesCharges: 4,
                    reopenBank: true,
                }).catch((err) => console.log(`WARN s10 warchest non-fatal: ${err instanceof Error ? err.message : String(err)}`));
                await h.openBankChecked(q);
                await h.depositAllExceptIds(q, new Set([ID.coins]));

                // Check Rune Essence (50x) and Silver Sickle (1x)
                const needEss = !pipDone && bankCount(q, ID.ess) < 50;
                const needSickle = bankCount(q, ID.silverSickle) < 1 && bankCount(q, ID.blessedSickle) < 1;

                if (needEss) {
                    h.recordDiscrepancy(
                        SWEEP,
                        'Priest in Peril Essence',
                        '50x unnoted Rune essence ready in bank',
                        `Bank has ${bankCount(q, ID.ess)} Rune essence — mining 50x via Aubury`,
                        'route',
                        q.T(),
                    );
                    const s10EssPick = bestOwnedPickaxeId(q) ?? ID.pickaxe;
                    const s10Tier = pickaxeTierById(s10EssPick);
                    await h.withdrawIds(q, [{ id: s10EssPick, amount: 1 }]);
                    await h.closeBankChecked(q);
                    if (s10Tier && h.skillLvl(q, 'Mining') >= s10Tier.minMining && h.skillLvl(q, 'Attack') >= s10Tier.minAttack) {
                        await h.equipById(q, s10EssPick).catch(() => {});
                    }
                    await mineFiftyEssence(q, h);
                    for (const eq of [...(q.s.sdk.getEquipment() ?? [])]) {
                        if (eq && PICKAXE_IDS.includes(eq.id)) {
                            await q.s.bot.unequipItem(eq).catch(() => {});
                            await waitTicks(q.s, 1);
                        }
                    }
                    await h.openBankChecked(q);
                    await h.depositAllExceptIds(q, new Set([ID.coins]));
                }

                if (needSickle) {
                    h.recordDiscrepancy(
                        SWEEP,
                        'Nature Spirit Silver Sickle',
                        'Silver sickle already owned in bank',
                        'Silver sickle missing from S1-8 bank/guide — crafting via Al Kharid Dommik + Silver rock + Furnace',
                        'bug',
                        q.T(),
                    );
                    await h.withdrawIds(q, [
                        ...(wantsAirStaff(q) ? [{ id: ID.staffAir, amount: 1 }] : []),
                        { id: bestOwnedPickaxeId(q) ?? ID.pickaxe, amount: 1 },
                        { id: ID.law, amount: Math.min(5, q.cnt(ID.law) + bankCount(q, ID.law)) },
                        { id: ID.air, amount: Math.min(25, q.cnt(ID.air) + bankCount(q, ID.air)) },
                        { id: ID.fire, amount: Math.min(10, q.cnt(ID.fire) + bankCount(q, ID.fire)) },
                    ]);
                    if (bankCount(q, ID.sickleMould) > 0) await h.withdrawIds(q, [{ id: ID.sickleMould, amount: 1 }]);
                    await h.closeBankChecked(q);
                    await craftSilverSickle(q, h);
                    await teleWithAirStaff(q, h, 'varrock tele after sickle', 'magic:varrock_teleport', 3212, 3424);
                    await q.walk('to varrock east bank after sickle', [{ x: 3253, z: 3420, tol: 2 }]);
                    await h.openBankChecked(q);
                    await h.depositAllExceptIds(q, new Set([ID.coins]));
                }

                // Ensure Bucket (1925) is in bank for Priest in Peril (UPass drops 1 in S9)
                if (!pipDone && bankCount(q, ID.bucket) < 1) {
                    await h.closeBankChecked(q);
                    await q.walk('to varrock general store s10', [{ x: 3217, z: 3415, tol: 2 }]);
                    await buyShopResilient(q, /^shop\s*(keeper|assistant)$/i, [
                        { nameOrRe: /^bucket$/i, id: ID.bucket, wantTotal: q.cnt(ID.bucket) + 1, stackable: false },
                    ]);
                    if (!q.has(ID.bucket)) throw new Error('Failed buying Bucket at Varrock General Store');
                    await q.walk('to varrock east bank bucket s10', [{ x: 3253, z: 3420, tol: 2 }]);
                    await h.openBankChecked(q);
                    await h.depositAllExceptIds(q, new Set([ID.coins]));
                }

                // Ensure 2x Vial of water (227) are in bank for Shades of Mortton (fill existing empty Vial(229)s at Varrock Fountain first)
                let needVialWater = Math.max(0, 2 - bankCount(q, ID.vialWater));
                if (needVialWater > 0 && bankCount(q, 229) > 0) {
                    const fillCount = Math.min(needVialWater, bankCount(q, 229));
                    await h.withdrawIds(q, [{ id: 229, amount: fillCount }]);
                    await h.closeBankChecked(q);
                    await q.walk('to varrock fountain vial s10', [{ x: 3237, z: 3434, tol: 2 }]);
                    for (let k = 0; k < fillCount && q.has(229); k++) {
                        const beforeW = q.cnt(ID.vialWater);
                        await q.step('fill vial varrock fountain', () => q.useOnLoc(229, q.findLoc(l => l.id === 879 || /fountain/i.test(l.name ?? '')) ?? { id: 879, x: 3238, z: 3434 }), () => q.cnt(ID.vialWater) > beforeW, 10, 3);
                    }
                    await q.walk('to varrock east bank after fill vial s10', [{ x: 3253, z: 3420, tol: 2 }]);
                    await h.openBankChecked(q);
                    await h.depositAllExceptIds(q, new Set([ID.coins]));
                    needVialWater = Math.max(0, 2 - bankCount(q, ID.vialWater));
                }
                if (needVialWater > 0) {
                    h.recordDiscrepancy(
                        SWEEP,
                        'Shades of Mortton Vials of Water',
                        '2x Vial of water ready in bank',
                        `Bank holds ${bankCount(q, ID.vialWater)} Vial of water — buying x${needVialWater} at Ardy Aemad`,
                        'bug',
                        q.T(),
                    );
                    await h.withdrawIds(q, [
                        ...(wantsAirStaff(q) ? [{ id: ID.staffAir, amount: 1 }] : []),
                        { id: ID.law, amount: Math.min(4, bankCount(q, ID.law)) },
                        { id: ID.air, amount: Math.min(15, bankCount(q, ID.air)) },
                        { id: ID.fire, amount: Math.min(10, bankCount(q, ID.fire)) },
                        { id: ID.water, amount: Math.min(5, bankCount(q, ID.water)) },
                    ]);
                    await h.closeBankChecked(q);
                    await teleWithAirStaff(q, h, 'ardy tele vial water', 'magic:ardougne_teleport', 2661, 3301);
                    await q.walk('to ardy aemad vial water', [{ x: 2613, z: 3294, tol: 2 }]);
                    await buyShopResilient(q, /^aemad|kortan$/i, [
                        { nameOrRe: /^vial of water$/i, id: ID.vialWater, wantTotal: q.cnt(ID.vialWater) + needVialWater, stackable: false },
                    ]);
                    if (q.cnt(ID.vialWater) < needVialWater && q.canCast('magic:falador_teleport')) {
                        const needEmpty = needVialWater - q.cnt(ID.vialWater);
                        await teleWithAirStaff(q, h, 'fally tele jatix s10', 'magic:falador_teleport', 2965, 3378);
                        await q.walk('to jatix s10', [{ x: 2899, z: 3427, tol: 2 }]);
                        if (!q.st()?.shop?.isOpen) {
                            const r = await q.s.bot.openShop(/^jatix$/i).catch(() => ({ success: false }));
                            if (!r?.success && !q.st()?.shop?.isOpen) {
                                await q.talk('jatix dialog s10', /^jatix$/i, [/what are you selling/i], () => !!q.st()?.shop?.isOpen, { x: 2899, z: 3427 }, 20).catch(() => {});
                            }
                        }
                        await buyShopResilient(q, /^jatix$/i, [
                            { nameOrRe: /^vial$/i, id: 229, wantTotal: q.cnt(229) + needEmpty, stackable: false },
                        ]);
                        if (q.has(229)) {
                            await q.walk('to taverley fountain s10', [{ x: 2892, z: 3437, tol: 2 }]);
                            for (let k = 0; k < needEmpty && q.has(229); k++) {
                                const beforeW = q.cnt(ID.vialWater);
                                await q.step('fill vial at watersource', () => q.useOnLoc(229, q.findLoc(l => l.id === 879 || /fountain/i.test(l.name ?? '')) ?? { id: 879, x: 2891, z: 3438 }), () => q.cnt(ID.vialWater) > beforeW, 10, 3);
                            }
                        }
                    }
                    if (q.cnt(ID.vialWater) < needVialWater) throw new Error('Failed buying Vial of water at Aemad/Jatix');
                    await teleWithAirStaff(q, h, 'varrock tele after vial water', 'magic:varrock_teleport', 3212, 3424);
                    await q.walk('to varrock east bank vial water', [{ x: 3253, z: 3420, tol: 2 }]);
                    await h.openBankChecked(q);
                    await h.depositAllExceptIds(q, new Set([ID.coins]));
                }

                // Reclaim Ghostspeak amulet (552) from Father Urhney if missing (required for Nature Spirit)
                const hasGhostspeak = bankCount(q, ID.ghostspeak) > 0 || q.has(ID.ghostspeak) || q.s.sdk.getEquipment().some((e: any) => e.id === ID.ghostspeak);
                if (!hasGhostspeak) {
                    h.recordDiscrepancy(
                        SWEEP,
                        'Nature Spirit Ghostspeak Amulet',
                        'Ghostspeak amulet (552) ready in bank',
                        'Ghostspeak amulet missing from bank — reclaiming from Father Urhney in Lumbridge Swamp',
                        'bug',
                        q.T(),
                    );
                    await h.withdrawIds(q, [
                        ...(wantsAirStaff(q) ? [{ id: ID.staffAir, amount: 1 }] : []),
                        { id: ID.law, amount: Math.min(4, bankCount(q, ID.law)) },
                        { id: ID.air, amount: Math.min(12, bankCount(q, ID.air)) },
                        { id: ID.earth, amount: Math.min(2, bankCount(q, ID.earth)) },
                        { id: ID.fire, amount: Math.min(2, bankCount(q, ID.fire)) },
                    ]);
                    await h.closeBankChecked(q);
                    await teleWithAirStaff(q, h, 'lumbridge tele urhney s10', 'magic:lumbridge_teleport', 3221, 3218);
                    await q.walk('to urhney door s10', [{ x: 3234, z: 3157, tol: 1 }]);
                    await q.openDoor('urhney door s10', 3234, 3156);
                    await q.talk('urhney reclaim s10', /^father urhney$/i, [/i've lost the amulet/i], () => q.has(ID.ghostspeak), { x: 3235, z: 3153 }, 50);
                    await teleWithAirStaff(q, h, 'varrock tele post urhney s10', 'magic:varrock_teleport', 3212, 3424);
                    await q.walk('to varrock east bank post urhney s10', [{ x: 3253, z: 3420, tol: 2 }]);
                    await h.openBankChecked(q);
                    await h.depositAllExceptIds(q, new Set([ID.coins]));
                }

                // Ensure Ashes (2x) and Logs (2x: 1 S10 + 1 S11) are in bank
                const needAshes = Math.max(0, 2 - bankCount(q, ID.ashes));
                const needLogs = Math.max(0, 2 - bankCount(q, ID.logs));
                if (needAshes > 0 || needLogs > 0) {
                    if (needAshes > 0) {
                        h.recordDiscrepancy(
                            SWEEP,
                            'Shades of Mortton Ashes',
                            '2x Ashes ready in bank',
                            `Bank holds ${bankCount(q, ID.ashes)} Ashes — chopping/burning logs live`,
                            'bug',
                            q.T(),
                        );
                    }
                    const axeId = bankCount(q, ID.steelAxe) > 0 ? ID.steelAxe : ID.bronzeAxe;
                    await h.withdrawIds(q, [
                        { id: axeId, amount: 1 },
                        { id: ID.tinderbox, amount: 1 },
                        ...(bankCount(q, ID.logs) > 0 ? [{ id: ID.logs, amount: Math.min(2, bankCount(q, ID.logs)) }] : []),
                    ]);
                    await h.closeBankChecked(q);
                    await q.walk('to varrock trees for ashes', [{ x: 3246, z: 3440, tol: 3 }]);
                    const wantTotalLogs = needLogs + needAshes;
                    for (let i = 0; i < 30 && q.cnt(ID.ashes) < needAshes; i++) {
                        if (q.cnt(ID.logs) === 0) {
                            const tr = q.findLoc(l => /^tree$/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /chop/i.test(o.text)));
                            if (tr) {
                                const c0 = q.cnt(ID.logs);
                                await q.s.direct({ type: 'interactLoc', x: tr.x, z: tr.z, locId: tr.id, optionIndex: q.opIndex(tr, /chop/i) || 1, reason: 'SDK fast chop' });
                                await q.waitUntil(() => q.cnt(ID.logs) > c0, 15);
                            } else {
                                await waitTicks(q.s, 1);
                            }
                            continue;
                        }
                        const burnTile = { x: q.pos()?.worldX ?? 0, z: q.pos()?.worldZ ?? 0, lvl: q.lvl() };
                        const ashesGuard = createOwnKillLootGuard();
                        ashesGuard.recordSelfTile(burnTile.x, burnTile.z, burnTile.lvl, q.T(), ID.ashes);
                        const burn = await q.s.bot.burnLogs(/^logs$/i);
                        if (!burn.success && q.has(ID.logs)) {
                            await q.useOnItem(ID.tinderbox, ID.logs);
                        }
                        const ag = () => ashesGuard.findSafeLoot(q.st(), ID.ashes, q.T());
                        await q.waitUntil(() => !!ag(), 120);
                        await pickupSafeGroundItem(q, ashesGuard, ID.ashes, { timeoutTicks: 10 });
                    }
                    for (let i = 0; i < 20 && q.cnt(ID.logs) < Math.min(2, wantTotalLogs - needAshes); i++) {
                        const tr = q.findLoc(l => /^tree$/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /chop/i.test(o.text)));
                        if (tr) {
                            const c0 = q.cnt(ID.logs);
                            await q.s.direct({ type: 'interactLoc', x: tr.x, z: tr.z, locId: tr.id, optionIndex: q.opIndex(tr, /chop/i) || 1, reason: 'SDK fast chop' });
                            await q.waitUntil(() => q.cnt(ID.logs) > c0, 15);
                        } else {
                            await waitTicks(q.s, 1);
                        }
                    }
                    await q.walk('to varrock east bank after ashes', [{ x: 3253, z: 3420, tol: 2 }]);
                    await h.openBankChecked(q);
                    await h.depositAllExceptIds(q, new Set([ID.coins]));
                }

                // Equip melee combat gear BEFORE Chaos Druids / Priest in Peril essence
                const bestBody = bankCount(q, ID.runePlatebody) > 0 ? ID.runePlatebody : ID.blackBody;
                const bestLegs = bankCount(q, ID.runePlatelegs) > 0 ? ID.runePlatelegs : ID.blackLegs;
                const bestWep = bankCount(q, ID.dragonLong) > 0 ? ID.dragonLong : ID.excalibur;
                const bestAmu = bankCount(q, ID.amuletPower) > 0 ? ID.amuletPower : bankCount(q, ID.amuletStr) > 0 ? ID.amuletStr : ID.amuletAcc;
                const gearIds = [ID.blackHelm, bestBody, bestLegs, ID.dfs, bestWep, ID.climbingBoots, ID.iceGloves, ID.zamorakCape, bestAmu];
                const needGear = gearIds.filter(gid => !q.s.sdk.getEquipment().some((e: any) => e.id === gid) && bankCount(q, gid) > 0);
                if (needGear.length > 0) {
                    await h.withdrawIds(q, needGear.map(id => ({ id, amount: 1 })));
                    await h.closeBankChecked(q);
                    await equipBestOwned(q, [ID.dragonLong, ID.excalibur]);
                    await equipBestOwned(q, [ID.runePlatebody, ID.blackBody]);
                    await equipBestOwned(q, [ID.runePlatelegs, ID.blackLegs]);
                    await equipBestOwned(q, [ID.amuletPower, ID.amuletStr, ID.amuletAcc]);
                    for (const gid of needGear) {
                        if (q.has(gid)) await h.equipById(q, gid);
                    }
                    await h.openBankChecked(q);
                }

                // Farm Ranarr weed (1x for S11 Eadgar) ONLY if missing from bank (Tarromin 2x comes free from Shades experiment table 4064)
                const needTarromin = 0;
                const needRanarr = (bankCount(q, ID.ranarrUnf) + bankCount(q, ID.ranarrWeed)) < 1 ? 1 : 0;
                if (needRanarr > 0) {
                    h.recordDiscrepancy(
                        SWEEP,
                        'Eadgar Ranarr Weed',
                        '1x Ranarr weed ready in bank',
                        'Bank holds 0 Ranarr weed — farming Taverley Chaos Druids',
                        'bug',
                        q.T(),
                    );
                    await h.withdrawIds(q, [
                        ...(wantsAirStaff(q) ? [{ id: ID.staffAir, amount: 1 }] : []),
                        { id: ID.law, amount: Math.min(6, bankCount(q, ID.law)) },
                        { id: ID.air, amount: Math.min(25, bankCount(q, ID.air)) },
                        { id: ID.water, amount: Math.min(10, bankCount(q, ID.water)) },
                        { id: ID.fire, amount: Math.min(15, bankCount(q, ID.fire)) },
                        ...pickBankFood(q, 4),
                    ]);
                    await h.closeBankChecked(q);
                    await teleWithAirStaff(q, h, 'falador tele druids s10', 'magic:falador_teleport', 2965, 3378);
                    await q.walk('to taverley ladder s10', [{ x: 2885, z: 3398, tol: 1 }]);
                    for (let i = 0; i < 6 && (q.pos()?.worldZ ?? 0) < 9000; i++) {
                        const st = q.findLoc(l => l.id === 1759 || (/ladder/i.test(l.name ?? '') && Math.abs(l.x - 2884) <= 2 && Math.abs(l.z - 3397) <= 2));
                        if (st) await q.opLoc(st, 1);
                        await q.waitUntil(() => (q.pos()?.worldZ ?? 0) > 9000, 8);
                    }
                    await q.walk('to taverley chaos druids s10', [
                        { x: 2886, z: 9817, tol: 2 },
                        { x: 2889, z: 9831, tol: 2 },
                        { x: 2910, z: 9830, tol: 2 },
                        { x: 2933, z: 9849, tol: 2 },
                    ]);
                    const UNID_REQ_LVL: Record<number, number> = {
                        199: 3, 201: 5, 203: 11, 205: 20, 207: 25, 209: 40, 211: 48,
                        213: 54, 215: 65, 2485: 67, 217: 70, 219: 75, 3049: 30, 3051: 59,
                    };
                    const herbLvl = q.s.sdk.getSkill('Herblore')?.baseLevel ?? 1;
                    const IDENTIFIABLE_UNIDS = new Set(Object.entries(UNID_REQ_LVL).filter(([, req]) => req <= herbLvl).map(([id]) => Number(id)));
                    const UNIDENTIFIABLE_UNIDS = new Set(Object.entries(UNID_REQ_LVL).filter(([, req]) => req > herbLvl).map(([id]) => Number(id)));
                    const JUNK_HERBS = new Set([249, 251, 255, 259, 261, 263, 265, 267, 269, 2481, 2998, 3000]);
                    const druidGuard = createOwnKillLootGuard();
                    const druidWant = [...IDENTIFIABLE_UNIDS, ID.tarromin, ID.ranarrWeed, ID.law, ID.vialWater, ID.nature, ID.air, 562, 560, 565];
                    const druidStackable = new Set([ID.law, ID.nature, ID.air, 562, 560, 565, ...GLOBAL_IRONMAN_STACKABLE_LOOT]);
                    await fastKillAndLoot(q, {
                        label: 'farm ranarr druids s10',
                        guard: druidGuard,
                        npcFilter: (n: any) => /^chaos druid$/i.test(n.name) && n.x >= 2925 && n.z >= 9840 && (n.hp ?? 1) > 0,
                        lootIds: druidWant,
                        stackableIds: druidStackable,
                        includeGlobalLoot: true,
                        includeGlobalNonStackable: true,
                        recenter: { x: 2933, z: 9849, radius: 5 },
                        maxTicks: 2400,
                        done: () => q.cnt(ID.ranarrWeed) >= needRanarr,
                        onBeforeTick: async (budget) => {
                            const unidItems = q.inv().filter((it: any) => IDENTIFIABLE_UNIDS.has(it.id));
                            for (const it of unidItems) {
                                if (!budget.consume(1)) break;
                                await q.s.direct({ type: 'useInventoryItem', slot: it.slot, optionIndex: 1, reason: 'SDK 5/t herb' });
                            }
                            const gotTar = q.cnt(ID.tarromin) >= needTarromin;
                            const dropIds = new Set<number>([...JUNK_HERBS, ...UNIDENTIFIABLE_UNIDS, ...(gotTar && q.inv().length >= 25 ? [ID.tarromin] : [])]);
                            for (const it of q.inv().filter((x: any) => dropIds.has(x.id))) {
                                if (!budget.consume(1)) break;
                                await q.s.direct({ type: 'dropItem', slot: it.slot, reason: 'SDK 5/t drop herb' });
                            }
                        },
                    });
                    if (q.cnt(ID.ranarrWeed) < needRanarr) await q.fail(`Failed farming Ranarr weed (${q.cnt(ID.ranarrWeed)}/${needRanarr})`);
                    await teleWithAirStaff(q, h, 'varrock tele after druids s10', 'magic:varrock_teleport', 3212, 3424);
                    await q.walk('to varrock east bank after druids s10', [{ x: 3253, z: 3420, tol: 2 }]);
                    await h.openBankChecked(q);
                    await h.depositAllExceptIds(q, new Set([ID.coins]));
                }
                if (!pipDone) {
                    const pipTakeAirStaff = wantsAirStaff(q);
                    // Equip Staff of air so 0 inv slots spent on Air runes & Air staff -> 23 ess Trip 1 + 27 ess Trip 2 = 50 ess
                    const freeSlots = 28 - q.inv().length - (pipTakeAirStaff ? 4 : 5); // bucket, law, fire, food (+staffAir if carried, +air if no staff)
                    await h.withdrawIds(q, [
                        ...(pipTakeAirStaff ? [{ id: ID.staffAir, amount: 1 }] : []),
                        { id: ID.bucket, amount: 1 },
                        { id: ID.ess, amount: Math.max(1, Math.min(23, freeSlots - 1)) }, // keep 1 free slot for Golden/Iron key
                        { id: ID.law, amount: Math.min(5, q.cnt(ID.law) + bankCount(q, ID.law)) },
                        ...(pipTakeAirStaff ? [] : [{ id: ID.air, amount: Math.min(20, q.cnt(ID.air) + bankCount(q, ID.air)) }]),
                        { id: ID.fire, amount: Math.min(10, q.cnt(ID.fire) + bankCount(q, ID.fire)) },
                        ...pickBankFood(q, 1),
                    ]);
                    await h.closeBankChecked(q);
                    if (pipTakeAirStaff && q.has(ID.staffAir)) await h.equipById(q, ID.staffAir).catch(() => {});
                    if ((q.st()?.prayers?.prayerPoints ?? 0) < 35) await rechargePrayerVarrock(q);

                    // 1. Priest in Peril (23 ess Trip 1 + 27 ess Trip 2 = 50 ess)
                    await runPriestInPeril(q, h);

                    // Talk to Drezel once post-quest for Wolfbane + Morytania barrier unlock, then load full kit at Canifis Bank
                    await q.talk('drezel barrier', /^drezel$/i, [], () => q.sawText(/keep it equipped whenever i fight werewolves/i), { x: 3440, z: 9895 }, 80);
                    await q.walk('to barrier post pip', [{ x: 3440, z: 9887, tol: 1 }]);
                    await q.climb('barrier post pip', () => q.findLoc(l => l.id === 3443 && l.distance <= 6) ?? { id: 3443, x: 3440, z: 9886 }, /pass/i, () => (q.pos()?.worldZ ?? 0) < 4000, 4);
                } else {
                    await h.closeBankChecked(q);
                    await q.walk('to temple door post pip', [{ x: 3408, z: 3489, tol: 2 }]);
                    await q.openDoor('temple door post pip', 3408, 3488);
                    await q.walk('to temple trapdoor post pip', [{ x: 3405, z: 3505, tol: 1 }]);
                    for (let i = 0; i < 6 && (q.pos()?.worldZ ?? 0) < 9000; i++) {
                        const td = q.findLoc(l => (l.id === 3075 || l.id === 3076 || /trapdoor/i.test(l.name ?? '')) && l.distance <= 5) ?? { id: 3075, x: 3405, z: 3506 };
                        await q.opLoc(td, 1);
                        await q.waitUntil(() => (q.pos()?.worldZ ?? 0) > 9000, 6);
                    }
                    await q.walk('to barrier post pip skip', [{ x: 3440, z: 9887, tol: 1 }]);
                    await q.climb('barrier post pip skip', () => q.findLoc(l => l.id === 3443 && l.distance <= 6) ?? { id: 3443, x: 3440, z: 9886 }, /pass/i, () => (q.pos()?.worldZ ?? 0) < 4000, 4);
                }
                await q.walk('to canifis bank post pip', [{ x: 3512, z: 3480, tol: 2 }]);
                await h.openBankChecked(q);
                await h.depositAllExceptIds(q, new Set([ID.coins]));
                await h.withdrawIds(q, [
                    ...(wantsAirStaff(q) ? [{ id: ID.staffAir, amount: 1 }] : []),
                    { id: ID.ghostspeak, amount: 1 },
                    { id: ID.silverSickle, amount: 1 },
                    { id: ID.vialWater, amount: 2 },
                    ...(bankCount(q, ID.tarromin) > 0 ? [{ id: ID.tarromin, amount: Math.min(2, bankCount(q, ID.tarromin)) }] : []),
                    { id: ID.ashes, amount: 2 },
                    { id: ID.logs, amount: 1 },
                    { id: ID.tinderbox, amount: 1 },
                    { id: ID.hammer, amount: 1 },
                    { id: ID.law, amount: Math.min(4, q.cnt(ID.law) + bankCount(q, ID.law)) },
                    { id: ID.air, amount: Math.min(15, q.cnt(ID.air) + bankCount(q, ID.air)) },
                    { id: ID.fire, amount: Math.min(10, q.cnt(ID.fire) + bankCount(q, ID.fire)) },
                    ...pickBankFood(q, 2),
                ]);
                await h.closeBankChecked(q);
                await h.equipById(q, ID.ghostspeak);

                // Return down Temple Trapdoor (3422, 3485) to Drezel in Mausoleum
                await q.walk('to canifis trapdoor', [{ x: 3423, z: 3485, tol: 1 }]);
                for (let i = 0; i < 8 && (q.pos()?.worldZ ?? 0) < 9000; i++) {
                    const t = q.findLoc(l => (l.id === 3432 || l.id === 3433) && l.distance <= 6) ?? { id: 3432, x: 3422, z: 3485 };
                    await q.opLoc(t, 1);
                    await q.waitUntil(() => (q.pos()?.worldZ ?? 0) > 9000 || (t.id === 3432 && !!q.findLoc(l => l.id === 3433 && l.distance <= 6)), 6);
                }
                await q.walk('to drezel ns', [{ x: 3440, z: 9895, tol: 2 }]);
                }

                // 2. Nature Spirit
                if (h.questStateOf(q, 'Nature Spirit') !== 'complete') {
                    await runNatureSpirit(q, h);
                }

                // Drop Mirror/Bowl/ApplePie leftovers if low on space before Mort'ton
                for (const trash of [ID.mirror, ID.bowl, ID.applePie, ID.meatPie]) {
                    if (q.has(trash)) await h.dropAllId(q, trash);
                }

                // Walk south from Filliman's camp (3440,3327) to Herbi Flax's shelf in Mort'ton (3481,3279)
                if (!(q.has(ID.serumBook) && ID.serum.some(id => q.has(id)))) {
                    await q.walk('to mortton shelf', [{ x: 3481, z: 3280, tol: 2 }]);
                }

                // 3. Shades of Mort'ton (keeps serum_book, buys 6x Plank at Razmire)
                await runShadesOfMortton(q, h);

                // Teleport to Varrock -> trade serum_book to Apothecary (+8,375 Herblore XP) -> Varrock West Bank
                await teleWithAirStaff(q, h, 'varrock tele post mortton', 'magic:varrock_teleport', 3212, 3424);
                if (q.has(ID.serumBook)) {
                    await q.walk('to apothecary', [{ x: 3195, z: 3404, tol: 2 }]);
                    const apoth = () => q.npc(/^apothecary$/i);
                    await q.step('serum book apoth', () => {
                        const a = apoth();
                        return a ? q.useOnNpc(ID.serumBook, a) : q.waitTicks(1);
                    }, () => q.dialogOpen(), 15, 4);
                    await q.converse([/yes, i'll trade it/i], () => !q.has(ID.serumBook) && !q.dialogOpen(), 40);
                }

                await q.walk('to varrock west bank', [{ x: 3185, z: 3436, tol: 2 }]);
                await h.openBankChecked(q);
                await h.depositAllExceptIds(q, new Set([ID.coins, ID.plank, ID.blessedSickle, ID.pouch, ID.pouchEmpty, ID.hammer]));
                await h.closeBankChecked(q);

                await q.end(
                    h.questStateOf(q, 'Priest in Peril') === 'complete'
                    && h.questStateOf(q, 'Nature Spirit') === 'complete'
                    && h.questStateOf(q, 'Shades of Mortton') === 'complete',
                    'Trip A complete',
                );
            } catch (e) {
                h.recordDiscrepancy(SWEEP, 'Sweep 10 Trip A', 'Priest in Peril + Nature Spirit + Shades of Mortton', String(e), 'bug', q.T());
                throw e;
            }
        }
        }

        // =====================================================================
        // TRIP B: IN SEARCH OF THE MYREQUE + HAUNTED MINE (120 -> 124 QP)
        // =====================================================================
        {
            const q = await ctx.openQuest({
                session: s,
                cap: 14000,
                eatAt: 42,
                food: ALL_FOOD_IDS,
                lumbridgeOk: true,
                burst: true,
            });
            try {
                if (!q.near(3185, 3436, 15) && !q.near(3253, 3420, 15) && !q.near(3512, 3480, 15)) {
                    await q.walk('to varrock west bank start trip b', [{ x: 3185, z: 3436, tol: 2 }]);
                }
                await h.openBankChecked(q);
                await h.depositAllExceptIds(q, new Set([ID.coins]));

                const tripBMaxHp = q.s.sdk.getSkill('Hitpoints')?.baseLevel ?? 93;
                if (q.hp() < tripBMaxHp - 6) {
                    const LOW_FIRST = [ID.trout, ID.chocSlice, ID.cake23, ID.cakeSlice, ID.cake, ID.tuna, ID.lobster];
                    const healTake: Array<{ id: number; amount: number }> = [];
                    let rem = 10;
                    for (const fid of LOW_FIRST) {
                        if (rem <= 0) break;
                        const av = bankCount(q, fid);
                        if (av > 0) { const take = Math.min(rem, av); healTake.push({ id: fid, amount: take }); rem -= take; }
                    }
                    if (healTake.length > 0) {
                        await h.withdrawIds(q, healTake);
                        await h.closeBankChecked(q);
                        for (let i = 0; i < 14 && q.hp() < tripBMaxHp - 4; i++) {
                            const f = q.inv().find((e: any) => LOW_FIRST.includes(e.id));
                            if (!f) break;
                            await q.s.direct({ type: 'useInventoryItem', slot: f.slot, optionIndex: 1, reason: 'SDK' });
                            await q.waitTicks(3);
                        }
                        await h.openBankChecked(q);
                        await h.depositAllExceptIds(q, new Set([ID.coins]));
                    }
                }

                if (h.questStateOf(q, 'In Search of the Myreque') !== 'complete') {
                // Smith Nails + Steel mace + Steel warhammer FIRST with only Coins + Hammer + Steel bars in inventory

                const needNails = Math.max(0, 30 - bankCount(q, ID.nails) - q.cnt(ID.nails));
                const barsForNails = Math.ceil(needNails / 2);
                const needMace = bankCount(q, ID.steelMace) === 0 && !q.has(ID.steelMace);
                const needWh = bankCount(q, ID.steelWarhammer) === 0 && !q.has(ID.steelWarhammer);
                const totalBars = barsForNails + (needMace ? 1 : 0) + (needWh ? 3 : 0);
                const needSteelBars = Math.max(0, totalBars - bankCount(q, ID.steelBar) - q.cnt(ID.steelBar));
                const needS11IronBar = bankCount(q, ID.ironBar) < 1 ? 1 : 0;
                if (needSteelBars > 0 || (needS11IronBar > 0 && needSteelBars > 0)) {
                    h.recordDiscrepancy(
                        SWEEP,
                        'In Search of the Myreque Steel Bars',
                        `${totalBars}x Steel bar ready in bank`,
                        `Bank holds ${bankCount(q, ID.steelBar)} Steel bar — mining Iron + Coal in Mining Guild/Dwarven Mine and Superheating x${needSteelBars}`,
                        'bug',
                        q.T(),
                    );
                    const barPick = bestOwnedPickaxeId(q) ?? ID.pickaxe;
                    const barPickCoins = barPick !== 1275 && bankCount(q, ID.coins) >= 32_000 && q.cnt(ID.coins) < 35_000
                        ? Math.min(35_000 - q.cnt(ID.coins), bankCount(q, ID.coins))
                        : 0;
                    await h.withdrawIds(q, [
                        ...(barPickCoins > 0 ? [{ id: ID.coins, amount: barPickCoins }] : []),
                        ...(wantsAirStaff(q) ? [{ id: ID.staffAir, amount: 1 }] : []),
                        { id: barPick, amount: 1 },
                        { id: ID.nature, amount: Math.min(25, bankCount(q, ID.nature)) },
                        { id: ID.fire, amount: Math.min(120, bankCount(q, ID.fire)) },
                        { id: ID.law, amount: Math.min(6, bankCount(q, ID.law)) },
                        { id: ID.air, amount: Math.min(25, bankCount(q, ID.air)) },
                        { id: ID.water, amount: Math.min(10, bankCount(q, ID.water)) },
                    ]);
                    await h.closeBankChecked(q);
                    await teleWithAirStaff(q, h, 'falador tele bars', 'magic:falador_teleport', 2965, 3378);
                    const superheat = componentId('magic:superheat_item');
                    let remSteel = needSteelBars;
                    let remIron = needS11IronBar;
                    while (remSteel > 0 || remIron > 0) {
                        const batchSteel = Math.min(9, remSteel);
                        const coalTarget = batchSteel * 2;
                        await q.walk('to mining guild ladder', [{ x: 3019, z: 3338, tol: 1 }]);
                        await q.step('mining guild down', () => {
                            const l = q.findLoc(o => o.id === 2113 && o.distance <= 6) ?? { id: 2113, x: 3019, z: 3339 };
                            return q.opLoc(l, 1);
                        }, () => (q.pos()?.worldZ ?? 0) > 9000, 12, 4);
                        if (coalTarget > 0) {
                            await q.walk('to guild coal', [{ x: 3032, z: 9739, tol: 2 }]);
                            await fastMineRock(q, {
                                label: 'mine guild coal',
                                rockFilter: l => (l.id === 2096 || l.id === 2097) && (l.optionsWithIndex ?? []).some((o: any) => /mine/i.test(o.text)),
                                oreId: ID.coal,
                                done: () => q.cnt(ID.coal) >= coalTarget,
                                maxTicks: 240,
                                waitTicksPerSwing: 12,
                            });
                        }
                        await q.walk('to mining guild door north', [{ x: 3046, z: 9755, tol: 0 }]);
                        await q.step('guild door north', () => {
                            const d = q.findLoc(l => l.id === 2112 && l.distance <= 5) ?? { id: 2112, x: 3046, z: 9756 };
                            return q.opLoc(d, 1);
                        }, () => (q.pos()?.worldZ ?? 0) >= 9757, 10, 4);
                        if (bestOwnedPickaxeId(q, { includeBank: false }) !== 1275 && q.cnt(ID.coins) >= 32_000) {
                            await ensureBestPickaxe(q, { alreadyInDwarvenMine: true, dropObsolete: true }).catch(() => {});
                        }
                        await q.walk('to dwarven iron rocks', [{ x: 3044, z: 9769, tol: 2 }]);
                        for (let i = 0; i < 80 && (batchSteel > 0 && q.cnt(ID.steelBar) < batchSteel || (remSteel <= batchSteel && remIron > 0 && q.cnt(ID.ironBar) < remIron)); i++) {
                            await q.guard('mine/superheat dwarven iron');
                            const r = q.findLoc(l => (l.id === 2092 || l.id === 2093) && (l.optionsWithIndex ?? []).some((o: any) => /mine/i.test(o.text)));
                            if (!r) { await waitTicks(q.s, 1); continue; }
                            const i0 = q.cnt(ID.ironOre);
                            await q.s.direct({ type: 'interactLoc', x: r.x, z: r.z, locId: r.id, optionIndex: q.opIndex(r, /mine/i) || 1, reason: 'SDK fast dwarven iron' });
                            await q.waitUntil(() => q.cnt(ID.ironOre) > i0, 12);
                            if (q.has(ID.ironOre) && q.cnt(ID.coal) >= 2 && q.cnt(ID.steelBar) < batchSteel) {
                                const sb0 = q.cnt(ID.steelBar);
                                await q.step('superheat steel', () => q.s.direct({ type: 'spellOnItem', slot: q.slot(ID.ironOre)!, spellComponent: superheat, reason: 'SDK' }), () => q.cnt(ID.steelBar) > sb0, 8, 3);
                            } else if (q.has(ID.ironOre) && q.cnt(ID.coal) === 0 && remSteel <= batchSteel && remIron > 0 && q.cnt(ID.ironBar) < remIron) {
                                const ib0 = q.cnt(ID.ironBar);
                                await q.step('superheat iron', () => q.s.direct({ type: 'spellOnItem', slot: q.slot(ID.ironOre)!, spellComponent: superheat, reason: 'SDK' }), () => q.cnt(ID.ironBar) > ib0, 8, 3);
                            }
                        }
                        remSteel -= q.cnt(ID.steelBar);
                        remIron -= q.cnt(ID.ironBar);
                        await q.walk('to guild door south', [{ x: 3046, z: 9757, tol: 0 }]);
                        await q.step('guild door south', () => {
                            const d = q.findLoc(l => l.id === 2112 && l.distance <= 5) ?? { id: 2112, x: 3046, z: 9756 };
                            return q.opLoc(d, 1);
                        }, () => (q.pos()?.worldZ ?? 0) <= 9756, 10, 4);
                        await q.walk('to guild ladder up', [{ x: 3019, z: 9738, tol: 1 }]);
                        await q.step('guild ladder up', () => {
                            const l = q.findLoc(o => o.id === 1755 && o.distance <= 6) ?? { id: 1755, x: 3019, z: 9739 };
                            return q.opLoc(l, 1);
                        }, () => (q.pos()?.worldZ ?? 0) < 9000, 12, 4);
                        await q.walk('to falador east bank bars', [{ x: 3013, z: 3355, tol: 2 }]);
                        await h.openBankChecked(q);
                        await h.depositAllExceptIds(q, new Set([ID.coins, ...PICKAXE_IDS, ID.nature, ID.fire, ID.law, ID.air, ID.water, ID.staffAir]));
                        await h.closeBankChecked(q);
                    }
                    await teleWithAirStaff(q, h, 'varrock tele after bars', 'magic:varrock_teleport', 3212, 3424);
                    await q.walk('to varrock west bank after bars', [{ x: 3185, z: 3436, tol: 2 }]);
                    await h.openBankChecked(q);
                    await h.depositAllExceptIds(q, new Set([ID.coins]));
                }

                if (totalBars > 0) {
                    await h.withdrawIds(q, [
                        { id: ID.hammer, amount: 1 },
                        { id: ID.steelBar, amount: totalBars },
                    ]);
                } else {
                    await h.withdrawIds(q, [{ id: ID.hammer, amount: 1 }]);
                }
                const bankedSteelDagger = bankCount(q, ID.steelDagger);
                const bankedSteelSword = bankCount(q, ID.steelSword);
                const bankedSteelLong = bankCount(q, ID.steelLongsword);
                await h.closeBankChecked(q);

                if (totalBars > 0) {
                    await q.walk('to varrock west anvil', [{ x: 3188, z: 3426, tol: 1 }]);
                    const anvil = () => q.findLoc(l => /^anvil$/i.test(l.name ?? ''));
                    const smithItem = async (label: string, colComp: string, slot: number, pickOpt: () => number, done: () => boolean) => {
                        for (let i = 0; i < 8 && !done(); i++) {
                            const av = anvil();
                            if (!av) { await waitTicks(q.s, 1); continue; }
                            const barsBefore = q.cnt(ID.steelBar);
                            await q.useOnLoc(ID.steelBar, av);
                            await q.waitUntil(() => q.st()?.modalInterface > 0, 10);
                            await q.s.direct({ type: 'clickComponentWithOption', componentId: componentId(colComp), optionIndex: pickOpt(), slot, reason: 'SDK' });
                            await q.waitUntil(() => done() || (q.cnt(ID.steelBar) < barsBefore && !q.st()?.modalInterface), 40);
                            await q.s.direct({ type: 'closeModal', reason: 'SDK' });
                        }
                        if (!done()) await q.fail(`Failed to smith ${label}`);
                    };
                    if (needNails > 0) {
                        await smithItem('nails', 'smithing:column5', 3, () => {
                            const barsNeed = Math.ceil(Math.max(0, 30 - q.cnt(ID.nails)) / 2);
                            return barsNeed >= 10 ? 3 : barsNeed >= 5 ? 2 : 1;
                        }, () => q.cnt(ID.nails) >= 30);
                    }
                    if (needMace) await smithItem('steel mace', 'smithing:column2', 1, () => 1, () => q.has(ID.steelMace));
                    if (needWh) await smithItem('steel warhammer', 'smithing:column2', 2, () => 1, () => q.has(ID.steelWarhammer));
                    await q.s.direct({ type: 'closeModal', reason: 'SDK' });
                }

                // Buy Steel dagger (1), Steel sword (2), Steel longsword (1) at Varrock Swordshop if not owned
                const needDagger = !q.has(ID.steelDagger) && bankedSteelDagger === 0;
                const needSword = q.cnt(ID.steelSword) + bankedSteelSword < 2;
                const needLong = !q.has(ID.steelLongsword) && bankedSteelLong === 0;
                if (needDagger || needSword || needLong) {
                    await q.walk('to varrock swordshop', [{ x: 3205, z: 3399, tol: 2 }]);
                    const buys: Array<{ nameOrRe: string | RegExp; id: number; wantTotal: number; stackable: boolean }> = [];
                    if (needDagger) buys.push({ nameOrRe: /^steel dagger$/i, id: ID.steelDagger, wantTotal: 1, stackable: false });
                    if (needSword) buys.push({ nameOrRe: /^steel sword$/i, id: ID.steelSword, wantTotal: 2 - bankedSteelSword, stackable: false });
                    if (needLong) buys.push({ nameOrRe: /^steel longsword$/i, id: ID.steelLongsword, wantTotal: 1, stackable: false });
                    await buyShopResilient(q, /^shop\s*(keeper|assistant)$/i, buys);
                    if ((needDagger && !q.has(ID.steelDagger)) || (needLong && !q.has(ID.steelLongsword)) || (needSword && q.cnt(ID.steelSword) + bankedSteelSword < 2)) {
                        throw new Error('Failed buying Myreque Steel weapons at Varrock Swordshop');
                    }
                }

                await q.walk('to varrock west bank trip b', [{ x: 3185, z: 3436, tol: 2 }]);
                await h.openBankChecked(q);
                const keepMyreque = new Set([
                    ID.coins, ID.nails, ID.hammer,
                    ID.steelDagger, ID.steelMace, ID.steelSword, ID.steelLongsword, ID.steelWarhammer,
                ]);
                await h.depositAllExceptIds(q, keepMyreque);
                await h.withdrawIds(q, [
                    { id: ID.plank, amount: 6 },
                    { id: ID.blessedSickle, amount: 1 },
                    { id: q.has(ID.pouch) || bankCount(q, ID.pouch) > 0 ? ID.pouch : ID.pouchEmpty, amount: 1 },
                    { id: ID.nails, amount: 30 },
                    ...pickBankFood(q, 7),
                ]);
                await h.closeBankChecked(q);
                if ((q.st()?.prayers?.prayerPoints ?? 0) < 35) await rechargePrayerVarrock(q);

                // Walk Varrock -> Paterdomus -> Canifis Hair of the Dog Inn (3503,3477)
                await walkVarrockToCanifis(q);
                await runInSearchOfTheMyreque(q, h);
                } else {
                    const hasAirStaffHm = bankCount(q, ID.staffAir) > 0 || q.has(ID.staffAir);
                    const hasFireStaffHm = bankCount(q, ID.staffFire) > 0 || q.has(ID.staffFire);
                    const needFireHm = hasFireStaffHm ? 0 : Math.max(0, 250 - (q.cnt(ID.fire) + bankCount(q, ID.fire)));
                    const needAirHm = hasAirStaffHm ? 0 : Math.max(0, 250 - (q.cnt(ID.air) + bankCount(q, ID.air)));
                    if (needFireHm > 0 || needAirHm > 0) {
                        await runecraftRunePack(
                            q,
                            {
                                ...(needFireHm > 0 ? { fire: needFireHm } : {}),
                                ...(needAirHm > 0 ? { air: needAirHm } : {}),
                            },
                            { reopenBank: true },
                        );
                        await q.walk('to varrock east bank post runes hm', [{ x: 3253, z: 3420, tol: 2 }]);
                        await h.openBankChecked(q);
                        await h.depositAllExceptIds(q, new Set([ID.coins]));
                    }
                    await h.closeBankChecked(q);
                    await rechargePrayerVarrock(q, 99);
                    await walkVarrockToCanifis(q);
                }

                // Re-gear at Canifis Bank (3512,3480) for Haunted Mine (strip melee armour so Fire Wave/Blast hits cleanly!)
                await q.walk('to canifis bank', [{ x: 3512, z: 3480, tol: 2 }]);
                for (const slot of [0, 3, 4, 5, 7]) {
                    if (!(q.st()?.equipment ?? []).some((e: any) => e.slot === slot && e.id > 0)) continue;
                    await q.step(`remove hm ${slot}`, () => q.s.direct({ type: 'useEquipmentItem', slot, optionIndex: 1, reason: 'SDK' }), () => !(q.st()?.equipment ?? []).some((e: any) => e.slot === slot && e.id > 0), 3, 3);
                }
                await h.openBankChecked(q);
                await h.depositAllExceptIds(q, new Set([ID.coins]));
                const hmAir = Math.min(500, bankCount(q, ID.air));
                const hmBlood = Math.min(120, bankCount(q, ID.blood));
                const hmDeath = hmBlood < 60 ? Math.min(80, bankCount(q, ID.death)) : 0;
                const hmUseAirStaff = bankCount(q, ID.air) < 200 && (bankCount(q, ID.staffAir) > 0 || q.has(ID.staffAir));
                const hmMeleeFallback = hmBlood === 0 && hmDeath === 0 ? [ID.dragonLong, ID.excalibur].find(id => bankCount(q, id) > 0) : undefined;
                const hmPpotId = [2434, 139, 141, 143].find(id => bankCount(q, id) > 0);
                await h.withdrawIds(q, [
                    { id: ID.chisel, amount: 1 },
                    ...(bankCount(q, ID.liftKey) > 0 ? [{ id: ID.liftKey, amount: 1 }] : []),
                    ...(bankCount(q, ID.ghostspeak) > 0 ? [{ id: ID.ghostspeak, amount: 1 }] : []),
                    ...(hmUseAirStaff
                        ? [{ id: ID.staffAir, amount: 1 }]
                        : (bankCount(q, ID.staffFire) > 0 || q.has(ID.staffFire) ? [{ id: ID.staffFire, amount: 1 }] : [])),
                    ...(hmMeleeFallback ? [{ id: hmMeleeFallback, amount: 1 }] : []),
                    ...(hmAir > 0 ? [{ id: ID.air, amount: hmAir }] : []),
                    ...(hmBlood > 0 ? [{ id: ID.blood, amount: hmBlood }] : []),
                    ...(hmDeath > 0 ? [{ id: ID.death, amount: hmDeath }] : []),
                    ...(hmPpotId ? [{ id: hmPpotId, amount: Math.min(2, bankCount(q, hmPpotId)) }] : []),
                    { id: ID.law, amount: Math.min(5, q.cnt(ID.law) + bankCount(q, ID.law)) },
                    { id: ID.fire, amount: Math.min(hmUseAirStaff ? 250 : 20, q.cnt(ID.fire) + bankCount(q, ID.fire)) },
                    ...pickBankFood(q, hmPpotId ? 16 : 18),
                ]);
                await h.closeBankChecked(q);
                const hmEquipStaff = hmUseAirStaff ? ID.staffAir : ID.staffFire;
                if (q.has(hmEquipStaff)) await h.equipById(q, hmEquipStaff);

                // Walk south through Mort Myre to Zealot (3444,3258)
                await q.walk('to mort myre gate hm', [{ x: 3443, z: 3459, tol: 1 }]);
                await q.step('mort myre gate in hm', () => {
                    const g = q.findLoc(l => (l.id === 3506 || l.id === 3507) && l.distance <= 4) ?? { id: 3506, x: 3444, z: 3458 };
                    return q.opLoc(g, q.opIndex(g, /^open$/i));
                }, () => (q.pos()?.worldZ ?? 0) <= 3457, 12, 5);
                await q.walk('to zealot', [{ x: 3444, z: 3260, tol: 3 }]);

                await runHauntedMine(q, h);

                // Teleport to Varrock East Bank and deposit cleanly
                await teleWithAirStaff(q, h, 'varrock tele end s10', 'magic:varrock_teleport', 3212, 3424);
                await q.walk('to varrock east bank end s10', [{ x: 3253, z: 3420, tol: 2 }]);
                await h.openBankChecked(q);
                await h.depositAllExceptIds(q, new Set([ID.coins]));
                await h.closeBankChecked(q);

                h.logCheckpoint(q, SWEEP, sweepTracker as any, {
                    expectedQp: 124,
                    expectedCompleted: [
                        ...ALL_COMPLETED_BEFORE_S10,
                        'Priest in Peril',
                        'Nature Spirit',
                        'Shades of Mortton',
                        'In Search of the Myreque',
                        'Haunted Mine',
                    ],
                    expectedStarted: ['Temple of Ikov'],
                    expectedMinLevels: {
                        Defence: 98,
                        Hitpoints: 81,
                        Prayer: 83,
                        Crafting: 88,
                        Herblore: 72,
                        Agility: 85,
                        Mining: 90,
                        Smithing: 92,
                        Attack: 99,
                        Strength: 99,
                        Magic: 88,
                    },
                    maxExitSlots: 5,
                });

                await q.end(
                    h.questStateOf(q, 'In Search of the Myreque') === 'complete'
                    && h.questStateOf(q, 'Haunted Mine') === 'complete',
                    'Sweep 10 complete',
                );
            } catch (e) {
                await safeEscapeCombat(q.s).catch(() => {});
                h.recordDiscrepancy(SWEEP, 'Sweep 10 Trip B', 'Myreque + Haunted Mine', String(e), 'bug', q.T());
                throw e;
            }
        }
    } finally {
        offSweepTrack();
    }
}

// =============================================================================
// PREP HELPERS: 50x Rune Essence + Silver Sickle + Varrock->Canifis Walk
// =============================================================================
async function rechargePrayerVarrock(q: QuestCtx, minTarget = 40): Promise<void> {
    const maxP = q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1;
    await rechargePrayerOptimal(q, {
        minMissing: Math.max(1, maxP - minTarget + 1),
        fallbackAltar: { id: 409, x: 3253, z: 3486, standX: 3253, standZ: 3487 },
    });
}

async function mineFiftyEssence(q: QuestCtx, h: RunnerContext['helpers']): Promise<void> {
    for (let trip = 0; trip < 3; trip++) {
        await q.walk('to aubury', [{ x: 3253, z: 3402, tol: 2 }]);
        await q.step('aubury tele', () => {
            const a = q.npc(/^aubury$/i);
            return a ? q.s.direct({ type: 'interactNpc', npcIndex: a.index, optionIndex: a.optionsWithIndex?.find((o: any) => /teleport/i.test(o.text))?.opIndex ?? 4, reason: 'SDK' }) : q.waitTicks(1);
        }, () => (q.pos()?.worldX ?? 0) < 3000 && (q.pos()?.worldZ ?? 0) > 4700, 15, 4);

        await q.walk('to se essence rock', [{ x: 2926, z: 4816, tol: 1 }]);
        let lastEssCount = q.cnt(ID.ess);
        let sinceEssGainOrClick = 6;
        for (let t = 0; t < 220 && q.inv().length < 28; t++) {
            await q.guard('mine ess');
            const curEss = q.cnt(ID.ess);
            if (curEss > lastEssCount) {
                lastEssCount = curEss;
                sinceEssGainOrClick = 0;
            }
            if (sinceEssGainOrClick >= 6) {
                const rock = q.findLoc(l => l.id === 2491 || /rune essence/i.test(l.name ?? ''));
                if (rock) {
                    await q.s.direct({ type: 'interactLoc', x: rock.x, z: rock.z, locId: rock.id, optionIndex: 1, reason: 'SDK single-click ess' });
                    sinceEssGainOrClick = 0;
                }
            }
            sinceEssGainOrClick++;
            await waitTicks(q.s, 1);
        }
        await q.walk('to se ess portal', [{ x: 2928, z: 4812, tol: 1 }, { x: 2933, z: 4816, tol: 1 }]);
        await q.step('ess portal', () => {
            const p = q.findLoc(l => l.id === 2492 || (/portal/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /use|enter|exit/i.test(o.text))));
            return p ? q.opLoc(p, 1) : q.waitTicks(1);
        }, () => (q.pos()?.worldX ?? 0) > 3200 && (q.pos()?.worldZ ?? 0) < 3600, 20, 4);
        await q.walk('to varrock east bank ess', [{ x: 3253, z: 3420, tol: 2 }]);
        await h.openBankChecked(q);
        await h.depositAllExceptIds(q, new Set([ID.coins, ...PICKAXE_IDS]));
        const totalEss = bankCount(q, ID.ess);
        await h.closeBankChecked(q);
        if (totalEss >= 50) break;
    }
}

async function craftSilverSickle(q: QuestCtx, h: RunnerContext['helpers']): Promise<void> {
    await teleWithAirStaff(q, h, 'lumbridge tele sickle', 'magic:lumbridge_teleport', 3221, 3218);
    await q.walk('to dommik', [{ x: 3269, z: 3227, tol: 1 }, { x: 3322, z: 3194, tol: 2 }]);
    if (!q.has(ID.sickleMould)) {
        await buyShopResilient(q, /^dommik$/i, [{ nameOrRe: /sickle mould/i, id: ID.sickleMould, wantTotal: 1, stackable: false }]);
    }
    await q.walk('to al kharid silver rock', [{ x: 3299, z: 3304, tol: 3 }]);
    await fastMineRock(q, {
        label: 'mine silver',
        rockFilter: l => (l.id === 2100 || l.id === 2101) && (l.optionsWithIndex ?? []).some((o: any) => /mine/i.test(o.text)),
        oreId: ID.silverOre,
        done: () => q.has(ID.silverOre),
        maxTicks: 120,
        waitTicksPerSwing: 12,
    });
    if (!q.has(ID.silverOre)) await q.fail('Failed to mine Silver ore');
    await q.walk('to al kharid furnace sickle', [{ x: 3275, z: 3186, tol: 2 }]);
    const furnace = () => q.findLoc(l => /^furnace$/i.test(l.name ?? ''));
    await q.step('smelt silver bar', async () => {
        const f = furnace();
        return f ? q.useOnLoc(ID.silverOre, f) : q.waitTicks(1);
    }, () => q.has(ID.silverBar) || q.dialogOpen(), 12, 4);
    await q.converse([/silver/i], () => q.has(ID.silverBar), 15);
    await q.step('craft silver sickle', async () => {
        const f = furnace();
        if (!f) return q.waitTicks(1);
        await q.useOnLoc(ID.silverBar, f);
        await q.waitUntil(() => q.dialogOpen() || (q.st()?.modalInterface ?? -1) > 0, 8);
        return q.s.direct({ type: 'clickComponent', componentId: componentId('skill_multi3:make1_c'), reason: 'SDK' });
    }, () => q.has(ID.silverSickle), 12, 4);
    if (!q.has(ID.silverSickle)) await q.fail('Failed to craft Silver sickle');
}

async function walkVarrockToCanifis(q: QuestCtx): Promise<void> {
    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    const under = () => z() > 9000;
    const NORTH_TRAPDOOR = { id: 1568, x: 3405, z: 3507 };
    const GATE1 = { id: 3444, x: 3405, z: 9895 };
    const GATE2 = { id: 3445, x: 3431, z: 9897 };
    const BARRIER = { id: 3443, x: 3440, z: 9886 };
    if (!under() && x() < 3422) {
        await q.walk('varrock to paterdomus trapdoor', [
            { x: 3272, z: 3421, tol: 2 },
            { x: 3282, z: 3428, tol: 2 },
            { x: 3285, z: 3442, tol: 2 },
            { x: NORTH_TRAPDOOR.x, z: NORTH_TRAPDOOR.z - 1, tol: 1 },
        ]);
        await q.climb('paterdomus trapdoor', () => q.locAt(NORTH_TRAPDOOR.x, NORTH_TRAPDOOR.z) ?? NORTH_TRAPDOOR, /climb-down|^open$/i, under, 6);
    }
    if (under() && x() <= GATE1.x + 7 && z() >= GATE1.z) {
        await q.walk('to cellar gate 1', [{ x: GATE1.x, z: GATE1.z, tol: 0 }]);
        await q.step('cellar gate 1', () => { const k = q.locAt(GATE1.x, GATE1.z) ?? GATE1; return q.opLoc(k, q.opIndex(k, /^open$/i)); }, () => z() < GATE1.z, 12, 5);
    }
    if (under() && x() <= GATE2.x) {
        await q.walk('to cellar gate 2', [{ x: GATE2.x, z: GATE2.z, tol: 0 }]);
        await q.step('cellar gate 2', () => { const k = q.locAt(GATE2.x, GATE2.z) ?? GATE2; return q.opLoc(k, q.opIndex(k, /^open$/i)); }, () => x() > GATE2.x, 12, 5);
    }
    if (under()) {
        await q.walk('to holy barrier canifis', [{ x: BARRIER.x, z: BARRIER.z + 1, tol: 1 }]);
        await q.climb('holy barrier canifis', () => q.findLoc(l => l.id === BARRIER.id && l.distance <= 6) ?? BARRIER, /pass/i, () => !under(), 4);
    }
    await q.walk('to hair of the dog', [{ x: 3433, z: 3485, tol: 1 }, { x: 3503, z: 3477, tol: 3 }]);
}

// =============================================================================
// 1. PRIEST IN PERIL
// =============================================================================
async function runPriestInPeril(q: QuestCtx, h: RunnerContext['helpers']): Promise<void> {
    const ROALD = { x: 3218, z: 3475 };
    const TEMPLE_DOOR = { id: 3489, x: 3408, z: 3489 };
    const NORTH_TRAPDOOR = { id: 1568, x: 3405, z: 3507 };
    const DOG = { x: 3405, z: 9902 };
    const CELLAR_LADDER = { id: 1755, x: 3405, z: 9907 };
    const GATE1 = { id: 3444, x: 3405, z: 9895 };
    const GATE2 = { id: 3445, x: 3431, z: 9897 };
    const WELL = { id: 3485, x: 3423, z: 9890 };
    const DREZEL2 = { x: 3440, z: 9895 };
    const STAIRS_UP = { id: 1738, x: 3417, z: 3484 };
    const LADDER_UP = { id: 1747, x: 3410, z: 3485 };
    const CELL = { id: 3463, x: 3415, z: 3489 };
    const DREZEL = { x: 3417, z: 3489 };
    const COFFIN = { id: 3480, x: 3413, z: 3486 };
    const BANK = { x: 3253, z: 3420 };
    const MONUMENTS = [
        { id: 3493, x: 3416, z: 9890 }, { id: 3499, x: 3418, z: 9894 }, { id: 3494, x: 3423, z: 9895 }, { id: 3496, x: 3423, z: 9884 },
        { id: 3497, x: 3427, z: 9894 }, { id: 3495, x: 3428, z: 9890 }, { id: 3498, x: 3427, z: 9885 },
    ];
    const EAST = [{ x: 3272, z: 3421, tol: 2 }, { x: 3282, z: 3428, tol: 2 }, { x: 3285, z: 3442, tol: 2 }];

    let questDone = false;
    const done0 = q.msgCount(/quest complete/i);
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > done0 || h.questStateOf(q, 'Priest in Peril') === 'complete') questDone = true; });
    try {
        const under = () => (q.pos()?.worldZ ?? 0) > 9000;
        const x = () => q.pos()?.worldX ?? 0;
        const z = () => q.pos()?.worldZ ?? 0;
        const inNorthCellar = () => under() && x() <= 3412 && z() >= GATE1.z;
        const inSanctum = () => under() && x() > GATE2.x;
        const inTemple = () => q.lvl() === 0 && z() >= 3480 && z() <= 3500 && x() <= 3420 && (x() >= 3409 || (x() === 3408 && (z() < 3488 || z() > 3489)));
        const PFMAGIC = 12;
        const setPfMagic = async (on: boolean) => {
            const p: any = q.st()?.prayers;
            if (!!p?.activePrayers?.[PFMAGIC] === on || (on && (p?.prayerPoints ?? 0) <= 0)) return;
            await q.step(`pfmagic ${on}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: PFMAGIC, reason: 'SDK' }), () => !!(q.st() as any)?.prayers?.activePrayers?.[PFMAGIC] === on, 3, 3);
        };

        const cross = async (label: string, l: { id: number; x: number; z: number }, op: RegExp, through: () => boolean): Promise<void> => {
            await q.step(label, () => { const k = q.locAt(l.x, l.z) ?? l; return q.opLoc(k, q.opIndex(k, op)); }, through, 12, 5);
        };
        const pipGuard = createOwnKillLootGuard();
        const kill = async (label: string, pick: () => any, done: () => boolean, ticks = 80): Promise<void> => {
            for (let i = 0; i < 6 && !done(); i++) {
                await q.fightReady(label);
                pipGuard.observe(q.st(), q.T());
                const n = pick();
                if (!n) { await q.waitTicks(2); continue; }
                const alive = () => (q.st()?.nearbyNpcs ?? []).some((m: any) => m.index === n.index);
                const rounds = Math.max(1, Math.ceil(ticks / 6));
                for (let k = 0; k < rounds && !done() && alive(); k++) {
                    await q.fightReady(label);
                    pipGuard.observe(q.st(), q.T());
                    const cur = (q.st()?.nearbyNpcs ?? []).find((m: any) => m.index === n.index) ?? n;
                    pipGuard.noteAttacked(q.st(), cur, q.T());
                    const engaged = isPlayerTargetingNpc(q.st(), cur.index);
                    if (!engaged) await q.attack(cur);
                    await q.waitUntil(() => done() || !alive(), 6);
                }
                pipGuard.observe(q.st(), q.T());
            }
            if (!done()) await q.fail(`kill ${label}`);
        };
        const upToDrezel = async (label: string): Promise<void> => {
            if (q.lvl() === 0) await q.climb(`${label} stairs up`, () => q.findLoc(l => l.id === STAIRS_UP.id && l.distance <= 12) ?? STAIRS_UP, /climb-up|^climb$/i, () => q.lvl() === 1);
            if (q.lvl() === 1) await q.climb(`${label} ladder up`, () => q.findLoc(l => l.id === LADDER_UP.id && l.distance <= 12) ?? LADDER_UP, /climb-up/i, () => q.lvl() === 2);
        };
        const downFromDrezel = async (label: string): Promise<void> => {
            if (q.lvl() === 2) await q.climb(`${label} ladder down`, () => q.findLoc(l => /ladder/i.test(l.name) && l.distance <= 12), /climb-down/i, () => q.lvl() === 1);
            if (q.lvl() === 1) await q.climb(`${label} stairs down`, () => q.findLoc(l => /stair/i.test(l.name) && l.distance <= 12), /climb-down|^climb$/i, () => q.lvl() === 0);
        };
        const leaveTemple = async (label: string): Promise<void> => {
            if (q.lvl() > 0 && !under()) await downFromDrezel(label);
            if (!inTemple()) return;
            await q.walk(`${label} temple door`, [{ x: TEMPLE_DOOR.x + 1, z: TEMPLE_DOOR.z, tol: 0 }]);
            await q.step(`${label} temple door out`, () => { const d = q.locAt(TEMPLE_DOOR.x, TEMPLE_DOOR.z) ?? TEMPLE_DOOR; return q.opLoc(d, q.opIndex(d, /^open$/i)); }, () => x() <= TEMPLE_DOOR.x || !q.shutAt(TEMPLE_DOOR.x, TEMPLE_DOOR.z), 8, 5);
            await q.dash(`${label} out of temple`, TEMPLE_DOOR.x - 2, TEMPLE_DOOR.z, 1, 8);
        };
        const toTrapdoor = async (label: string): Promise<void> => {
            if (under()) return;
            await leaveTemple(label);
            await q.walk(`${label} to trapdoor`, [...(x() < 3290 ? EAST : []), { x: NORTH_TRAPDOOR.x, z: NORTH_TRAPDOOR.z - 1, tol: 1 }]);
            await q.climb(`${label} trapdoor`, () => q.locAt(NORTH_TRAPDOOR.x, NORTH_TRAPDOOR.z) ?? NORTH_TRAPDOOR, /climb-down|^open$/i, under, 6);
        };
        const upCellar = async (label: string): Promise<void> => {
            if (!under()) return;
            await q.walk(`${label} to cellar ladder`, [{ x: CELLAR_LADDER.x, z: CELLAR_LADDER.z - 1, tol: 1 }]);
            await q.climb(`${label} cellar ladder`, () => q.locAt(CELLAR_LADDER.x, CELLAR_LADDER.z) ?? CELLAR_LADDER, /climb-up/i, () => !under());
        };
        const intoTemple = async (label: string): Promise<void> => {
            if (under()) await upCellar(label);
            if (inTemple() || (q.lvl() > 0 && !under())) return;
            await q.walk(`${label} to temple`, [...(x() < 3290 ? EAST : []), { x: TEMPLE_DOOR.x - 1, z: TEMPLE_DOOR.z, tol: 1 }]);
            await cross(`${label} temple door`, TEMPLE_DOOR, /^open$/i, () => x() >= TEMPLE_DOOR.x + 1 && !under());
        };

        const stage = await readQuestJournalStage(q, 'priestperil', /Priest in Peril/i, priestPerilJournalStage);
        if (stage < 1) {
            await q.walk('to roald', [{ x: ROALD.x, z: ROALD.z, tol: 2 }]);
            await q.talk('roald 1', /^king roald$/i, [/^sure\.?$/i], () => q.sawText(/many thanks adventurer/i), ROALD, 60);
        }
        if (stage < 2) {
            await q.walk('to temple', [...(x() < 3290 ? EAST : []), { x: TEMPLE_DOOR.x - 1, z: TEMPLE_DOOR.z, tol: 1 }]);
            await q.step('knock', () => { const k = q.locAt(TEMPLE_DOOR.x, TEMPLE_DOOR.z) ?? TEMPLE_DOOR; return q.opLoc(k, q.opIndex(k, /knock/i)); }, () => q.dialogOpen(), 12, 4);
            await q.converse([/roald sent me to check on drezel/i, /^sure\.?$/i], () => q.sawText(/one dead dog coming up/i), 60);
            await q.converse([], () => !q.dialogOpen(), 6);
        }
        if (stage < 3) {
            await toTrapdoor('dog');
            await q.waitUntil(() => !!q.npc(/^temple guardian$/i), 10);
            if (!q.npc(/^temple guardian$/i)) await q.walk('to dog', [{ x: DOG.x, z: DOG.z + 2, tol: 2 }]);
            await kill('dog', () => q.npc(/^temple guardian$/i), () => !q.npc(/^temple guardian$/i), 60);
        }
        if (stage < 4) {
            if (under()) await upCellar('roald 2');
            await teleWithAirStaff(q, h, 'varrock teleport 1', 'magic:varrock_teleport', 3212, 3424);
            await q.walk('to roald', [{ x: ROALD.x, z: ROALD.z, tol: 1 }]);
            await q.talk('roald 2', /^king roald$/i, [], () => q.sawText(/see you beheaded for high treason/i), ROALD, 80);
        }
        if (stage < 5) {
            await intoTemple('drezel');
            if (!q.has(ID.goldKey) && !q.has(ID.ironKey)) {
                if (q.lvl() > 0) await downFromDrezel('monk');
                await setPfMagic(true);
                try {
                    await kill('monk', () => (q.st()?.nearbyNpcs ?? []).filter((n: any) => /^monk of zamorak$/i.test(n.name) && n.combatLevel === 30).sort((a: any, b: any) => a.distance - b.distance)[0],
                        () => q.has(ID.goldKey) || !!pipGuard.findSafeLoot(q.st(), ID.goldKey, q.T()), 60);
                } finally {
                    await setPfMagic(false).catch(() => {});
                }
                for (let i = 0; i < 10 && !q.has(ID.goldKey); i++) {
                    if (i % 3 === 0) await pickupSafeGroundItem(q, pipGuard, ID.goldKey, { timeoutTicks: 4 });
                    await q.waitTicks(1);
                }
                if (!q.has(ID.goldKey)) await q.fail('no golden key');
            }
            await upToDrezel('drezel 1');
            await q.walk('to cell', [{ x: CELL.x, z: CELL.z, tol: 1 }]);
            await q.step('talk-through', () => { const k = q.locAt(CELL.x, CELL.z) ?? CELL; return q.opLoc(k, q.opIndex(k, /talk/i)); }, () => q.dialogOpen(), 12, 4);
            await q.converse([/^tell me anyway/i, /^yes\.?$/i], () => q.sawText(/let's get you out of here/i), 120);
            await q.converse([], () => !q.dialogOpen(), 6);
        }
        if (stage < 6) {
            await downFromDrezel('key');
            await toTrapdoor('key');
            if (inNorthCellar()) {
                await q.walk('to gate 1', [{ x: GATE1.x, z: GATE1.z, tol: 0 }]);
                await cross('gate 1', GATE1, /^open$/i, () => z() < GATE1.z);
            }
            for (const m of MONUMENTS) {
                if (q.has(ID.ironKey)) break;
                const n0 = q.msgCount(/nothing interesting|you swap/i);
                await q.useOnLoc(ID.goldKey, q.locAt(m.x, m.z) ?? m);
                await q.waitUntil(() => q.has(ID.ironKey) || q.msgCount(/nothing interesting|you swap/i) > n0, 25);
            }
            if (!q.has(ID.ironKey)) await q.fail('no iron key');
            await q.step('well', () => q.useOnLoc(ID.bucket, q.locAt(WELL.x, WELL.z) ?? WELL), () => q.has(ID.murky), 20, 4);
            await q.walk('to gate 1 back', [{ x: GATE1.x, z: GATE1.z - 1, tol: 0 }]);
            await cross('gate 1 back', GATE1, /^open$/i, () => z() >= GATE1.z);
            await upCellar('key');
            await intoTemple('drezel 2');
            await upToDrezel('drezel 2');
            await q.walk('to cell 2', [{ x: CELL.x, z: CELL.z, tol: 1 }]);
            await q.step('iron key', () => q.useOnLoc(ID.ironKey, q.locAt(CELL.x, CELL.z) ?? CELL), () => !q.has(ID.ironKey), 12, 4);
            await q.converse([], () => !q.dialogOpen(), 8);
        }
        if (stage < 7) {
            await cross('cell door', CELL, /^open$/i, () => x() > CELL.x);
            await q.talk('drezel bless', /^drezel$/i, [], () => q.has(ID.blessedWater), DREZEL, 60);
            await cross('cell door out', CELL, /^open$/i, () => x() <= CELL.x);
            await q.step('coffin', () => q.useOnLoc(ID.blessedWater, q.locAt(COFFIN.x, COFFIN.z) ?? COFFIN), () => !q.has(ID.blessedWater), 12, 4);
        }
        if (stage < 8) {
            await cross('cell door 2', CELL, /^open$/i, () => x() > CELL.x);
            await q.talk('drezel free', /^drezel$/i, [], () => q.sawText(/meet you down by the monument/i), DREZEL, 60);
            await cross('cell door out 2', CELL, /^open$/i, () => x() <= CELL.x);
        }
        const enterMausoleum = async (label: string): Promise<void> => {
            if (inSanctum()) return;
            if (q.lvl() > 0 && !under()) await downFromDrezel(label);
            if (!under()) await toTrapdoor(label);
            if (inNorthCellar()) {
                await q.walk(`to gate 1 ${label}`, [{ x: GATE1.x, z: GATE1.z, tol: 0 }]);
                await cross(`gate 1 ${label}`, GATE1, /^open$/i, () => z() < GATE1.z);
            }
            if (x() <= GATE2.x) {
                await q.walk(`to gate 2 ${label}`, [{ x: GATE2.x, z: GATE2.z, tol: 0 }]);
                await cross(`gate 2 ${label}`, GATE2, /^open$/i, () => x() > GATE2.x);
            }
        };
        if (stage < 10) {
            await enterMausoleum('mausoleum');
            await q.talk('drezel 10', /^drezel$/i, [], () => q.sawText(/fifty should be sufficient/i), DREZEL2, 80);
        }
        if (q.has(ID.ess)) {
            await enterMausoleum('essence 1');
            if (!q.npc(/^drezel$/i)) await q.walk('to drezel', [{ x: DREZEL2.x, z: DREZEL2.z, tol: 3 }]);
            await q.step('essence 1', () => { const d = q.npc(/^drezel$/i); return d ? q.useOnNpc(ID.ess, d) : q.waitTicks(1); }, () => !q.has(ID.ess) || questDone, 20, 4);
            await q.converse([], () => !q.dialogOpen() || questDone, 10);
        }
        for (let trip = 0; trip < 2 && !questDone; trip++) {
            if (under()) {
                if (inSanctum()) {
                    await q.walk('to gate 2 out', [{ x: GATE2.x + 1, z: GATE2.z, tol: 0 }]);
                    await cross('gate 2 out', GATE2, /^open$/i, () => x() <= GATE2.x);
                }
                if (!inNorthCellar()) {
                    await q.walk('to gate 1 out', [{ x: GATE1.x, z: GATE1.z - 1, tol: 0 }]);
                    await cross('gate 1 out', GATE1, /^open$/i, () => z() >= GATE1.z);
                }
                await upCellar('bank');
            }
            await teleWithAirStaff(q, h, `varrock tele ess ${trip + 2}`, 'magic:varrock_teleport', 3212, 3424);
            await q.walk('to bank ess', [{ x: BANK.x, z: BANK.z, tol: 1 }]);
            await h.openBankChecked(q);
            const isFinalEssTrip = bankCount(q, ID.ess) <= 27 && trip === 0;
            await h.depositAllExceptIds(q, isFinalEssTrip ? new Set([ID.coins, ID.kingsSummons]) : new Set([ID.coins, ID.kingsSummons, ID.law, ID.air, ID.fire, ID.staffAir]));
            const takeEss = Math.min(28 - q.inv().length, bankCount(q, ID.ess));
            await h.withdrawIds(q, [{ id: ID.ess, amount: takeEss }]);
            await h.closeBankChecked(q);
            await enterMausoleum(`essence ${trip + 2}`);
            if (!q.npc(/^drezel$/i)) await q.walk('to drezel', [{ x: DREZEL2.x, z: DREZEL2.z, tol: 3 }]);
            await q.step(`essence ${trip + 2}`, () => { const d = q.npc(/^drezel$/i); return d ? q.useOnNpc(ID.ess, d) : q.waitTicks(1); }, () => !q.has(ID.ess) || questDone, 20, 4);
            await q.waitUntil(() => questDone || !q.has(ID.ess), 20);
            await q.converse([], () => !q.dialogOpen(), 10);
        }
        if (!questDone) await q.fail('Priest in Peril did not complete');
    } finally {
        off();
    }
}

// =============================================================================
// 2. NATURE SPIRIT (adapted from scripts/generated/quest-druidspirit.ts)
// =============================================================================
async function runNatureSpirit(q: QuestCtx, h: RunnerContext['helpers']): Promise<void> {
    const DREZEL = { x: 3440, z: 9895 };
    const BARRIER = { id: 3443, x: 3440, z: 9886 };
    const TRAPDOOR = { id: 3432, x: 3422, z: 3485 };
    const GATE_L = { id: 3506, x: 3444, z: 3458 };
    const BRIDGE = { id: 3522, x: 3440, z: 3329 };
    const SOUTH = { x: 3440, z: 3327 };
    const BOWL = { id: 2964, x: 3437, z: 3337 };
    const GROTTO_DOOR = { id: 3516, x: 3440, z: 3337 };
    const GROTTO_TREE = { id: 3517, x: 3439, z: 3338 };
    const STONE_NATURE = { id: 3527, x: 3439, z: 3336 };
    const STONE_FAITH = { x: 3440, z: 3335 };
    const STONE_SPIRIT = { id: 3529, x: 3441, z: 3336 };
    const GROTTO = { id: 3520, x: 3441, z: 9740 };
    const ROOTWALL = { id: 3525, x: 3442, z: 9733 };
    const BLOOM = { x: 3430, z: 3330 };
    const GROWN = [3509, 3511, 3513];

    let questDone = false;
    const done0 = q.msgCount(/quest complete/i);
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > done0 || h.questStateOf(q, 'Nature Spirit') === 'complete') questDone = true; });
    try {
        const x = () => q.pos()?.worldX ?? 0;
        const z = () => q.pos()?.worldZ ?? 0;
        const under = () => z() > 9000;
        const inCamp = () => !under() && x() >= 3434 && x() <= 3448 && z() >= 3330 && z() <= 3344;
        const filliman = /^filliman tarlock$|^nature spirit$/i;
        const drezel = /^drezel$/i;
        const nsGuard = createOwnKillLootGuard();
        const NS_SPAWNS: readonly FixedGroundSpawn[] = [
            { id: ID.bowl, x: 3440, z: 3338, level: 0, radius: 10, playerPrivate: true, label: 'ns_bowl' },
            { id: ID.mirror, x: 3440, z: 3338, level: 0, radius: 10, playerPrivate: true, label: 'ns_mirror' },
        ];
        const pickup = async (label: string, id: number, at: { x: number; z: number }): Promise<void> => {
            if (q.has(id)) return;
            if (q.cheb(at.x, at.z) > 1) await q.walk(`to ${label}`, [{ x: at.x + 1, z: at.z, tol: 1 }]);
            await q.step(label, () => pickupSafeGroundItem(q, nsGuard, id, { extraAllowlist: NS_SPAWNS, timeoutTicks: 6, allowUnreachable: true }), () => q.has(id), 10, 4);
        };
        const useItem = (id: number, op: number) => q.s.direct({ type: 'useInventoryItem', slot: q.slot(id)!, optionIndex: op, reason: 'SDK' });
        const closeDialog = async (): Promise<void> => { await q.converse([/^ok,? thanks/i], () => !q.dialogOpen(), 30); };
        const jump = async (label: string, north: boolean): Promise<void> => {
            const across = () => north ? inCamp() : (z() <= 3329 && !under());
            for (let i = 0; i < 6 && !across(); i++) {
                await q.guard(label);
                if (north && z() > 3328) await q.walk(`${label} to bridge`, [{ x: SOUTH.x, z: SOUTH.z, tol: 1 }]);
                if (!north && z() > 3332) await q.dash(`${label} to bridge`, 3440, 3332, 0, 12);
                const bz = north ? BRIDGE.z : BRIDGE.z + 2;
                const b = q.findLoc(l => l.id === BRIDGE.id && l.x === BRIDGE.x && l.z === bz) ?? { ...BRIDGE, z: bz };
                await q.opLoc(b, q.opIndex(b, /jump/i));
                await q.waitUntil(across, 14);
            }
            if (!across()) await q.fail(`jump ${label}`);
        };
        const gateIn = async (label: string): Promise<void> => {
            await q.walk(`${label} to gate`, [{ x: 3443, z: 3459, tol: 1 }]);
            await q.step(`${label} gate`, () => { const g = q.findLoc(l => (l.id === 3506 || l.id === 3507) && l.distance <= 4) ?? GATE_L; return q.opLoc(g, q.opIndex(g, /^open$/i)); },
                () => z() <= 3457, 12, 5);
        };
        const gateOut = async (label: string): Promise<void> => {
            await q.walk(`${label} to gate`, [{ x: 3443, z: 3457, tol: 1 }]);
            await q.step(`${label} gate`, () => { const g = q.findLoc(l => (l.id === 3506 || l.id === 3507) && l.distance <= 4) ?? GATE_L; return q.opLoc(g, q.opIndex(g, /^open$/i)); },
                () => z() >= 3458, 12, 5);
        };
        const enterDoor = async (label: string, ok: () => boolean): Promise<void> => {
            await q.step(label, () => { const d = q.locAt(GROTTO_DOOR.x, GROTTO_DOOR.z) ?? GROTTO_DOOR; return q.opLoc(d, q.opIndex(d, /enter/i)); }, ok, 15, 4);
        };
        const fillimanNear = () => !!q.npc(filliman);
        const ensureFilliman = async (label: string): Promise<void> => {
            if (fillimanNear()) return;
            await enterDoor(`${label} door`, () => q.dialogOpen() || fillimanNear());
            await closeDialog();
        };

        if (z() > 3457 || under()) {
            await q.talk('drezel start ns', drezel, [/anything else interesting/i, /what is it, i may be able to help/i, /yes, i'll go and look for him/i, /yes, i'm sure/i],
                () => q.has(ID.meatPie) || q.sawText(/filliman tarlock/i), DREZEL, 80);
            for (const pieId of [ID.applePie, ID.meatPie]) {
                if (q.has(pieId)) await h.dropAllId(q, pieId);
            }
            await q.walk('to barrier ns', [{ x: BARRIER.x, z: BARRIER.z + 1, tol: 1 }]);
            await q.climb('barrier ns', () => q.findLoc(l => l.id === BARRIER.id && l.distance <= 6) ?? BARRIER, /pass/i, () => !under(), 4);
            await gateIn('in 1');
        }
        if (!inCamp()) await jump('camp 1', true);
        await pickup('bowl', ID.bowl, BOWL);
        await pickup('mirror', ID.mirror, BOWL);
        await enterDoor('door 1', () => q.dialogOpen());
        await q.converse([/how long have you been a ghost/i], () => q.sawText(/pull one over on me/i), 60);
        await closeDialog();
        await ensureFilliman('mirror');
        await q.step('mirror on filliman', () => { const n = q.npc(filliman); return n ? q.useOnNpc(ID.mirror, n) : q.waitTicks(1); }, () => q.dialogOpen() || q.sawText(/where did i put my journal/i), 15, 4);
        await q.converse([], () => q.sawText(/where did i put my journal/i), 40);
        await closeDialog();
        await q.step('grotto tree', () => { const t = q.locAt(GROTTO_TREE.x, GROTTO_TREE.z) ?? GROTTO_TREE; return q.opLoc(t, q.opIndex(t, /search/i)); }, () => q.has(ID.nsJournal), 12, 4);
        await q.converse([], () => !q.dialogOpen(), 10);
        await ensureFilliman('journal');
        await q.step('journal on filliman', () => { const n = q.npc(filliman); return n ? q.useOnNpc(ID.nsJournal, n) : q.waitTicks(1); }, () => q.dialogOpen() || !q.has(ID.nsJournal), 15, 4);
        await q.converse([/^how can i help/i], () => q.has(ID.spell), 80);
        await closeDialog();

        await jump('out 1', false);
        await gateOut('out 1');
        await q.walk('to trapdoor ns', [{ x: TRAPDOOR.x + 1, z: TRAPDOOR.z, tol: 1 }]);
        for (let i = 0; i < 8 && !under(); i++) {
            await q.guard('trapdoor ns');
            const t = q.findLoc(l => (l.id === 3432 || l.id === 3433) && l.distance <= 6) ?? TRAPDOOR;
            await q.opLoc(t, 1);
            await q.waitUntil(() => under() || (t.id === 3432 && !!q.findLoc(l => l.id === 3433 && l.distance <= 6)), 6);
        }
        if (!under()) await q.fail('trapdoor ns');
        await q.talk('drezel bless ns', drezel, [], () => q.sawText(/you're now blessed/i), DREZEL, 80);
        await q.walk('to barrier 2 ns', [{ x: BARRIER.x, z: BARRIER.z + 1, tol: 1 }]);
        await q.climb('barrier 2 ns', () => q.findLoc(l => l.id === BARRIER.id && l.distance <= 6) ?? BARRIER, /pass/i, () => !under(), 4);
        await gateIn('in 2');
        await q.walk('to bloom', [{ x: BLOOM.x, z: BLOOM.z, tol: 0 }]);
        const grown = () => q.findLoc(l => GROWN.includes(l.id) && Math.max(Math.abs(l.x - x()), Math.abs(l.z - z())) <= 1);
        await q.step('cast bloom', () => useItem(ID.spell, 1), () => q.has(ID.usedSpell), 8, 5);
        await q.step('pick fungus', () => { const g = grown(); return g ? q.opLoc(g, q.opIndex(g, /pick/i)) : q.waitTicks(1); }, () => q.has(ID.mushroom), 8, 5);

        await jump('camp 2', true);
        await enterDoor('door 2', () => q.dialogOpen());
        await q.converse([], () => q.sawText(/other components of the spell/i), 40);
        await closeDialog();
        await q.step('fungus on stone', () => q.useOnLoc(ID.mushroom, q.locAt(STONE_NATURE.x, STONE_NATURE.z) ?? STONE_NATURE), () => !q.has(ID.mushroom), 10, 4);
        await q.step('spell on stone', () => q.useOnLoc(ID.usedSpell, q.locAt(STONE_SPIRIT.x, STONE_SPIRIT.z) ?? STONE_SPIRIT), () => !q.has(ID.usedSpell), 10, 4);
        await q.converse([], () => !q.dialogOpen(), 10);
        await ensureFilliman('puzzle');
        await q.dash('faith stone', STONE_FAITH.x, STONE_FAITH.z, 0, 10);
        await q.step('talk puzzle', () => { const n = q.npc(filliman); return n ? q.talkTo(n) : q.waitTicks(1); }, () => q.dialogOpen(), 8, 4);
        await q.converse([/solved the puzzle/i], () => q.sawText(/come through now into the grotto/i), 40);
        await q.converse([], () => !q.dialogOpen(), 10);
        await enterDoor('door 3', under);
        const search = () => { const g = q.findLoc(l => l.id === GROTTO.id && l.distance <= 12) ?? GROTTO; return q.opLoc(g, q.opIndex(g, /search/i)); };
        await q.step('grotto search 1', search, () => q.dialogOpen(), 12, 4);
        await q.converse([], () => q.sawText(/bring to me a silver sickle/i), 60);
        await closeDialog();
        await q.step('grotto search 2', search, () => q.dialogOpen(), 12, 4);
        await q.converse([], () => q.has(ID.pouchEmpty), 60);
        await q.converse([], () => !q.dialogOpen(), 20);
        if (!q.has(ID.blessedSickle)) await q.fail('no blessed sickle');

        await q.step('rootwall', () => { const r = q.findLoc(l => l.id === ROOTWALL.id && l.distance <= 12) ?? ROOTWALL; return q.opLoc(r, q.opIndex(r, /exit/i)); }, () => !under(), 12, 4);
        await jump('out 2', false);
        for (const trash of [ID.mirror, ID.bowl, ID.applePie, ID.meatPie, 2959]) {
            if (q.has(trash)) await h.dropAllId(q, trash);
        }
        await q.walk('to bloom 2', [{ x: BLOOM.x, z: BLOOM.z, tol: 0 }]);
        const harvest = () => q.cnt(ID.mushroom) + q.cnt(ID.stem) + q.cnt(ID.pear);
        for (let i = 0; i < 24 && harvest() < 3; i++) {
            await q.guard('harvest');
            if (q.has(2959)) await h.dropAllId(q, 2959);
            if (!grown()) {
                if (x() !== BLOOM.x || z() !== BLOOM.z) await q.walk('to bloom 2 center', [{ x: BLOOM.x, z: BLOOM.z, tol: 0 }]);
                await useItem(ID.blessedSickle, 3);
                await q.waitUntil(() => !!grown(), 4);
            }
            const g = [3513, 3511, 3509].map(id => q.findLoc(l => l.id === id && Math.max(Math.abs(l.x - x()), Math.abs(l.z - z())) <= 1)).find(Boolean);
            if (!g) continue;
            const h0 = harvest();
            await q.opLoc(g, q.opIndex(g, /pick|take/i));
            await q.waitUntil(() => harvest() > h0, 6);
        }
        if (harvest() < 3) await q.fail('harvest');
        await q.step('fill pouch', () => useItem(ID.pouchEmpty, 1), () => q.has(ID.pouch), 6, 4);

        const kills = () => q.msgCount(/that's one ghast|that's two ghasts|that's all three ghasts/i);
        const visible = () => (q.st()?.nearbyNpcs ?? []).filter((n: any) => /^ghast$/i.test(n.name) && n.combatLevel > 0).sort((a: any, b: any) => a.distance - b.distance)[0];
        const hidden = () => (q.st()?.nearbyNpcs ?? []).filter((n: any) => /^ghast$/i.test(n.name) && !(n.combatLevel > 0) && n.distance <= 6).sort((a: any, b: any) => a.distance - b.distance)[0];
        for (let i = 0; i < 180 && kills() < 3; i++) {
            await q.guard('ghasts');
            const v = visible();
            if (v) {
                const k0 = kills();
                const engaged = isPlayerTargetingNpc(q.st(), v.index);
                if (!engaged) await q.attack(v);
                await q.waitUntil(() => kills() > k0 || !(q.st()?.nearbyNpcs ?? []).some((m: any) => m.index === v.index && m.combatLevel > 0), 8);
                continue;
            }
            const hGhost = hidden();
            if (hGhost && q.has(ID.pouch)) { await q.useOnNpc(ID.pouch, hGhost); await q.waitUntil(() => !!visible(), 4); continue; }
            await q.waitTicks(1);
        }
        if (kills() < 3) await q.fail('ghasts');
        await jump('camp 3', true);
        await enterDoor('door 4', under);
        await q.step('grotto search 3', search, () => q.dialogOpen() || questDone, 12, 4);
        await q.converse([], () => questDone, 60);
        await q.converse([], () => !q.dialogOpen(), 20);
        await q.waitTicks(2);
        await q.converse([], () => !q.dialogOpen(), 20);
        if ((q.st()?.modalInterface ?? -1) > 0) await q.s.direct({ type: 'closeModal', reason: 'SDK' });
        await q.step('rootwall exit', async () => {
            if ((q.st()?.modalInterface ?? -1) > 0) await q.s.direct({ type: 'closeModal', reason: 'SDK' });
            if (q.dialogOpen()) return q.converse([], () => !q.dialogOpen(), 10);
            const r = q.findLoc(l => (l.id === ROOTWALL.id || l.id === 3526) && l.distance <= 12) ?? { id: 3526, x: 3442, z: 9733 };
            return q.opLoc(r, q.opIndex(r, /exit/i));
        }, () => !under(), 12, 6);
        await jump('out 3', false);
    } finally {
        off();
    }
}

// =============================================================================
// 3. SHADES OF MORT'TON (keeps serum_book + buys 6x Plank for Myreque)
// =============================================================================
async function runShadesOfMortton(q: QuestCtx, h: RunnerContext['helpers']): Promise<void> {
    const SHELF = { id: 4062, x: 3481, z: 3279 };
    const TABLE = { id: 4064, x: 3482, z: 3278 };
    const RAZMIRE = { x: 3489, z: 3296 };
    const ULSQUIRE = { x: 3496, z: 3289 };
    const ALTAR = { x: 3506, z: 3316 };
    const PYRE = { id: 4093, x: 3504, z: 3275 };
    const WALLS: Array<[number, number]> = [
        [3504, 3314], [3504, 3315], [3504, 3316], [3504, 3317], [3504, 3318],
        [3505, 3314], [3505, 3318], [3506, 3318], [3507, 3314], [3507, 3318],
        [3508, 3314], [3508, 3315], [3508, 3316], [3508, 3317], [3508, 3318],
    ];
    const wallLevel = (id: number): number => (id >= 4068 && id <= 4078 ? id - 4068 : id >= 4079 && id <= 4089 ? id - 4079 : -1);

    let questDone = false;
    const done0 = q.msgCount(/completed a quest|quest complete/i);
    const off = q.s.onTick(() => { if (q.msgCount(/completed a quest|quest complete/i) > done0 || h.questStateOf(q, 'Shades of Mortton') === 'complete') questDone = true; });
    try {
        const client: any = (q.s as any).client;
        const repairedP = (): number => client.var?.[343] ?? 0;
        const resourcesP = (): number => client.var?.[344] ?? 0;
        const sanctityP = (): number => client.var?.[345] ?? 0;
        const serum = (): number | undefined => ID.serum.find(id => q.has(id));
        const first = (ids: number[]): number | undefined => ids.find(id => q.has(id));
        const shut = () => q.converse([], () => !q.dialogOpen(), 12);
        const chat = async (pats: RegExp[], ok: () => boolean, maxTicks: number, pick?: (opts: string[]) => RegExp | undefined): Promise<boolean> => {
            for (let i = 0; i < maxTicks && !q.stats.died; i++) {
                if (ok()) return true;
                const d: any = q.s.sdk.getDialog();
                if (d?.isOpen && !d.isWaiting) {
                    const opts: any[] = d.options ?? [];
                    let idx: number | undefined;
                    const want = pick?.(opts.map(o => o.text));
                    if (want) idx = opts.find(o => want.test(o.text))?.index;
                    if (idx === undefined) for (const re of [...pats].reverse()) { const o = opts.find(o => re.test(o.text)); if (o) { idx = o.index; break; } }
                    await q.s.sdk.sendClickDialog(idx ?? 0);
                }
                await q.waitTicks(1);
            }
            return ok();
        };
        const npcOf = (who: 'razmire' | 'ulsquire') => q.npc(who === 'razmire' ? /razmire/i : /ulsquire/i);
        const visible = (who: 'razmire' | 'ulsquire') => !/^afflicted/i.test(npcOf(who)?.name ?? 'Afflicted');
        const open = async (label: string, who: 'razmire' | 'ulsquire', op = 1) => {
            const home = who === 'razmire' ? RAZMIRE : ULSQUIRE;
            for (let i = 0; i < 4 && !q.dialogOpen() && !q.st()?.shop?.isOpen; i++) {
                await q.guard(label);
                if (!npcOf(who) || q.cheb(home.x, home.z) > 10) await q.walk(`${label} approach`, [{ x: home.x, z: home.z + 1, tol: 3 }]);
                let n = npcOf(who);
                if (!n) { await q.waitTicks(1); continue; }
                if (n.distance > 2 || i > 0) { await q.walk(`${label} to npc`, [{ x: n.x, z: n.z, tol: 1 }]); n = npcOf(who) ?? n; }
                if (op === 1 && !visible(who)) {
                    const sv = serum();
                    if (!sv) await q.fail(`${label}: no serum`);
                    await q.useOnNpc(sv!, n);
                } else {
                    await q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: op, reason: 'SDK' });
                }
                await q.waitUntil(() => q.dialogOpen() || !!q.st()?.shop?.isOpen, 20);
            }
            if (!q.dialogOpen() && !q.st()?.shop?.isOpen) await q.fail(`open ${label}`);
        };
        const buy = async (label: string) => {
            if (!q.st()?.shop?.isOpen) { await shut(); await open(label, 'razmire', visible('razmire') ? 4 : 1); }
            if (!q.st()?.shop?.isOpen) await chat([/open a store for me/i, /building store/i], () => !!q.st()?.shop?.isOpen, 40);
            if (!q.st()?.shop?.isOpen) await q.fail(`${label}: store not open`);
            const free = 28 - q.inv().length;
            const sets = Math.max(1, Math.min(8, Math.floor((free - 1) / 2)));
            for (const [re, id, n] of [[/^plank$/i, ID.plank, sets], [/limestone brick/i, ID.brick, sets], [/swamp paste/i, ID.paste, 5 * sets]] as Array<[RegExp, number, number]>) {
                for (let k = 0; k < 4 && q.cnt(id) < n; k++) {
                    await q.s.bot.buyFromShop(re, n - q.cnt(id));
                }
            }
            await q.s.bot.closeShop();
            await q.waitTicks(1);
            if (label === 'store 1' && !first(ID.olive)) {
                await open(`${label} general`, 'razmire', 1);
                await chat([/open a store for me/i, /general store/i], () => !!q.st()?.shop?.isOpen, 40);
                await q.s.bot.buyFromShop(/olive oil/i, 1);
                await q.s.bot.closeShop();
                await q.waitTicks(1);
            }
        };

        // 1. Shelf -> Diary (KEEP serum_book!)
        if (!q.has(ID.serumBook)) {
            await q.step('shelf', () => q.opLoc(SHELF), () => q.has(ID.serumBook), 15, 4);
            await shut();
            await q.step('read', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(ID.serumBook)!, optionIndex: 1, reason: 'SDK' }), () => q.dialogOpen() || q.st()?.modalInterface > 0, 10, 3);
            await chat([], () => q.st()?.modalInterface > 0 && !q.dialogOpen(), 10);
            for (let i = 0; i < 12; i++) { await q.s.direct({ type: 'clickComponent', componentId: componentId('book:com_86'), reason: 'SDK' }); await q.waitTicks(1); }
            await q.s.sdk.sendCloseModal();
            await q.waitTicks(1);
        }

        if (!serum()) {
            // Grab 2x Tarromin deterministically from Herbi Flax's smashed table if missing
            if (q.cnt(ID.tarromin) < 2) {
                await q.step('search experiment table', () => q.opLoc(q.findLoc(l => l.id === 4064) ?? TABLE, 5), () => q.cnt(203) >= 2 || q.dialogOpen(), 15, 4);
                await shut();
                for (let k = 0; k < 4 && q.has(203); k++) {
                    const beforeT = q.cnt(ID.tarromin);
                    await q.step(`id tarromin ${k}`, () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(203)!, optionIndex: 1, reason: 'SDK' }), () => q.cnt(ID.tarromin) > beforeT, 6, 3);
                }
                if (q.has(1533)) await h.dropAllId(q, 1533);
            }

            // 2. Serum 207 (brew 2x -> 6 doses for Razmire/Ulsquire/Store 2)
            for (let b = 0; b < 2 && q.has(ID.tarromin) && q.has(ID.vialWater) && q.has(ID.ashes); b++) {
                const u0 = q.cnt(ID.tarrominUnf);
                await q.step(`unf ${b}`, () => q.useOnItem(ID.tarromin, ID.vialWater), () => q.cnt(ID.tarrominUnf) > u0, 8, 3);
                await shut();
                const s0 = q.cnt(3410);
                await q.step(`serum ${b}`, () => q.useOnItem(ID.ashes, ID.tarrominUnf), () => q.cnt(3410) > s0, 8, 3);
                await shut();
            }
        }

        // 3. Razmire -> 5 Shades
        if (h.questStateOf(q, 'Shades of Mortton') !== 'started' || q.cnt(ID.remains) === 0) {
            await open('razmire 1', 'razmire');
            await chat([/what are all these shadow/i, /yes, i'll dispatch/i], () => q.sawText(/that's what i wanted to hear/i) && !q.dialogOpen(), 80);
        }

        const shadeGuard = createOwnKillLootGuard();
        await fastKillAndLoot(q, {
            label: 'mortton loar shades s10',
            guard: shadeGuard,
            npcFilter: (n: any) => /^loar shad(ow|e)$/i.test(n.name) && (n.hp ?? 1) > 0,
            lootIds: [ID.remains],
            stackableIds: new Set(GLOBAL_IRONMAN_STACKABLE_LOOT),
            includeGlobalLoot: true,
            includeGlobalNonStackable: false,
            recenter: { x: 3488, z: 3285, radius: 14 },
            maxTicks: 900,
            done: () => q.cnt(ID.remains) >= 5,
        });
        if (q.cnt(ID.remains) < 5) await q.fail(`remains ${q.cnt(ID.remains)}`);

        await open('razmire 2', 'razmire');
        await chat([/building store/i], () => !!q.st()?.shop?.isOpen, 60);
        await buy('store 1');
        await open('ulsquire 1', 'ulsquire');
        await chat([], () => q.cnt(ID.remains) <= 2 && !q.dialogOpen(), 40);

        let told = false;
        for (let t = 0; t < 3 && !told; t++) {
            await shut();
            await open(`ulsquire 2.${t}`, 'ulsquire');
            told = await chat([], () => q.sawText(/how can you rebuild a totally destroyed temple/i) && !q.dialogOpen(), 60,
                () => q.sawText(/how can you rebuild a totally destroyed temple/i) ? /^ok thanks/i : /about that temple/i);
        }
        if (!told) await q.fail('ulsquire temple talk');

        const wallAt = (x: number, z: number) => q.findLoc((l: any) => l.x === x && l.z === z && wallLevel(l.id) >= 0);
        const levels = () => WALLS.map(([x, z]) => wallLevel(wallAt(x, z)?.id ?? -1));
        await q.walk('to temple', [{ x: 3506, z: 3313, tol: 1 }]);
        let trips = 1;
        const hasSet = () => q.has(ID.plank) && q.has(ID.brick) && q.cnt(ID.paste) >= 5;
        const allowed = () => q.msgCount(/allowed to light the holy fire/i) > 0;
        for (let i = 0; i < 400 && !(repairedP() >= 100 && allowed() && sanctityP() >= 40); i++) {
            await q.guard('temple');
            if (!hasSet() && resourcesP() < 1) {
                trips++;
                await buy(`store ${trips}`);
                await q.walk('to temple', [{ x: 3506, z: 3313, tol: 1 }]);
                continue;
            }
            const lv = levels();
            let k = -1;
            for (let j = 0; j < WALLS.length; j++) if (lv[j]! >= 0 && lv[j]! < 10 && (k < 0 || lv[j]! > lv[k]!)) k = j;
            if (k < 0) k = 0;
            const [wx, wz] = WALLS[k]!;
            const w = wallAt(wx, wz);
            if (!w) { await q.walk('to temple', [{ x: 3506, z: 3313, tol: 1 }]); continue; }
            const l0 = wallLevel(w.id);
            if (q.dialogOpen()) await shut();
            await q.opLoc(w, q.opIndex(w, /repair/i));
            await q.waitUntil(() => (l0 !== 10 && wallLevel(wallAt(wx, wz)?.id ?? -1) === 10) || q.dialogOpen() || (repairedP() >= 100 && allowed() && sanctityP() >= 40) || (!hasSet() && resourcesP() < 1), l0 === 10 ? 6 : 60);
        }
        if (repairedP() < 100 || !allowed()) await q.fail(`temple ${repairedP()}`);

        await shut();
        const altar = () => q.findLoc((l: any) => l.x === ALTAR.x && l.z === ALTAR.z && l.id >= 4090 && l.id <= 4092);
        await q.step('light altar', () => { const a = altar(); return a ? q.opLoc(a, q.opIndex(a, /light/i)) : q.waitTicks(1); }, () => altar()?.id === 4090, 20, 4);
        if (!first(ID.olive)) {
            await open('general store', 'razmire', visible('razmire') ? 3 : 1);
            if (!q.st()?.shop?.isOpen) await chat([/open a store for me/i, /general store/i], () => !!q.st()?.shop?.isOpen, 40);
            await q.s.bot.buyFromShop(/olive oil/i, 1);
            await q.s.bot.closeShop();
            await q.waitTicks(1);
            await q.walk('to temple', [{ x: 3506, z: 3313, tol: 1 }]);
        }
        await q.step('sacred oil', () => { const a = altar(); return a ? q.useOnLoc(first(ID.olive)!, a) : q.waitTicks(1); }, () => !!first(ID.sacred), 15, 4);
        await shut();
        await q.step('pyre logs', () => q.useOnItem(first(ID.sacred)!, ID.logs), () => q.has(ID.pyreLogs), 8, 3);

        await q.walk('to pyre', [{ x: PYRE.x + 1, z: PYRE.z + 1, tol: 1 }]);
        const pyreLoc = (ids: number[]) => q.findLoc((l: any) => ids.includes(l.id) && Math.abs(l.x - PYRE.x) <= 1 && Math.abs(l.z - PYRE.z) <= 1);
        await q.step('logs on pyre', () => q.useOnLoc(ID.pyreLogs, pyreLoc([4093]) ?? PYRE), () => !q.has(ID.pyreLogs), 12, 4);
        await q.step('remains on pyre', () => { const p = pyreLoc([4094]); return p ? q.useOnLoc(ID.remains, p) : q.waitTicks(1); }, () => !!pyreLoc([4100]), 12, 4);
        await q.step('light pyre', () => { const p = pyreLoc([4100]); return p ? q.opLoc(p, q.opIndex(p, /light/i)) : q.waitTicks(1); }, () => !pyreLoc([4100]), 20, 4);

        await open('ulsquire 3', 'ulsquire');
        await chat([], () => questDone, 40);
        await shut();

        // Buy 6x Plank (1 gp each) at Razmire's Builders' Store for In Search of the Myreque!
        await h.dropAllId(q, ID.brick);
        await h.dropAllId(q, ID.remains);
        if (q.cnt(ID.plank) < 6) {
            await open('razmire planks myreque', 'razmire', visible('razmire') ? 4 : 1);
            if (!q.st()?.shop?.isOpen) await chat([/open a store for me/i, /building store/i], () => !!q.st()?.shop?.isOpen, 40);
            const needP = 6 - q.cnt(ID.plank);
            if (needP > 0) await q.s.bot.buyFromShop(/^plank$/i, needP);
            await q.s.bot.closeShop();
            await q.waitTicks(1);
        }
    } finally {
        off();
    }
}

// =============================================================================
// 4. IN SEARCH OF THE MYREQUE
// =============================================================================
async function runInSearchOfTheMyreque(q: QuestCtx, h: RunnerContext['helpers']): Promise<void> {
    const VANSTROM = { x: 3503, z: 3477 };
    const BLOOM = { x: 3430, z: 3330 };
    const CYREG = { x: 3522, z: 3284 };
    const BOAT = { id: 5051, x: 3523, z: 3284 };
    const TREE_S = { id: 5005, x: 3502, z: 3426 };
    const TREE_N = { id: 5005, x: 3502, z: 3431 };
    const CURPILE = { x: 3508, z: 3440 };
    const DOOR = { id: 5060, x: 3510, z: 3447 };
    const STALAGMITE = { id: 5050, x: 3492, z: 9824 };
    const TUNNEL = { id: 5046, x: 3505, z: 9831 };
    const WALL = { id: 5052, x: 3480, z: 9837 };
    const LADDER = { id: 5054, x: 3477, z: 9846 };
    const ANSWERS: Array<[RegExp, RegExp]> = [
        [/youngest member/i, /^ivan strom$/i], [/only female member/i, /^sani piliu$/i], [/leader of the myreque/i, /^veliaf hurtz$/i],
        [/scholar/i, /^polmafi ferdygris$/i], [/boatman's name/i, /^cyreg paddlehorn$/i], [/rumoured to rule morytania/i, /^drakan$/i],
    ];

    let questDone = false;
    const done0 = q.msgCount(/completed|quest complete/i);
    const off = q.s.onTick(() => { if (q.msgCount(/completed|quest complete/i) > done0 || h.questStateOf(q, 'In Search of the Myreque') === 'complete') questDone = true; });
    try {
        const x = () => q.pos()?.worldX ?? 0;
        const z = () => q.pos()?.worldZ ?? 0;
        const chat = async (pats: RegExp[], ok: () => boolean, maxTicks: number, pick?: (opts: string[]) => number | undefined): Promise<boolean> => {
            for (let i = 0; i < maxTicks && !q.stats.died; i++) {
                if (ok()) return true;
                const d: any = q.s.sdk.getDialog();
                if (d?.isOpen && !d.isWaiting) {
                    const opts: any[] = d.options ?? [];
                    let idx: number | undefined;
                    if (pick) idx = pick(opts.map(o => o.text));
                    if (idx === undefined) for (const re of [...pats].reverse()) { const o = opts.find(o => re.test(o.text)); if (o) { idx = o.index; break; } }
                    await q.s.sdk.sendClickDialog(idx ?? 0);
                }
                await q.waitTicks(1);
            }
            return ok();
        };
        const talkChat = async (label: string, re: RegExp, pats: RegExp[], ok: () => boolean, home: { x: number; z: number }, maxTicks = 80, pick?: (o: string[]) => number | undefined): Promise<void> => {
            for (let i = 0; i < 3 && !ok(); i++) {
                await q.guard(label);
                if (!q.npc(re)) await q.walk(`${label} approach`, [{ x: home.x, z: home.z, tol: 3 }]);
                await q.step(`${label} talk`, () => { const n = q.npc(re); return n ? q.talkTo(n) : q.waitTicks(1); }, () => q.dialogOpen(), 20, 4);
                await chat(pats, () => ok() && !q.dialogOpen(), maxTicks, pick);
            }
            if (!ok()) await q.fail(`talk ${label}`);
        };
        const pouch = () => q.cnt(ID.pouch);

        await talkChat('vanstrom', /^vanstrom klause$/i, [/why do they need help/i, /perhaps i could help you out/i, /yes, i'll do it/i],
            () => q.sawText(/additional hero/i), VANSTROM, 120);
        await q.walk('to bloom myreque', [{ x: 3443, z: 3459, tol: 1 }]);
        await q.step('gate myreque', () => { const g = q.findLoc(l => (l.id === 3506 || l.id === 3507) && l.distance <= 4) ?? { id: 3506, x: 3444, z: 3458 }; return q.opLoc(g, q.opIndex(g, /^open$/i)); },
            () => z() <= 3457, 12, 5);
        await q.walk('to bloom spot myreque', [{ x: BLOOM.x, z: BLOOM.z, tol: 0 }]);
        const harvest = () => q.cnt(ID.mushroom) + q.cnt(ID.stem) + q.cnt(ID.pear);
        const grownNear = () => [3513, 3511, 3509].map(id => q.findLoc(l => l.id === id && Math.max(Math.abs(l.x - x()), Math.abs(l.z - z())) <= 1)).find(Boolean);
        for (let round = 0; round < 3 && pouch() < 12; round++) {
            for (let i = 0; i < 24 && harvest() < 3; i++) {
                await q.guard('harvest myreque');
                if (q.has(2959)) await h.dropAllId(q, 2959);
                if (!grownNear()) {
                    if (x() !== BLOOM.x || z() !== BLOOM.z) await q.walk('to bloom spot myreque center', [{ x: BLOOM.x, z: BLOOM.z, tol: 0 }]);
                    await q.s.direct({ type: 'useInventoryItem', slot: q.slot(ID.blessedSickle)!, optionIndex: 3, reason: 'SDK' });
                    await q.waitUntil(() => !!grownNear(), 4);
                }
                const g = grownNear();
                if (!g) continue;
                const h0 = harvest();
                await q.opLoc(g, q.opIndex(g, /pick|take/i));
                await q.waitUntil(() => harvest() > h0, 6);
            }
            if (harvest() < 3) await q.fail('harvest myreque');
            const p0 = pouch();
            await q.step('fill pouch myreque', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(q.has(ID.pouch) ? ID.pouch : ID.pouchEmpty)!, optionIndex: 1, reason: 'SDK' }), () => pouch() > p0, 6, 4);
        }

        await q.walk('to cyreg', [{ x: CYREG.x - 1, z: CYREG.z, tol: 2 }]);
        await talkChat('cyreg', /^cyreg paddlehorn$/i, [/they'll just die without weapons/i, /resourceful enough/i, /deaths are on your head/i, /what kind of a man are you/i, /give wooden planks/i],
            () => q.cnt(ID.plank) <= 3, CYREG, 160);
        await q.step('boat myreque', () => { const b = q.findLoc(l => l.id === BOAT.id && l.distance <= 8) ?? BOAT; return q.opLoc(b, q.opIndex(b, /board/i)); }, () => q.dialogOpen(), 15, 4);
        await chat([/yes, i'll pay ten gold/i], () => z() > 3370 && z() < 3400 && x() < 3510, 40);
        await chat([], () => !q.dialogOpen(), 10);

        await q.walk('to tree', [{ x: TREE_S.x, z: TREE_S.z - 1, tol: 1 }]);
        await q.climb('tree up', () => q.locAt(TREE_S.x, TREE_S.z) ?? TREE_S, /climb up/i, () => z() >= 3427, 4);
        for (let i = 0; i < 12 && z() < 3430; i++) {
            await q.guard('rungs');
            const z0 = z();
            const r = q.findLoc(l => l.x === 3502 && l.z === z0 + 1 && (l.id === 5002 || l.id === 5003));
            await q.opLoc(r ?? { id: 5002, x: 3502, z: z0 + 1 }, r ? q.opIndex(r, /repair/i) : (i % 2 === 0 ? 5 : 1));
            await q.waitUntil(() => z() > z0, 8);
            await chat([], () => !q.dialogOpen(), 4);
        }
        if (z() < 3430) await q.fail('rungs');
        await q.climb('tree down', () => q.locAt(TREE_N.x, TREE_N.z) ?? TREE_N, /climb down/i, () => z() >= 3432, 4);

        const answer = (opts: string[]): number | undefined => {
            const page = [q.s.sdk.getDialog()?.text ?? '', ...((q.s.sdk.getDialog() as any)?.allComponents ?? []).map((c: any) => c.text ?? '')].join(' ');
            for (const [qre, are] of ANSWERS) if (qre.test(page)) { const i = opts.findIndex(o => are.test(o.trim())); if (i >= 0) return (q.s.sdk.getDialog() as any).options[i].index; }
            return undefined;
        };
        await talkChat('curpile', /^curpile fyod$/i, [/i've come to help the myreque/i], () => q.sawText(/i'll unlock it for you/i), CURPILE, 120, answer);
        await q.walk('to door myreque', [{ x: 3509, z: 3446, tol: 1 }]);
        await q.climb('door myreque', () => q.findLoc(l => (l.id === 5060 || l.id === 5061) && l.distance <= 4) ?? DOOR, /open|enter/i, () => z() > 9000, 4);
        await q.walk('to stalagmite', [{ x: STALAGMITE.x - 1, z: STALAGMITE.z, tol: 1 }]);
        await q.climb('stalagmite', () => q.findLoc(l => l.id === STALAGMITE.id && l.distance <= 4) ?? STALAGMITE, /squeeze/i, () => q.lvl() === 3, 4);
        await chat([], () => !q.dialogOpen() && q.lvl() === 3, 10);

        const thanks = [/^ok,? thanks/i];
        await talkChat('veliaf 1', /^veliaf hurtz$/i, thanks, () => q.sawText(/introduce yourself to the others/i), { x: 3506, z: 9838 });
        const MEMBERS: Array<[string, RegExp, RegExp, { x: number; z: number }]> = [
            ['sani', /^sani piliu$/i, /my name is sani piliu/i, { x: 3508, z: 9837 }],
            ['harold', /^harold evans$/i, /my name's harold/i, { x: 3504, z: 9837 }],
            ['radigad', /^radigad ponfit$/i, /how can i be of service to you/i, { x: 3509, z: 9831 }],
            ['polmafi', /^polmafi ferdygris$/i, /observed proper protocol/i, { x: 3514, z: 9838 }],
            ['ivan', /^ivan strom$/i, /my name is ivan/i, { x: 3513, z: 9843 }],
        ];
        for (const [label, re, seen, home] of MEMBERS) await talkChat(label, re, thanks, () => q.sawText(seen), home);
        await talkChat('veliaf weapons', /^veliaf hurtz$/i, [], () => q.sawText(/these weapons look great/i), { x: 3506, z: 9838 }, 40);
        await chat([], () => q.lvl() === 0 && !!q.npc(/^skeleton hellhound$/i), 200);
        for (let i = 0; i < 8 && q.npc(/^skeleton hellhound$/i); i++) {
            await q.guard('hellhound');
            const hh = q.npc(/^skeleton hellhound$/i);
            await q.attack(hh);
            await q.waitUntil(() => !(q.st()?.nearbyNpcs ?? []).some((m: any) => m.index === hh.index), 60);
        }
        const exitPick = (opts: string[]): number | undefined => {
            const d: any = q.s.sdk.getDialog();
            const want = q.sawText(/search the wall/i) ? /^ok,? thanks/i : /how do i get out of here/i;
            const i = opts.findIndex(o => want.test(o));
            return i >= 0 ? d.options[i].index : undefined;
        };
        await talkChat('veliaf exit', /^veliaf hurtz$/i, [], () => q.sawText(/search the wall/i), { x: 3506, z: 9838 }, 80, exitPick);
        await q.climb('tunnel myreque', () => q.findLoc(l => l.id === TUNNEL.id && l.distance <= 10) ?? TUNNEL, /./, () => x() < 3495, 4);
        await q.walk('to wall myreque', [{ x: WALL.x, z: WALL.z - 1, tol: 0 }]);
        await q.climb('wall myreque', () => q.locAt(WALL.x, WALL.z) ?? WALL, /search/i, () => z() >= WALL.z, 4);
        await q.walk('to ladder myreque', [{ x: LADDER.x, z: LADDER.z - 1, tol: 1 }]);
        await q.climb('ladder myreque', () => q.findLoc(l => l.id === LADDER.id && l.distance <= 6) ?? LADDER, /climb/i, () => z() < 9000, 4);
        await talkChat('stranger', /^stranger$|^vanstrom klause$/i, [], () => questDone, VANSTROM, 60);
        await chat([], () => !q.dialogOpen(), 20);
    } finally {
        off();
    }
}

// =============================================================================
// 5. HAUNTED MINE (adapted from scripts/generated/quest-hauntedmine.ts)
// =============================================================================
async function runHauntedMine(q: QuestCtx, h: RunnerContext['helpers']): Promise<void> {
    type L = { id: number; x: number; z: number };
    const ZEALOT = { x: 3444, z: 3258 };
    const LOC: Record<string, L> = {
        cartJump: { id: 4918, x: 3445, z: 3236 },
        secondary: { id: 4913, x: 3440, z: 3232 },
        back1In: { id: 4921, x: 3404, z: 9631 },
        back2: { id: 4915, x: 3429, z: 3225 },
        back2In: { id: 4922, x: 3408, z: 9623 },
        back1: { id: 4914, x: 3430, z: 3233 },
        top1: { id: 4965, x: 3413, z: 9633 },
        top2: { id: 4965, x: 3422, z: 9625 },
        lad2: { id: 4966, x: 2782, z: 4569 },
        swN: { id: 4969, x: 2797, z: 4599 },
        swS: { id: 4969, x: 2798, z: 4567 },
        neS: { id: 4970, x: 2734, z: 4503 },
        eA: { id: 4967, x: 2725, z: 4486 },
        wA: { id: 4968, x: 2789, z: 4486 },
        eC: { id: 4967, x: 2710, z: 4540 },
        wC: { id: 4968, x: 2774, z: 4540 },
        eB: { id: 4967, x: 2732, z: 4529 },
        cartStart: { id: 4974, x: 2778, z: 4506 },
        cartEnd: { id: 4974, x: 2774, z: 4537 },
        info: { id: 4949, x: 2769, z: 4522 },
        valve: { id: 4924, x: 2808, z: 4496 },
        lift: { id: 4937, x: 2807, z: 4494 },
        darkE: { id: 4971, x: 2746, z: 4436 },
        darkW: { id: 4971, x: 2692, z: 4436 },
        bossDoor: { id: 4962, x: 2799, z: 4453 },
        lightE: { id: 4973, x: 2812, z: 4452 },
        rewardR: { id: 4964, x: 2772, z: 4450 },
    };
    const LEVER: Record<number, { x: number; z: number }> = {
        1: { x: 2785, z: 4517 }, 2: { x: 2784, z: 4517 }, 3: { x: 2786, z: 4517 }, 4: { x: 2786, z: 4515 },
        5: { x: 2785, z: 4515 }, 6: { x: 2768, z: 4533 }, 7: { x: 2769, z: 4533 }, 8: { x: 2770, z: 4533 },
    };
    const WANT: Record<number, number> = { 1: 1, 2: 1, 3: 0, 4: 0, 7: 0 };
    const COM: Record<number, [string, boolean]> = {
        1: ['com_209', false], 2: ['com_210', false], 3: ['com_211', true], 4: ['com_212', false],
        5: ['com_213', false], 6: ['com_214', true], 7: ['com_215', true], 8: ['com_216', false],
    };

    let questDone = false;
    const done0 = q.msgCount(/completed a quest|quest complete/i);
    const off = q.s.onTick(() => { if (q.msgCount(/completed a quest|quest complete/i) > done0 || h.questStateOf(q, 'Haunted Mine') === 'complete') questDone = true; });
    const carts: Record<string, { z: number; dir: number; seen: number; moved: number }> = { c1: { z: 0, dir: 0, seen: -1, moved: -1 }, c4: { z: 0, dir: 0, seen: -1, moved: -1 } };
    const offCart = q.s.onTick(() => {
        for (const n of (q.st()?.nearbyNpcs ?? []) as any[]) {
            if (!/^mine cart$/i.test(n.name)) continue;
            const nx = n.tileX ?? n.x, nz = n.tileZ ?? n.z;
            const k = nx === 2727 && nz >= 4489 && nz <= 4511 ? 'c1' : nx === 2739 && nz >= 4526 && nz <= 4533 ? 'c4' : '';
            if (!k) continue;
            const c = carts[k]!;
            if (c.seen >= 0 && nz !== c.z) { c.dir = Math.sign(nz - c.z); c.moved = q.T(); }
            c.z = nz; c.seen = q.T();
        }
    });
    const PFMISS = 13;
    const PFM = 14;
    const flickPfm = createPrayerFlicker(PFM);
    const flickMiss = createPrayerFlicker(PFMISS);
    const offPray = q.s.onTick(() => {
        const px = q.pos()?.worldX ?? 0, pz = q.pos()?.worldZ ?? 0;
        const sqNow = `${px >> 6}_${pz >> 6}`;
        const pts = q.st()?.prayers?.prayerPoints ?? 0;
        const bossKilled = q.sawText(/killing strike/i);
        const wantMelee = pts > 0 && sqNow === '42_69';
        const wantMiss = pts > 0 && sqNow === '43_69' && px < 2799 && !bossKilled && !q.has(ID.rewardKey);
        void flickPfm.tick(q, wantMelee);
        void flickMiss.tick(q, wantMiss);
    });

    try {
        const x = () => q.pos()?.worldX ?? 0;
        const z = () => q.pos()?.worldZ ?? 0;
        const sq = () => `${x() >> 6}_${z() >> 6}`;
        const client: any = (q.s as any).client;
        const shut = () => q.converse([], () => !q.dialogOpen(), 12);
        const at = (l: L) => q.findLoc(k => k.id === l.id && k.x === l.x && k.z === l.z) ?? l;
        const go = async (label: string, l: L, arrived: () => boolean, stand?: { x: number; z: number }) => {
            if (stand) await q.walk(`to ${label}`, [{ x: stand.x, z: stand.z, tol: 1 }]);
            await q.climb(label, () => at(l), /./, arrived, 5);
            await shut();
        };
        const drinkPpotIfLow = async () => {
            const pts = q.st()?.prayers?.prayerPoints ?? 0;
            if (pts > 25) return;
            const potId = [2434, 139, 141, 143].find(id => q.has(id));
            if (!potId) return;
            await q.step('drink hm ppot', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(potId)!, optionIndex: 1, reason: 'SDK' }), () => (q.st()?.prayers?.prayerPoints ?? 0) > pts, 4, 3);
        };
        const fresh = (k: string) => carts[k]!.seen === q.T();
        const waitCart = async (label: string, ok: () => boolean, ticks = 80) => {
            for (let i = 0; i < ticks; i++) { await q.guard(label); await drinkPpotIfLow(); if (ok()) return; await q.waitTicks(1); }
            await q.fail(`cart wait ${label}`);
        };
        const runTo = async (label: string, x0: number, z0: number, ticks: number) => {
            await q.s.direct({ type: 'walkTo', x: x0, z: z0, running: true, reason: 'SDK' });
            for (let i = 0; i < ticks && !q.near(x0, z0, 0); i++) {
                await q.waitTicks(1);
                if (i % 4 === 3 && !q.near(x0, z0, 0)) await q.s.direct({ type: 'walkTo', x: x0, z: z0, running: true, reason: 'SDK' });
            }
            return q.near(x0, z0, 0);
        };
        const lane1 = async (south: boolean) => {
            for (let a = 0; a < 5; a++) {
                await q.guard('lane 1');
                if (south) {
                    await q.walk('lane 1 north end', [{ x: 2728, z: 4510, tol: 0 }]);
                    await waitCart('lane 1 south a', () => fresh('c1') && carts.c1!.dir === -1 && carts.c1!.z <= 4500);
                    if (!await runTo('lane 1 niche', 2726, 4496, 12)) continue;
                    await waitCart('lane 1 south b', () => fresh('c1') && carts.c1!.dir === 1 && carts.c1!.z >= 4497);
                    if (await runTo('lane 1 out', 2725, 4487, 10)) return;
                } else {
                    await q.walk('lane 1 south end', [{ x: 2726, z: 4488, tol: 0 }]);
                    await waitCart('lane 1 north a', () => fresh('c1') && carts.c1!.dir === 1 && carts.c1!.z >= 4497);
                    if (!await runTo('lane 1 niche', 2728, 4503, 12)) continue;
                    await waitCart('lane 1 north b', () => fresh('c1') && carts.c1!.dir === -1 && carts.c1!.z <= 4501);
                    if (await runTo('lane 1 out', 2729, 4510, 10)) return;
                }
            }
            await q.fail('lane 1');
        };
        const lane4 = async () => {
            for (let a = 0; a < 5; a++) {
                await q.guard('lane 4');
                await q.walk('lane 4 north', [{ x: 2740, z: 4532, tol: 0 }]);
                await runTo('lane 4 side', 2740, 4531, 6);
                await waitCart('lane 4', () => fresh('c4') && carts.c4!.dir === -1 && (carts.c4!.z === 4529 || (carts.c4!.z === 4528 && q.T() - carts.c4!.moved <= 1)));
                await runTo('lane 4 step', 2738, 4529, 5);
                if (await runTo('lane 4 out', 2737, 4526, 8)) return;
            }
            await q.fail('lane 4');
        };

        if (!q.has(ID.liftKey)) {
            await q.talk('zealot', /^zealot$/i, [/path of saradomin/i, /challenges and quests/i, /what quest is that/i, /any other way into the mines/i,
                /where is the second entrance/i, /i must be going now/i], () => q.sawText(/believe not in luck/i), ZEALOT, 160);
            await q.step('pickpocket', () => { const n = q.npc(/^zealot$/i); return n ? q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex?.find((o: any) => /pickpocket/i.test(o.text))?.opIndex ?? 3, reason: 'SDK' }) : q.waitTicks(1); },
                () => q.has(ID.liftKey), 15, 4);
        }

        await go('cart jump', LOC.cartJump!, () => x() <= 3444 && z() < 3240, { x: 3446, z: 3236 });
        await go('secondary entrance', LOC.secondary!, () => z() > 9000, { x: 3441, z: 3232 });
        await go('back 1 out', LOC.back1In!, () => z() < 4000, { x: 3405, z: 9631 });
        await go('back 2 in', LOC.back2!, () => z() > 9000, { x: 3428, z: 3225 });
        await go('ladder area 2', LOC.top2!, () => sq() === '43_71', { x: 3421, z: 9625 });
        await go('ladder 43_71 south', LOC.swS!, () => sq() === '42_70', { x: 2798, z: 4568 });
        await lane1(true);
        await go('ladder fungus area', LOC.eA!, () => sq() === '43_70');

        const mush = () => q.findLoc(l => (l.id === 4932 || l.id === 4933));
        await q.step('fungus', () => { const m = mush(); return m ? q.opLoc(m, q.opIndex(m, /pick/i)) : q.waitTicks(1); }, () => q.has(ID.fungus), 25, 5);
        await q.walk('to cart start', [{ x: 2779, z: 4505, tol: 1 }]);
        await q.step('fungus in cart', () => q.useOnLoc(ID.fungus, at(LOC.cartStart!)), () => !q.has(ID.fungus), 15, 4);

        const IFACE = componentId('hauntedmine_controls');
        const readBits = (): Record<number, number> => {
            const b: Record<number, number> = {};
            for (const [n, [com, mirrored]] of Object.entries(COM)) {
                const m = client.ifMutable(componentId(`hauntedmine_controls:${com}`))?.model1Id;
                b[Number(n)] = ((mirrored ? 4915 : 4914) - m) / 2;
            }
            return b;
        };
        const openControls = async () => {
            await q.walk('to controls', [{ x: LOC.info!.x, z: LOC.info!.z - 1, tol: 1 }]);
            await q.step('controls', () => q.opLoc(at(LOC.info!)), () => q.st()?.modalInterface === IFACE, 15, 4);
            await q.waitTicks(1);
        };
        await openControls();
        const bits = readBits();
        const pulls = Object.keys(WANT).map(Number).filter(n => bits[n] !== WANT[n]);
        pulls.sort((a, b) => (a === 7 ? -1 : 0) - (b === 7 ? -1 : 0));
        if (pulls.length) { await q.s.sdk.sendCloseModal(); await q.waitTicks(2); }
        for (const n of pulls) {
            const p = LEVER[n]!;
            const k0 = q.msgCount(/you pull the lever/i);
            await q.step(`lever ${n}`, () => q.opLoc({ id: 4949 + n, x: p.x, z: p.z }), () => q.msgCount(/you pull the lever/i) > k0, 30, 4);
        }
        if (pulls.length) await openControls();
        await q.step('send cart', () => q.s.direct({ type: 'clickComponent', componentId: componentId('hauntedmine_controls:com_222'), reason: 'SDK' }),
            () => q.sawText(/anywhere useful now/i) || q.msgCount(/sunk|right back to where/i) > 0, 25, 2);
        await shut();
        await q.s.sdk.sendCloseModal();

        await go('ladder out of fungus area', LOC.wA!, () => sq() === '42_70', { x: 2789, z: 4487 });
        await lane1(false);
        await go('ladder 42_70 south', LOC.neS!, () => sq() === '43_71', { x: 2734, z: 4504 });
        await go('ladder to area 2', LOC.lad2!, () => z() > 9000, { x: 2782, z: 4570 });
        await go('back 2 out', LOC.back2In!, () => z() < 4000, { x: 3409, z: 9623 });
        await go('back 1 in', LOC.back1!, () => z() > 9000, { x: 3430, z: 3232 });
        await go('ladder area 1', LOC.top1!, () => sq() === '43_71', { x: 3414, z: 9633 });
        await go('ladder 43_71 north', LOC.swN!, () => sq() === '42_70', { x: 2797, z: 4598 });
        await go('ladder cart end', LOC.eC!, () => sq() === '43_70', { x: 2710, z: 4539 });
        await q.step('cart end', () => q.opLoc(at(LOC.cartEnd!)), () => q.dialogOpen() || q.has(ID.fungus), 20, 4);
        await q.converse([/^take it/i], () => q.has(ID.fungus) && !q.dialogOpen(), 15);
        await go('ladder from cart end', LOC.wC!, () => sq() === '42_70', { x: 2774, z: 4539 });

        await lane4();
        await go('ladder lift area', LOC.eB!, () => sq() === '43_70', { x: 2732, z: 4530 });
        await q.walk('to valve', [{ x: 2807, z: 4496, tol: 1 }]);
        await q.step('valve', () => q.useOnLoc(ID.liftKey, at(LOC.valve!)), () => q.msgCount(/you open the valve|already open/i) > 0, 20, 4);
        await q.step('lift', () => q.opLoc(at(LOC.lift!)), () => sq() === '42_69', 15, 4);
        await q.waitUntil(() => z() <= 4452, 6);

        await go('dark stairs east', LOC.darkE!, () => sq() === '43_69' || sq() === '42_71', { x: 2745, z: 4437 });
        if (sq() !== '43_69') await q.fail('dark stairs went to dark level');
        await go('boss door in', LOC.bossDoor!, () => x() < 2799, { x: 2800, z: 4453 });

        const NEGATIVE_MAGIC_ARMOR = /(?:helm|chainbody|platebody|platelegs|plateskirt|kiteshield|sq shield|vamb|d'hide|coif)/i;
        const removedArmor: number[] = [];
        const stripMagicPenaltyArmor = async () => {
            const order = [4, 7, 5, 0, 9, 10];
            const worn = (q.st()?.equipment ?? []).filter((e: any) => e?.id > 0 && NEGATIVE_MAGIC_ARMOR.test(e.name ?? ''));
            worn.sort((a: any, b: any) => (order.indexOf(a.slot) >>> 0) - (order.indexOf(b.slot) >>> 0));
            for (const w of worn) {
                if ((q.st()?.inventory?.length ?? 28) >= 28) break;
                if ((await q.s.bot.unequipItem(w)).success) {
                    removedArmor.push(w.id);
                    await q.waitUntil(() => !(q.st()?.equipment ?? []).some((e: any) => e.slot === w.slot && e.id === w.id), 4);
                }
            }
        };
        await stripMagicPenaltyArmor();

        const keyNpc = () => q.npc(/^innocent looking key$/i);
        const boss = () => q.npc(/^treus dayth$/i);
        const killed = () => q.sawText(/killing strike/i);
        await q.step('boss key', () => { const k = keyNpc(); return k ? q.s.direct({ type: 'interactNpc', npcIndex: k.index, optionIndex: q.opIndex(k, /take/i), reason: 'SDK' }) : q.waitTicks(1); },
            () => q.dialogOpen() || !!boss(), 20, 4);
        await q.converse([], () => !!boss() && !q.dialogOpen(), 40);

        const WAVE = componentId('magic:fire_wave');
        const BLAST = componentId('magic:fire_blast');
        const inz = (x0: number, z0: number, x1: number, z1: number, px: number, pz: number) => px >= x0 && px <= x1 && pz >= z0 && pz <= z1;
        const TRACKS: Array<[number, number, number, number]> = [
            [2782, 4456, 2784, 4456], [2783, 4446, 2783, 4453], [2785, 4447, 2785, 4452],
            [2791, 4447, 2791, 4452], [2793, 4446, 2793, 4453], [2791, 4456, 2794, 4456], [2781, 4462, 2795, 4462],
        ];
        const onTrack = (px: number, pz: number) => TRACKS.some(([x0, z0, x1, z1]) => inz(x0, z0, x1, z1, px, pz));
        const HOME = { x: 2785, z: 4453 };
        const ne = (px: number, pz: number) => px >= 2790 && pz >= 4458 && pz <= 4463;
        const via = async (pts: Array<[number, number]>) => {
            for (const [wx, wz] of pts) {
                await q.s.direct({ type: 'walkTo', x: wx, z: wz, running: true, reason: 'SDK' });
                await q.waitUntil(() => q.near(wx, wz, 0), 7);
            }
        };
        const NORTH = { x: 2787, z: 4461 };
        type Spot = { name: string; x: number; z: number; cast: Array<[number, number]>; route: (mx: number, mz: number) => Array<[number, number]> | undefined };
        const exitNe = (mx: number, mz: number): Array<[number, number]> => (mx >= 2790 && mz >= 4455 ? [[2794, 4457], [2794, 4455], [2791, 4455], [HOME.x, HOME.z]] : []);
        const exitNorthWest = (mx: number, mz: number): Array<[number, number]> => (mz >= 4462 && mx < 2790 ? [[2780, 4461], [2781, 4461], [2781, 4457]] : exitNe(mx, mz));
        const SPOTS: Spot[] = [
            { name: 'E', x: 2794, z: 4452, cast: [[2794, 4454], [2794, 4453]], route: (mx, mz) => [...exitNorthWest(mx, mz), [2790, 4454], [2791, 4455], [2793, 4455]] },
            { name: 'NE', x: 2796, z: 4460, cast: [[2796, 4457], [2794, 4457], [2794, 4455]], route: (mx, mz) => [...exitNorthWest(mx, mz), [2790, 4454], [2791, 4455], [2794, 4455], [2794, 4457]] },
            { name: 'N', x: 2788, z: 4463, cast: [[NORTH.x, NORTH.z]], route: (mx, mz) => [...exitNe(mx, mz), ...(mz >= 4459 && mz <= 4461 && mx < 2790 ? [] : mz >= 4462 && mx < 2790 ? [[2780, 4461] as [number, number], [2783, 4461] as [number, number]] : [[2781, 4457] as [number, number], [2781, 4461] as [number, number]])] },
            { name: 'NW', x: 2780, z: 4460, cast: [[2780, 4459], [2779, 4458], [2780, 4460]], route: (mx, mz) => (mz >= 4462 && mx < 2790 ? [[2780, 4461]] : exitNe(mx, mz)) },
            { name: 'W', x: 2780, z: 4454, cast: [[2782, 4454], [2786, 4454]], route: exitNorthWest },
            { name: 'S', x: 2787, z: 4444, cast: [[2786, 4446], [2786, 4448]], route: (mx, mz) => [...exitNorthWest(mx, mz), ...(mx === 2786 && mz < 4455 ? [] : [[2786, 4454] as [number, number], [2786, 4450] as [number, number]])] },
        ];
        const hitFrom = new Set<string>();
        const bad = new Set<string>();
        let spotNow = '', castSpot = '', lastCast = -99, mxp = 0, casts = 0, castAt = '', seenT = q.T();
        await q.s.direct({ type: 'walkTo', x: HOME.x, z: HOME.z, running: true, reason: 'SDK' });
        let zeroT = -1;
        const exitToCenter = async () => {
            for (let k = 0; k < 8 && x() >= 2790 && z() >= 4457; k++) { await via([[2794, 4457], [2794, 4455], [2791, 4455]]); if (z() >= 4457) await q.waitTicks(3); }
            if (x() < 2790 && z() >= 4462) await via([[2780, 4461], [2781, 4461], [2781, 4457]]);
            else if (x() < 2790 && z() >= 4459) await via([[2781, 4461], [2781, 4457]]);
        };
        for (let round = 0; round < 6 && !q.has(ID.rewardKey); round++) {
            seenT = q.T(); zeroT = -1;
            let stuckGhost = false;
            for (let i = 0; i < 900 && !killed(); i++) {
                await q.guard('boss');
                await drinkPpotIfLow();
                const me = q.pos()!;
                const mx = me.worldX, mz = me.worldZ;
                const gh: any = (q.st()?.nearbyNpcs ?? []).find((n: any) => /treus dayth|^ghost$/i.test(n.name));
                if (gh?.hp === 0) { if (zeroT < 0) zeroT = q.T(); else if (q.T() - zeroT >= 8) { stuckGhost = true; break; } } else if (gh?.hp > 0) zeroT = -1;
                if (gh) seenT = q.T();
                else if (q.T() - seenT >= 20 && casts > 0 && q.near(HOME.x, HOME.z, 0)) break;
                else if (q.T() - seenT >= 6 && !q.near(HOME.x, HOME.z, 0) && !onTrack(mx, mz) && !ne(mx, mz)) {
                    await via(mx >= 2790 && mz >= 4455 ? exitNe(mx, mz) : mz >= 4462 && mx < 2790 ? [[2780, 4461], [2781, 4461], [2781, 4457], [HOME.x, HOME.z]] : mz >= 4459 ? [[2781, 4461], [2781, 4457], [HOME.x, HOME.z]] : [[HOME.x, HOME.z]]);
                    continue;
                }
                const castSpellFlags = () => {
                    const eq = q.st()?.equipment ?? [];
                    const wornAirStaff = eq.some((e: any) => e.id === ID.staffAir);
                    const wornFireStaff = eq.some((e: any) => e.id === ID.staffFire);
                    const useWave = q.cnt(565) >= 1 && (wornAirStaff || q.cnt(556) >= 5) && (wornFireStaff || q.cnt(554) >= 7);
                    const useBlast = !useWave && q.cnt(560) >= 1 && (wornAirStaff || q.cnt(556) >= 4) && (wornFireStaff || q.cnt(554) >= 5);
                    return { useWave, useBlast, hasWaveRunes: useWave || useBlast };
                };
                const bCur = boss();
                const hasWavePre = castSpellFlags().hasWaveRunes;
                const bgx = bCur ? (bCur.tileX ?? bCur.x) : 0, bgz = bCur ? (bCur.tileZ ?? bCur.z) : 0;
                const meleeDist = bCur ? Math.max(Math.abs(mx - bgx), Math.abs(mz - bgz)) : 99;
                const meleeInNe = !hasWavePre && !!bCur && ne(bgx, bgz) && ne(mx, mz);
                const meleeAdjacent = !hasWavePre && !!bCur && meleeDist <= 1;
                if ((onTrack(mx, mz) && !meleeAdjacent) || (ne(mx, mz) && !meleeInNe) || (mz >= 4462 && mx < 2790 && !meleeAdjacent)) {
                    if (ne(mx, mz) || (mz === 4462 && mx >= 2790)) await via([[2796, 4457], [2794, 4457], [2794, 4455], [2791, 4455], [HOME.x, HOME.z]]);
                    else if (mz >= 4462 && mx <= 2781) await via([[2780, 4461], [2783, 4461]]);
                    else if (mz >= 4461) await via([[Math.min(mx, 2786), 4461]]);
                    else await via([[HOME.x, HOME.z]]);
                    continue;
                }
                if (castAt && q.T() - lastCast >= 4) {
                    if (q.xp('Magic') === mxp && boss()) { hitFrom.delete(`${castAt.split('>')[0]}>${castSpot}`); hitFrom.delete(`${mx},${mz}>${castSpot}`); bad.add(`${castAt.split('>')[0]}>${castSpot}`); }
                    else if (q.xp('Magic') > mxp) { hitFrom.add(`${castAt.split('>')[0]}>${castSpot}`); hitFrom.add(`${mx},${mz}>${castSpot}`); }
                    castAt = '';
                }
                const b = boss();
                const { useWave, hasWaveRunes } = castSpellFlags();
                if (hasWaveRunes && (q.st()?.inventory?.length ?? 28) < 28 && (q.st()?.equipment ?? []).some((e: any) => e?.id > 0 && NEGATIVE_MAGIC_ARMOR.test(e.name ?? ''))) {
                    await stripMagicPenaltyArmor();
                }
                const castCooldown = 5;
                if (b && !q.dialogOpen() && !hasWaveRunes) {
                    const gx = b.tileX ?? b.x, gz = b.tileZ ?? b.z;
                    const sp = SPOTS.reduce((m, o) => Math.max(Math.abs(o.x - gx), Math.abs(o.z - gz)) < Math.max(Math.abs(m.x - gx), Math.abs(m.z - gz)) ? o : m);
                    const dist = Math.max(Math.abs(mx - gx), Math.abs(mz - gz));
                    if (!sp.cast.some(([cx, cz]) => cx === mx && cz === mz) && dist > 2) {
                        const [cx, cz] = sp.cast[0]!;
                        await via([...(sp.route(mx, mz) ?? []), [cx, cz]]);
                    } else if (q.T() - lastCast >= 4 && (!isPlayerTargetingNpc(q.st(), b.index) || dist > 1)) {
                        const act = await combatCastOrMelee(q, b, {
                            hasRunes: () => false,
                            meleeWeapons: [ID.dragonLong, ID.excalibur, 1391, ID.staffFire, ID.staffAir, ID.zamorakStaff],
                            lastCastAt: lastCast,
                            nowTick: q.T(),
                        });
                        if (act === 'melee') lastCast = q.T();
                    }
                } else if (b && !q.dialogOpen() && q.T() - lastCast >= castCooldown) {
                    const gx = b.tileX ?? b.x, gz = b.tileZ ?? b.z;
                    const sp = SPOTS.reduce((m, o) => Math.max(Math.abs(o.x - gx), Math.abs(o.z - gz)) < Math.max(Math.abs(m.x - gx), Math.abs(m.z - gz)) ? o : m);
                    const here = `${mx},${mz}`;
                    if (!sp.cast.some(([cx, cz]) => cx === mx && cz === mz) && !hitFrom.has(`${here}>${sp.name}`)) {
                        const [cx, cz] = sp.cast.find(([cx, cz]) => !bad.has(`${cx},${cz}>${sp.name}`)) ?? sp.cast[0]!;
                        await via([...(sp.route(mx, mz) ?? []), [cx, cz]]);
                        if (!q.near(cx, cz, 0) && boss()) {
                            bad.add(`${cx},${cz}>${sp.name}`);
                            if (sp.cast.every(([x0, z0]) => bad.has(`${x0},${z0}>${sp.name}`))) for (const [x0, z0] of sp.cast) bad.delete(`${x0},${z0}>${sp.name}`);
                        }
                        await q.waitTicks(1);
                        continue;
                    }
                    spotNow = sp.name;
                    casts++; lastCast = q.T(); mxp = q.xp('Magic');
                    castAt = `${q.pos()!.worldX},${q.pos()!.worldZ}>${gx},${gz}`; castSpot = spotNow;
                    await q.s.direct({ type: 'spellOnNpc', npcIndex: b.index, spellComponent: useWave ? WAVE : BLAST, reason: 'SDK' });
                }
                if (i % 25 === 0) {
                    const g: any = (q.st()?.nearbyNpcs ?? []).find((n: any) => /treus dayth|^ghost$/i.test(n.name));
                    console.log(`HM_BOSS t=${q.T()} me=${mx},${mz} npc=${g?.name}@${g?.tileX ?? g?.x},${g?.tileZ ?? g?.z} hp=${g?.hp}/${g?.maxHp} casts=${casts} blood=${q.cnt(565)} myhp=${q.hp()} pray=${q.st()?.prayers?.prayerPoints}`);
                }
                await q.waitTicks(1);
            }
            if (stuckGhost && !killed()) {
                await exitToCenter();
                await go('boss door out', LOC.bossDoor!, () => x() >= 2799, { x: 2798, z: 4453 });
                await q.walk('past the door zone', [{ x: 2809, z: 4453, tol: 1 }]);
                await q.waitTicks(3);
                await go('boss door in', LOC.bossDoor!, () => x() < 2799, { x: 2800, z: 4453 });
            }
            await q.waitUntil(() => killed(), stuckGhost ? 1 : 40);
            await shut();
            await exitToCenter();
            await q.walk('to key', [{ x: 2788, z: 4454, tol: 0 }]);
            const k = keyNpc();
            if (k) await q.s.direct({ type: 'interactNpc', npcIndex: k.index, optionIndex: q.opIndex(k, /take/i), reason: 'SDK' });
            await q.waitUntil(() => q.has(ID.rewardKey) || !!boss(), 15);
            await shut();
            await q.waitUntil(() => q.has(ID.rewardKey) || !!boss(), 10);
        }
        if (!q.has(ID.rewardKey)) await q.fail('reward key');
        for (const id of removedArmor) {
            const item = q.inv().find((i: any) => i.id === id);
            if (item) await q.s.bot.equipItem(item);
        }

        await go('boss door out', LOC.bossDoor!, () => x() >= 2799, { x: 2798, z: 4453 });
        await go('light stairs', LOC.lightE!, () => sq() === '42_69', { x: 2811, z: 4453 });
        await go('dark stairs west', LOC.darkW!, () => sq() === '43_69', { x: 2693, z: 4438 });
        await q.walk('to reward door', [{ x: 2772, z: 4451, tol: 0 }]);
        await q.climb('reward door', () => at(LOC.rewardR!), /open/i, () => z() < 4450, 5);
        const crystal = () => q.findLoc(l => l.id === 4928);
        await q.step('crystal', () => { const c = crystal(); return c ? q.opLoc(c, q.opIndex(c, /cut|chip|mine/i)) : q.walk('to crystals', [{ x: 2789, z: 4430, tol: 2 }]); },
            () => questDone || q.has(ID.salveShard), 40, 4);
        await q.waitUntil(() => questDone, 5);
        await shut();
    } finally {
        off(); offCart(); offPray();
        for (const pIdx of [PFM, PFMISS]) {
            if (q.st()?.prayers?.activePrayers?.[pIdx]) {
                await q.s.direct({ type: 'togglePrayer', prayerIndex: pIdx, reason: 'SDK' }).catch(() => {});
            }
        }
    }
}

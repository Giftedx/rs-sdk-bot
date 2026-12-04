// Strict Ironman live run, quest sweep 9 (stage module for run-module.ts): its receipt passes at 114 quest points or
// more (stage-receipt.ts).

import type { RunnerContext, QuestCtx } from '../ironman-live-test/runner';
import {
    DUELING_IDS,
    batchProcess5PerTick,
    bestOwnedPickaxeId,
    buyShopResilient,
    checkAndCurePoison,
    createOwnKillLootGuard,
    createPrayerFlicker,
    equipBestOwned,
    fastKillAndLoot,
    fastMineRock,
    hasAnyOwnedPickaxe,
    isNpcTargetingMe,
    pickupSafeGroundItem,
    rechargePrayerOptimal,
    rubTeleportJewellery,
    safeEscapeCombat,
    safeTeleWithStaff,
    type FixedGroundSpawn,
} from './live-safety';
import { componentId } from '../../packages/core/src/logout';
import { waitTicks } from '../../packages/core/src/ticks';
import type { Loc } from '../../scripts/generated/quest-lib';

const SWEEP = 9;

const ID = {
    coins: 995,
    // Food
    shark: 385,
    lobster: 379,
    chocSlice: 1901,
    trout: 333,
    cake: 1891,
    cake23: 1893,
    cakeSlice: 1895,
    // Family Crest fish (reserved)
    shrimp: 315,
    salmon: 329,
    tuna: 361,
    bass: 365,
    swordfish: 373,
    // Runes & Staves
    air: 556,
    water: 555,
    earth: 557,
    fire: 554,
    death: 560,
    law: 563,
    staffAir: 1381,
    staffFire: 1387,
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
    // Tools
    pickaxe: 1265,
    rope: 954,
    vial: 229,
    pestle: 233,
    tinderbox: 590,
    chisel: 1755,
    spade: 952,
    bucket: 1925,
    shortbow: 841,
    bronzeArrow: 882,
    ironArrow: 884,
    // Digsite
    tea: 1978,
    uncutOpal: 1625,
    opal: 1609,
    uncutRuby: 1619,
    crushedGem: 1633,
    charcoal: 973,
    jar: 669,
    brush: 670,
    s1: 671,
    s2: 672,
    s3: 673,
    trowel: 676,
    tray: 677,
    trayMud: 679,
    talisman: 681,
    letter: 682,
    stamped: 683,
    cert1: 691,
    cert2: 692,
    cert3: 693,
    invite: 696,
    tablet: 699,
    powder: 700,
    nitrate: 701,
    liquid: 702,
    nitro: 703,
    ground: 704,
    mix1: 705,
    mix2: 706,
    compound: 707,
    root: 708,
    key: 709,
    goldBar: 2357,
    // Family Crest
    ruby: 1603,
    ringMould: 1592,
    neckMould: 1597,
    anti4: 2446,
    anti3: 175,
    anti2: 177,
    anti1: 179,
    perfectOre: 446,
    perfectBar: 2365,
    perfectRing: 773,
    perfectNeck: 774,
    avanPiece: 779,
    calebPiece: 780,
    johnPiece: 781,
    crest: 782,
    steelGauntlets: 778,
    goldGauntlets: 776,
    // Underground Pass
    unlitArrow: 2532,
    litArrow: 2533,
    cloth: 1485,
    orb1: 1481,
    orb2: 1482,
    orb3: 1483,
    orb4: 1484,
    railing: 1486,
    horn: 1487,
    badge1: 1488,
    badge2: 1489,
    badge3: 1490,
    cat: 1491,
    doll: 1492,
    klankGauntlets: 1495,
    dove: 1496,
    amuletO: 1497,
    amuletD: 1498,
    amuletH: 1499,
    shadow: 1500,
    brew: 1501,
    ashes: 1502,
    robeBottom: 1033,
    robeOfZamorak: 1035,
    ibanStaff: 1409,
    // Fishing tools
    smallNet: 303,
    flyRod: 309,
    feather: 314,
    bigNet: 305,
    harpoon: 311,
};

const ALL_COMPLETED_BEFORE_S9 = [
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
];

function bankCount(q: QuestCtx, id: number): number {
    const b = (q.st()?.bank?.items ?? []).find((x: any) => x.id === id);
    return b?.count ?? 0;
}

const ALL_FOOD_IDS = [
    ID.shark,
    ID.swordfish,
    ID.lobster,
    ID.cake,
    ID.tuna,
    ID.salmon,
    ID.trout,
    ID.chocSlice,
    ID.cake23,
    ID.cakeSlice,
];

function pickBankFood(q: QuestCtx, wantCount: number, exclude: number[] = []): Array<{ id: number; amount: number }> {
    const ex = new Set(exclude);
    const out: Array<{ id: number; amount: number }> = [];
    let rem = wantCount;
    for (const id of ALL_FOOD_IDS) {
        if (rem <= 0) break;
        if (ex.has(id)) continue;
        const avail = bankCount(q, id);
        if (avail <= 0) continue;
        const take = Math.min(rem, avail);
        out.push({ id, amount: take });
        rem -= take;
    }
    return out;
}

const TOWN_BANKS = [
    { name: 'falador west bank', x: 2946, z: 3368 },
    { name: 'falador east bank', x: 3013, z: 3355 },
    { name: 'varrock east bank', x: 3253, z: 3420 },
    { name: 'ardy south bank', x: 2655, z: 3283 },
    { name: 'catherby bank', x: 2809, z: 3441 },
] as const;

function nearestTownBank(wx: number, wz: number) {
    let best: (typeof TOWN_BANKS)[number] = TOWN_BANKS[2];
    let bestD = Infinity;
    for (const b of TOWN_BANKS) {
        const d = Math.max(Math.abs(wx - b.x), Math.abs(wz - b.z));
        if (d < bestD) { bestD = d; best = b; }
    }
    return best;
}

async function preHealOnSession(s: any): Promise<void> {
    for (let t = 0; t < 3 && (s.sdk.getSkill('Hitpoints')?.baseLevel ?? 0) === 0; t++) {
        await waitTicks(s, 1);
    }
    const p = s.sdk.getState()?.player;
    const curHp = s.sdk.getSkill('Hitpoints')?.level ?? 88;
    const maxHp = s.sdk.getSkill('Hitpoints')?.baseLevel ?? 88;
    if (!p || (p.worldZ ?? 0) > 6400 || curHp <= 0 || curHp > Math.max(45, Math.ceil(maxHp * 0.25) + 5)) return;

    const bank = nearestTownBank(p.worldX, p.worldZ);
    await s.bot.walkTo(bank.x, bank.z, 2, { timeout: 60000 });
    await s.bot.openBank(15000);
    for (let t = 0; t < 10 && !s.sdk.getState()?.bank?.isOpen; t++) {
        await waitTicks(s, 1);
    }
    const bankItems: any[] = s.sdk.getState()?.bank?.items ?? [];
    const hasCalebDone = bankItems.some((b: any) => b.id === ID.avanPiece || b.id === ID.crest);
    const exclude = hasCalebDone ? new Set<number>() : new Set<number>([ID.shrimp, ID.salmon, ID.tuna, ID.bass, ID.swordfish]);
    const entry = ALL_FOOD_IDS.filter(id => !exclude.has(id)).map(id => bankItems.find((b: any) => b.id === id && b.count > 0)).find(Boolean);
    if (entry) {
        await s.bot.withdrawItem(entry, Math.min(8, entry.count));
        await waitTicks(s, 2);
    }
    await s.bot.closeBank(5000);
    await waitTicks(s, 1);
    for (let i = 0; i < 10 && (s.sdk.getSkill('Hitpoints')?.level ?? 0) < maxHp - 4; i++) {
        const f = (s.sdk.getState()?.inventory ?? []).find((e: any) => ALL_FOOD_IDS.includes(e.id));
        if (!f) break;
        await s.direct({ type: 'useInventoryItem', slot: f.slot, optionIndex: 1, reason: 'SDK' });
        await waitTicks(s, 3);
    }
}

async function walkNearestTownBank(q: QuestCtx, suffix: string): Promise<void> {
    const p = q.pos();
    const bank = nearestTownBank(p?.worldX ?? 3253, p?.worldZ ?? 3420);
    await q.walk(`to ${bank.name} ${suffix}`, [{ x: bank.x, z: bank.z, tol: 2 }]);
}

async function healAtBankIfLow(q: QuestCtx, h: RunnerContext['helpers'], exclude: number[] = []): Promise<void> {
    const maxHp = q.s.sdk.getSkill('Hitpoints')?.baseLevel ?? 88;
    if (q.hp() >= maxHp - 10) return;
    const healFood = pickBankFood(q, 8, exclude);
    if (healFood.length === 0) return;
    await h.withdrawIds(q, healFood);
    await h.closeBankChecked(q);
    for (let i = 0; i < 10 && q.hp() < maxHp - 4; i++) {
        const f = q.inv().find((e: any) => ALL_FOOD_IDS.includes(e.id));
        if (!f) break;
        await q.s.direct({ type: 'useInventoryItem', slot: f.slot, optionIndex: 1, reason: 'SDK' });
        await q.waitTicks(3);
    }
    await h.openBankChecked(q);
    await h.depositAllExceptIds(q, new Set([ID.coins]));
}

export async function run(ctx: RunnerContext): Promise<void> {
    const h = ctx.helpers;
    const s = await ctx.openBot(ctx.account);

    // Track sweep-wide peak slots, min HP, min Prayer across all 3 quests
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
    const offSweepTrack = s.onTick(() => {
        sweepTracker.sample();
        void checkAndCurePoison({ s });
    });

    try {
        // =====================================================================
        // LEG 1: DIGSITE QUEST (106 -> 108 QP)
        // =====================================================================
        if (h.questStateOf({ s } as any, 'Digsite Quest') !== 'complete') {
        {
            const q = await ctx.openQuest({
                session: s,
                cap: 7000,
                eatAt: 40,
                food: ALL_FOOD_IDS,
                lumbridgeOk: true,
                burst: true,
            });
            try {
                const digResumeAtErrands = h.questStateOf(q, 'Digsite Quest') === 'started'
                    && q.has(ID.jar)
                    && q.has(ID.s3)
                    && q.cnt(ID.rope) >= 2
                    && q.has(ID.vial)
                    && q.has(ID.pestle)
                    && q.has(ID.tinderbox)
                    && q.has(ID.chisel)
                    && q.near(3365, 3380, 90);
                if (!digResumeAtErrands) {
                // Bank prep at Varrock East Bank (or nearest bank first if starting from S8 Ardy checkpoint)
                if (!q.near(3253, 3420, 8) && !q.near(2655, 3283, 25)) {
                    await q.walk('to varrock east bank s9', [{ x: 3253, z: 3420, tol: 2 }]);
                }
                await h.openBankChecked(q);
                await h.depositAllExceptIds(q, new Set([ID.coins]));

                const needRope = Math.max(0, 3 - bankCount(q, ID.rope));
                const needPick = !hasAnyOwnedPickaxe(q) ? 1 : 0;
                const needChisel = bankCount(q, ID.chisel) < 1 ? 1 : 0;
                const needBucket = bankCount(q, ID.bucket) < 1 ? 2 : 0; // 1 for UPass (dropped) + 1 retained for PiP
                const needSpade = bankCount(q, ID.spade) < 1 ? 1 : 0;
                const needBow = bankCount(q, ID.shortbow) < 1 ? 1 : 0;
                const needArrows = bankCount(q, ID.ironArrow) < 15 ? Math.max(20 - bankCount(q, ID.ironArrow), 0) : 0;
                const needTinder = bankCount(q, ID.tinderbox) < 1 ? 1 : 0;
                const missingPrep: string[] = [];
                if (needRope > 0) missingPrep.push(`Rope x${needRope}`);
                if (needPick > 0) missingPrep.push('Bronze pickaxe');
                if (needChisel > 0) missingPrep.push('Chisel');
                if (needBucket > 0) missingPrep.push(`Bucket x${needBucket}`);
                if (needSpade > 0) missingPrep.push('Spade');
                if (needBow > 0) missingPrep.push('Shortbow');
                if (needArrows > 0) missingPrep.push(`Iron arrow x${needArrows}`);
                if (needTinder > 0) missingPrep.push('Tinderbox');

                if (missingPrep.length > 0) {
                    h.recordDiscrepancy(
                        SWEEP,
                        'Sweep 8->9 Prep Supplies',
                        'Rope x3, Pickaxe, Chisel, Bucket, Spade, Shortbow, Iron arrows carry over from S8',
                        `Missing from bank on S9 entry: [${missingPrep.join(', ')}] — acquiring live before Digsite`,
                        'bug',
                        q.T(),
                    );
                    await h.withdrawIds(q, [
                        { id: ID.law, amount: Math.min(12, bankCount(q, ID.law)) },
                        { id: ID.air, amount: Math.min(40, bankCount(q, ID.air)) },
                        { id: ID.fire, amount: Math.min(30, bankCount(q, ID.fire)) },
                        { id: ID.water, amount: Math.min(10, bankCount(q, ID.water)) },
                    ]);
                    await h.closeBankChecked(q);

                    if (needRope > 0 || needPick > 0 || needTinder > 0) {
                        if (!q.near(2655, 3283, 80)) {
                            await safeTeleWithStaff(q, 'ardy tele prep', 'magic:ardougne_teleport', 2661, 3301);
                        }
                        await q.walk('to ardy aemad prep s9', [{ x: 2613, z: 3294, tol: 2 }]);
                        await buyShopResilient(q, /^aemad|kortan$/i, [
                            ...(needRope > 0 ? [{ nameOrRe: /^rope$/i, id: ID.rope, wantTotal: q.cnt(ID.rope) + needRope, stackable: false }] : []),
                            ...(needPick > 0 ? [{ nameOrRe: /^bronze pickaxe$/i, id: ID.pickaxe, wantTotal: 1, stackable: false }] : []),
                            ...(needTinder > 0 ? [{ nameOrRe: /^tinderbox$/i, id: ID.tinderbox, wantTotal: 1, stackable: false }] : []),
                        ]);
                    }

                    if (!q.near(3253, 3420, 60)) {
                        await safeTeleWithStaff(q, 'varrock tele prep s9', 'magic:varrock_teleport', 3212, 3424);
                    }
                    if (needChisel > 0 || needBucket > 0) {
                        await q.walk('to varrock general store s9', [{ x: 3217, z: 3415, tol: 2 }]);
                        await buyShopResilient(q, /^shop\s*(keeper|assistant)$/i, [
                            ...(needChisel > 0 ? [{ nameOrRe: /^chisel$/i, id: ID.chisel, wantTotal: 1, stackable: false }] : []),
                            ...(needBucket > 0 ? [{ nameOrRe: /^bucket$/i, id: ID.bucket, wantTotal: q.cnt(ID.bucket) + needBucket, stackable: false }] : []),
                        ]);
                    }
                    if (needSpade > 0) {
                        await q.walk('to varrock gen ladder up', [{ x: 3214, z: 3411, tol: 1 }]);
                        await q.climb('varrock gen ladder up', () => q.findLoc(l => l.id === 1747 && l.distance <= 6) ?? { id: 1747, x: 3214, z: 3410 }, /climb-up/i, () => q.lvl() === 1);
                        await q.openDoor('varrock gen up door', 3216, 3413);
                        await q.walk('to varrock gen spade', [{ x: 3217, z: 3412, tol: 1 }]);
                        const spadeGuard = createOwnKillLootGuard();
                        await q.step('pickup spade', () => pickupSafeGroundItem(q, spadeGuard, ID.spade, { timeoutTicks: 8 }), () => q.has(ID.spade), 25, 4);
                        await q.openDoor('varrock gen up door out', 3216, 3413);
                        await q.walk('to varrock gen ladder down', [{ x: 3214, z: 3411, tol: 1 }]);
                        await q.climb('varrock gen ladder down', () => q.findLoc(l => l.id === 1746 && l.distance <= 6) ?? { id: 1746, x: 3214, z: 3410 }, /climb-down/i, () => q.lvl() === 0);
                    }
                    if (needBow > 0 || needArrows > 0) {
                        await q.walk('to lowe arrows s9', [{ x: 3232, z: 3424, tol: 2 }]);
                        if (needBow > 0) {
                            await buyShopResilient(q, /^lowe$/i, [{ nameOrRe: /^shortbow$/i, id: ID.shortbow, wantTotal: 1, stackable: false }]);
                        }
                        if (needArrows > 0) {
                            await buyShopResilient(q, /^lowe$/i, [
                                { nameOrRe: /^iron arrow$/i, id: ID.ironArrow, wantTotal: q.cnt(ID.ironArrow) + needArrows, stackable: true },
                                { nameOrRe: /^bronze arrow$/i, id: 882, wantTotal: q.cnt(882) + needArrows, stackable: true },
                            ]);
                        }
                    }

                    await q.walk('to varrock east bank post prep s9', [{ x: 3253, z: 3420, tol: 2 }]);
                    await h.openBankChecked(q);
                    await h.depositAllExceptIds(q, new Set([ID.coins]));
                } else if (!q.near(3253, 3420, 8)) {
                    await h.withdrawIds(q, [
                        { id: ID.law, amount: Math.min(2, bankCount(q, ID.law)) },
                        { id: ID.air, amount: Math.min(6, bankCount(q, ID.air)) },
                        { id: ID.fire, amount: Math.min(2, bankCount(q, ID.fire)) },
                    ]);
                    await h.closeBankChecked(q);
                    await safeTeleWithStaff(q, 'varrock tele s9 start', 'magic:varrock_teleport', 3212, 3424);
                    await q.walk('to varrock east bank s9 start', [{ x: 3253, z: 3420, tol: 2 }]);
                    await h.openBankChecked(q);
                    await h.depositAllExceptIds(q, new Set([ID.coins]));
                }

                if (bankCount(q, ID.cake) === 0 && bankCount(q, ID.shark) === 0) {
                    h.recordDiscrepancy(
                        SWEEP,
                        'Sweep 8->9 Food Stock',
                        'Sharks & Cakes carried into Sweep 9',
                        `Bank holds Lobster x${bankCount(q, ID.lobster)}, Chocolate slice x${bankCount(q, ID.chocSlice)} (0 Shark, 0 Cake) — using bank food dynamically`,
                        'detail',
                        q.T(),
                    );
                }

                const bankHasOpal = bankCount(q, ID.opal) > 0;
                const bankHasUncutOpal = !bankHasOpal && bankCount(q, ID.uncutOpal) > 0;
                const bankHasCharcoal = bankCount(q, ID.charcoal) > 0;
                const wList: Array<{ id: number; amount: number }> = [
                    { id: ID.rope, amount: 2 },
                    { id: ID.vial, amount: 1 },
                    { id: ID.pestle, amount: 1 },
                    { id: ID.tinderbox, amount: 1 },
                    { id: ID.chisel, amount: 1 },
                    { id: ID.law, amount: Math.min(8, q.cnt(ID.law) + bankCount(q, ID.law)) },
                    { id: ID.air, amount: Math.min(30, q.cnt(ID.air) + bankCount(q, ID.air)) },
                    { id: ID.fire, amount: Math.min(30, q.cnt(ID.fire) + bankCount(q, ID.fire)) },
                    ...pickBankFood(q, 4),
                ];
                if (bankHasOpal) wList.push({ id: ID.opal, amount: 1 });
                else if (bankHasUncutOpal) wList.push({ id: ID.uncutOpal, amount: 1 });
                if (bankHasCharcoal) wList.push({ id: ID.charcoal, amount: 1 });
                await h.withdrawIds(q, wList);
                await h.closeBankChecked(q);

                // Steal Cup of tea (1978) from Varrock Tea Stall (3269,3411), or buy from Tea Seller if caught
                if (!q.has(ID.tea)) {
                    await q.walk('to varrock tea stall', [{ x: 3269, z: 3411, tol: 2 }]);
                    for (let i = 0; i < 4 && !q.has(ID.tea); i++) {
                        const stall = q.findLoc(l => /tea stall/i.test(l.name ?? ''));
                        if (stall) await q.opLoc(stall, q.opIndex(stall, /steal/i));
                        await q.waitUntil(() => q.has(ID.tea), 8);
                    }
                    if (!q.has(ID.tea)) {
                        await buyShopResilient(q, /^tea seller$/i, [
                            { nameOrRe: /^cup of tea$/i, id: ID.tea, wantTotal: 1, stackable: false },
                        ]);
                    }
                }

                // Walk from Varrock East to Exam Centre (bypassing lockeddoor1 at 3268,3435)
                await q.walk('to exam centre', [
                    { x: 3272, z: 3421, tol: 2 },
                    { x: 3289, z: 3400, tol: 3 },
                    { x: 3308, z: 3346, tol: 3 },
                    { x: 3355, z: 3333, tol: 2 },
                ]);
                }

                await runDigsiteQuest(q, h, digResumeAtErrands);

                // Teleport to Varrock and deposit Digsite loot
                await safeTeleWithStaff(q, 'varrock tele post digsite', 'magic:varrock_teleport', 3212, 3424);
                await q.walk('to varrock east bank post digsite', [{ x: 3253, z: 3420, tol: 2 }]);
                await h.openBankChecked(q);
                await h.depositAllExceptIds(q, new Set([ID.coins]));
                await h.closeBankChecked(q);

                await q.end(h.questStateOf(q, 'Digsite Quest') === 'complete', 'Digsite complete');
            } catch (e) {
                h.recordDiscrepancy(SWEEP, 'Digsite Quest', 'Clean completion', String(e), 'bug', q.T());
                throw e;
            }
        }
        }

        // =====================================================================
        // LEG 2: FAMILY CREST (108 -> 109 QP)
        // =====================================================================
        if (h.questStateOf({ s } as any, 'Family Crest') !== 'complete') {
        {
            await preHealOnSession(s);
            const q = await ctx.openQuest({
                session: s,
                cap: 7000,
                eatAt: 40,
                food: ALL_FOOD_IDS,
                reservedFood: {
                    [ID.shrimp]: 1,
                    [ID.salmon]: 1,
                    [ID.tuna]: 1,
                    [ID.bass]: 1,
                    [ID.swordfish]: 1,
                },
                lumbridgeOk: true,
                burst: true,
            });
            try {
                if ((q.pos()?.worldZ ?? 0) > 6400) {
                    await safeTeleWithStaff(q, 'varrock tele exit underground fc', 'magic:varrock_teleport', 3213, 3424, { walkFallback: false }).catch(() => {});
                }
                await walkNearestTownBank(q, 'fc');
                await h.openBankChecked(q);
                await h.depositAllExceptIds(q, new Set([ID.coins]));

                const fcHaveCaleb = bankCount(q, ID.avanPiece) > 0 || bankCount(q, ID.crest) > 0;
                const fcHaveAvan = bankCount(q, ID.calebPiece) > 0 || bankCount(q, ID.crest) > 0;
                const needFishIds = [ID.shrimp, ID.salmon, ID.tuna, ID.bass, ID.swordfish];
                await healAtBankIfLow(q, h, fcHaveCaleb ? [] : needFishIds);
                const missingFish = fcHaveCaleb ? [] : needFishIds.filter(id => bankCount(q, id) === 0);
                if (missingFish.length > 0) {
                    h.recordDiscrepancy(
                        SWEEP,
                        'Family Crest Entry Fish',
                        '5x Cooked fish (Shrimp, Salmon, Tuna, Bass, Swordfish) banked in S1-8',
                        `Missing from bank: [${missingFish.join(',')}] — acquiring live before Family Crest`,
                        'bug',
                        q.T(),
                    );
                    await h.withdrawIds(q, [
                        ...(bankCount(q, ID.staffFire) > 0 || q.has(ID.staffFire) || q.s.sdk.getEquipment().some((e: any) => e.id === ID.staffFire) ? [{ id: ID.staffFire, amount: 1 }] : []),
                        { id: ID.air, amount: Math.min(60, q.cnt(ID.air) + bankCount(q, ID.air)) },
                        { id: ID.earth, amount: Math.min(20, q.cnt(ID.earth) + bankCount(q, ID.earth)) },
                        { id: ID.fire, amount: Math.min(20, q.cnt(ID.fire) + bankCount(q, ID.fire)) },
                        { id: ID.law, amount: Math.min(10, q.cnt(ID.law) + bankCount(q, ID.law)) },
                        ...pickBankFood(q, 2, needFishIds),
                    ]);
                    await h.closeBankChecked(q);

                    await acquireMissingCrestFish(q, h, missingFish);
                    await safeTeleWithStaff(q, 'varrock tele after fish', 'magic:varrock_teleport', 3213, 3424);
                    await q.walk('to varrock east bank after fish', [{ x: 3253, z: 3420, tol: 2 }]);
                    await h.openBankChecked(q);
                    await h.depositAllExceptIds(q, new Set([ID.coins]));
                }

                // Ensure >= 2 Antipoison doses before Family Crest (Observatory fixed spawn if bank is empty)
                if (![ID.anti1, ID.anti2, ID.anti3, ID.anti4].some(id => bankCount(q, id) > 0) && bankCount(q, ID.johnPiece) === 0 && bankCount(q, ID.crest) === 0) {
                    await h.withdrawIds(q, [
                        { id: ID.law, amount: Math.min(4, q.cnt(ID.law) + bankCount(q, ID.law)) },
                        { id: ID.water, amount: Math.min(4, q.cnt(ID.water) + bankCount(q, ID.water)) },
                        ...pickBankFood(q, 6, fcHaveCaleb ? [] : needFishIds),
                    ]);
                    await h.closeBankChecked(q);
                    if (!q.near(2655, 3283, 80)) {
                        await safeTeleWithStaff(q, 'ardy tele antipoison fc', 'magic:ardougne_teleport', 2661, 3301);
                    }
                    const obsGuard = createOwnKillLootGuard();
                    await q.walk('to obs antipoison fc', [{ x: 2467, z: 3177, tol: 2 }]);
                    for (let ai = 0; ai < 65 && q.cnt(ID.anti1) < 2; ai++) {
                        await q.guard('pickup antipoison fc');
                        if (!(await pickupSafeGroundItem(q, obsGuard, ID.anti1, { maxDistance: 12, timeoutTicks: 8, allowUnreachable: true }))) {
                            await q.waitTicks(4);
                        }
                    }
                    if (q.cnt(ID.anti1) < 1) throw new Error('Failed acquiring Antipoison(1) for Family Crest');
                    await q.walk('to ardy bank after antipoison fc', [{ x: 2655, z: 3283, tol: 2 }]);
                    await h.openBankChecked(q);
                    await h.depositAllExceptIds(q, new Set([ID.coins]));
                }

                const needRubyCut = Math.max(0, 2 - bankCount(q, ID.ruby));
                if (needRubyCut > 0 && bankCount(q, ID.uncutRuby) >= needRubyCut) {
                    h.recordDiscrepancy(
                        SWEEP,
                        'Family Crest Cut Ruby',
                        '2x cut Ruby already in bank',
                        `Bank has ${bankCount(q, ID.ruby)} Ruby & ${bankCount(q, ID.uncutRuby)} Uncut ruby — cutting live with Chisel`,
                        'detail',
                        q.T(),
                    );
                    await h.withdrawIds(q, [
                        { id: ID.chisel, amount: 1 },
                        { id: ID.uncutRuby, amount: needRubyCut },
                    ]);
                    await h.closeBankChecked(q);
                    for (let i = 0; i < needRubyCut; i++) {
                        const before = q.cnt(ID.ruby);
                        await q.step(`cut ruby ${i + 1}`, () => q.useOnItem(ID.chisel, ID.uncutRuby), () => q.cnt(ID.ruby) > before, 6, 3);
                    }
                    await h.openBankChecked(q);
                    await h.depositAllExceptIds(q, new Set([ID.coins]));
                }

                const antiChoice = [ID.anti1, ID.anti2, ID.anti3, ID.anti4].find(id => bankCount(q, id) > 0);
                const antiAmt = antiChoice ? Math.min(2, bankCount(q, antiChoice)) : 0;
                if (antiChoice === ID.anti1 && antiAmt < 2) {
                    h.recordDiscrepancy(
                        SWEEP,
                        'Family Crest Antipoison Stock',
                        '2x Antipoison(1) banked for Johnathon + Edgeville spiders',
                        `Bank holds ${antiAmt}x Antipoison(1) — curing Johnathon cleanly`,
                        'detail',
                        q.T(),
                    );
                }

                await healAtBankIfLow(q, h, fcHaveCaleb ? [] : needFishIds);

                const useAirStaff = (q.cnt(ID.air) + bankCount(q, ID.air)) < 60
                    && (bankCount(q, ID.staffAir) > 0 || q.has(ID.staffAir) || q.s.sdk.getEquipment().some((e: any) => e.id === ID.staffAir));
                const crestStaff = useAirStaff ? ID.staffAir : ID.staffFire;
                const haveStaff = (sid: number) => bankCount(q, sid) > 0 || q.has(sid) || q.s.sdk.getEquipment().some((e: any) => e.id === sid);
                const bestCrestPick = bestOwnedPickaxeId(q) ?? ID.pickaxe;
                const crestDuelRing = DUELING_IDS.find(id => bankCount(q, id) > 0);
                const wCrestBase: Array<{ id: number; amount: number }> = [
                    ...(crestDuelRing ? [{ id: crestDuelRing, amount: Math.min(2, bankCount(q, crestDuelRing)) }] : []),
                    ...(bankCount(q, ID.avanPiece) > 0 ? [{ id: ID.avanPiece, amount: 1 }] : []),
                    ...(bankCount(q, ID.calebPiece) > 0 ? [{ id: ID.calebPiece, amount: 1 }] : []),
                    ...(bankCount(q, ID.johnPiece) > 0 ? [{ id: ID.johnPiece, amount: 1 }] : []),
                    ...(bankCount(q, ID.crest) > 0 ? [{ id: ID.crest, amount: 1 }] : []),
                    ...(!fcHaveAvan && bankCount(q, ID.perfectOre) > 0 ? [{ id: ID.perfectOre, amount: Math.min(2, bankCount(q, ID.perfectOre)) }] : []),
                    ...(!fcHaveAvan && bankCount(q, ID.perfectBar) > 0 ? [{ id: ID.perfectBar, amount: Math.min(2, bankCount(q, ID.perfectBar)) }] : []),
                    ...(!fcHaveAvan && bankCount(q, ID.perfectRing) > 0 ? [{ id: ID.perfectRing, amount: 1 }] : []),
                    ...(!fcHaveAvan && bankCount(q, ID.perfectNeck) > 0 ? [{ id: ID.perfectNeck, amount: 1 }] : []),
                    ...(!fcHaveAvan ? [
                        { id: ID.ruby, amount: 2 },
                        { id: ID.ringMould, amount: 1 },
                        { id: ID.neckMould, amount: 1 },
                    ] : []),
                    ...(antiChoice && antiAmt > 0 ? [{ id: antiChoice, amount: antiAmt }] : []),
                    { id: bestCrestPick, amount: 1 },
                    ...(haveStaff(crestStaff) ? [{ id: crestStaff, amount: 1 }] : []),
                    { id: ID.air, amount: Math.min(180, q.cnt(ID.air) + bankCount(q, ID.air)) },
                    { id: ID.water, amount: Math.min(30, q.cnt(ID.water) + bankCount(q, ID.water)) },
                    { id: ID.earth, amount: Math.min(30, q.cnt(ID.earth) + bankCount(q, ID.earth)) },
                    { id: ID.fire, amount: Math.min(useAirStaff ? 180 : 50, q.cnt(ID.fire) + bankCount(q, ID.fire)) },
                    { id: ID.death, amount: Math.min(40, q.cnt(ID.death) + bankCount(q, ID.death)) },
                    { id: ID.law, amount: Math.min(15, q.cnt(ID.law) + bankCount(q, ID.law)) },
                    ...(!fcHaveCaleb ? needFishIds.map(id => ({ id, amount: 1 })) : []),
                ];
                const foodSlots = Math.max(5, Math.min(14, 26 - wCrestBase.length));
                const wCrest = [
                    ...wCrestBase,
                    ...pickBankFood(q, foodSlots, fcHaveCaleb ? [] : needFishIds),
                ];
                await h.withdrawIds(q, wCrest);
                await h.closeBankChecked(q);
                if (q.has(crestStaff)) await h.equipById(q, crestStaff).catch(() => {});

                await runFamilyCrest(q, h);

                await q.end(h.questStateOf(q, 'Family Crest') === 'complete' && q.has(ID.goldGauntlets), 'Family Crest complete');
            } catch (e) {
                h.recordDiscrepancy(SWEEP, 'Family Crest', 'Clean completion + Goldsmith gauntlets', String(e), 'bug', q.T());
                throw e;
            }
        }
        }

        // =====================================================================
        // LEG 3: UNDERGROUND PASS (109 -> 114 QP)
        // =====================================================================
        {
            const q = await ctx.openQuest({
                session: s,
                cap: 12000,
                eatAt: 42,
                food: ALL_FOOD_IDS,
                lumbridgeOk: true,
                burst: true,
            });
            try {
                // Re-gear at East Ardougne South Bank
                await safeTeleWithStaff(q, 'ardy tele for upass', 'magic:ardougne_teleport', 2661, 3301);
                await q.walk('to ardy south bank for upass', [{ x: 2655, z: 3283, tol: 2 }]);
                await h.openBankChecked(q);
                await h.depositAllExceptIds(q, new Set([ID.coins]));
                // Equip combat gear (Family Crest removed armor/shield) & heal to full HP at Ardy bank
                const maxHp = q.s.sdk.getSkill('Hitpoints')?.baseLevel ?? 90;
                const healFood = q.hp() < maxHp - 10 ? pickBankFood(q, 6) : [];
                const needHelm = ID.blackHelm;
                const bestBody = bankCount(q, ID.runePlatebody) > 0 ? ID.runePlatebody : ID.blackBody;
                const bestLegs = bankCount(q, ID.runePlatelegs) > 0 ? ID.runePlatelegs : ID.blackLegs;
                const bestWep = bankCount(q, ID.dragonLong) > 0 ? ID.dragonLong : ID.excalibur;
                const bestAmu = bankCount(q, ID.amuletPower) > 0 ? ID.amuletPower : bankCount(q, ID.amuletStr) > 0 ? ID.amuletStr : ID.amuletAcc;
                const needEquip = [needHelm, bestBody, bestLegs, ID.dfs, bestWep, ID.climbingBoots, ID.iceGloves, ID.zamorakCape, bestAmu]
                    .filter(gid => !q.s.sdk.getEquipment().some((e: any) => e.id === gid) && !q.has(gid) && bankCount(q, gid) > 0);
                if (needEquip.length > 0 || healFood.length > 0) {
                    await h.withdrawIds(q, [
                        ...needEquip.map(gid => ({ id: gid, amount: 1 })),
                        ...healFood,
                    ]);
                    await h.closeBankChecked(q);
                    await equipBestOwned(q, [ID.dragonLong, ID.excalibur]);
                    await equipBestOwned(q, [ID.runePlatebody, ID.blackBody]);
                    await equipBestOwned(q, [ID.runePlatelegs, ID.blackLegs]);
                    await equipBestOwned(q, [ID.amuletPower, ID.amuletStr, ID.amuletAcc]);
                    for (const gid of needEquip) {
                        if (q.has(gid)) await h.equipById(q, gid);
                    }
                    for (let i = 0; i < 8 && q.hp() < maxHp - 5; i++) {
                        const f = q.inv().find((e: any) => ALL_FOOD_IDS.includes(e.id));
                        if (!f) break;
                        await q.s.direct({ type: 'useInventoryItem', slot: f.slot, optionIndex: 1, reason: 'SDK' });
                        await q.waitTicks(3);
                    }
                    await h.openBankChecked(q);
                    await h.depositAllExceptIds(q, new Set([ID.coins]));
                }
                const wantUpassFood = bankCount(q, ID.shark) >= 6 ? 12 : 16;
                await h.withdrawIds(q, [
                    { id: ID.shortbow, amount: 1 },
                    { id: ID.ironArrow, amount: 15 },
                    { id: ID.tinderbox, amount: 1 },
                    { id: ID.rope, amount: 1 },
                    { id: ID.bucket, amount: 1 },
                    { id: ID.spade, amount: 1 },
                    ...pickBankFood(q, wantUpassFood),
                ]);
                await h.closeBankChecked(q);

                // Walk to King Lathas (Ardougne Castle level 1)
                await q.walk('to castle stairs upass', [{ x: 2572, z: 3295, tol: 1 }]);
                await q.climb('castle stairs up', () => q.findLoc((l: any) => l.id === 1722 && l.distance <= 12) ?? { id: 1722, x: 2571, z: 3295 }, /climb-up|^climb$|walk-up/i, () => q.lvl() === 1);
                await q.walk('to lathas door', [{ x: 2574, z: 3293, tol: 0 }]);
                await q.openDoor('lathas door in', 2575, 3293);
                await q.walk('to lathas', [{ x: 2578, z: 3293, tol: 2 }]);

                await runUndergroundPass(q, h);

                // Walk back down from Lathas to East Ardougne South Bank and deposit cleanly
                await q.walk('to lathas door exit', [{ x: 2576, z: 3293, tol: 0 }]);
                await q.openDoor('lathas door exit', 2575, 3293);
                await q.climb('castle stairs down end s9', () => q.findLoc((l: any) => /stair/i.test(l.name) && l.distance <= 12), /climb-down|^climb$|walk-down/i, () => q.lvl() === 0);
                await q.walk('to ardy south bank end s9', [{ x: 2655, z: 3283, tol: 2 }]);
                await h.openBankChecked(q);
                await h.depositAllExceptIds(q, new Set([ID.coins]));
                await h.closeBankChecked(q);

                h.logCheckpoint(q, SWEEP, sweepTracker as any, {
                    expectedQp: 114,
                    expectedCompleted: [
                        ...ALL_COMPLETED_BEFORE_S9,
                        'Digsite Quest',
                        'Family Crest',
                        'Underground Pass',
                    ],
                    expectedStarted: ['Priest in Peril', 'Temple of Ikov'],
                    expectedMinLevels: {
                        Mining: 90,
                        Herblore: 67,
                        Agility: 85,
                        Smithing: 92,
                        Magic: 88,
                        Attack: 99,
                        Strength: 99,
                        Defence: 97,
                    },
                    maxExitSlots: 5,
                });

                await q.end(h.questStateOf(q, 'Underground Pass') === 'complete', 'Sweep 9 complete');
            } catch (e) {
                await safeEscapeCombat(q.s).catch(() => {});
                h.recordDiscrepancy(SWEEP, 'Underground Pass', 'Clean completion', String(e), 'bug', q.T());
                throw e;
            }
        }
    } finally {
        offSweepTrack();
    }
}

// =============================================================================
// 1. DIGSITE QUEST HELPER (adapted from scripts/generated/quest-dig.ts)
// =============================================================================
async function runDigsiteQuest(q: QuestCtx, h: RunnerContext['helpers'], resumeAtErrands = false): Promise<void> {
    const NPC = { examiner: 618, s1: 615, s3: 616, s2: 617, workman: 613, workman2: 614, expert: 619, guide: 620, curator: 646 };
    const EXAMINER = { x: 3361, z: 3341 };
    const EXPERT = { x: 3355, z: 3333 };
    const CURATOR = { x: 3255, z: 3445 };
    const GUIDE = { x: 3376, z: 3377 };
    const SPAWNS: Record<number, Array<{ x: number; z: number }>> = {
        [NPC.s1]: [{ x: 3359, z: 3401 }, { x: 3363, z: 3397 }, { x: 3356, z: 3406 }, { x: 3373, z: 3412 }],
        [NPC.s3]: [{ x: 3360, z: 3409 }, { x: 3349, z: 3410 }, { x: 3370, z: 3416 }, { x: 3373, z: 3432 }],
        [NPC.s2]: [{ x: 3364, z: 3410 }, { x: 3358, z: 3420 }, { x: 3348, z: 3424 }, { x: 3367, z: 3432 }],
        [NPC.workman]: [{ x: 3356, z: 3385 }, { x: 3370, z: 3387 }, { x: 3359, z: 3396 }],
    };
    const L = {
        cupboard: { id: 0, x: 3354, z: 3332 },
        bush: { id: 2358, x: 3357, z: 3372 },
        barrel: { id: 2359, x: 3364, z: 3378 },
        chest: { id: 2361, x: 3374, z: 3378 },
        winch1: { id: 2350, x: 3352, z: 3417 },
        winch2: { id: 2351, x: 3370, z: 3428 },
        ladderPriv: { id: 2352, x: 3353, z: 9817 },
        ladderAltarB: { id: 2353, x: 3370, z: 9763 },
        bricks: { id: 2362, x: 3379, z: 9825 },
    };
    const PAN = [{ x: 3376, z: 3372 }, { x: 3378, z: 3374 }, { x: 3378, z: 3375 }, { x: 3379, z: 3377 }, { x: 3381, z: 3378 }];
    const L3 = { x0: 3350, x1: 3357, z0: 3404, z1: 3412 };
    const TRAIN = { x0: 3352, x1: 3357, z0: 3396, z1: 3400 };
    const KEEP = new Set<number>([
        ID.tea, ID.opal, ID.uncutOpal, ID.rope, ID.vial, ID.charcoal, ID.pestle, ID.tinderbox, ID.chisel,
        ID.letter, ID.stamped, ID.jar, ID.brush, ID.s1, ID.s2, ID.s3, ID.trowel, ID.tray, ID.trayMud, ID.talisman,
        ID.invite, ID.tablet, ID.powder, ID.nitrate, ID.liquid, ID.nitro, ID.ground, ID.mix1, ID.mix2,
        ID.compound, ID.root, ID.key, ID.law, ID.air, ID.fire, ...ALL_FOOD_IDS, ID.coins,
    ]);

    let questDone = false;
    const seen = new Set<string>();
    const mlog: Array<{ t: number; text: string }> = [];
    const off = q.s.onTick(() => {
        for (const m of (q.st()?.gameMessages ?? []) as any[]) {
            if (m.type !== 0) continue;
            const k = `${m.tick}|${m.observationId ?? ''}|${m.text}`;
            if (seen.has(k)) continue;
            seen.add(k);
            mlog.push({ t: q.T(), text: m.text });
            if (/quest complete/i.test(m.text)) questDone = true;
        }
        const d: any = q.s.sdk.getDialog();
        if (d?.isOpen && !d.isWaiting && /just advanced/i.test([d.text ?? '', ...(d.allComponents ?? []).map((c: any) => c.text ?? '')].join(' '))) {
            void q.s.sdk.sendClickDialog(0);
        }
    });
    try {
        const msgSince = (re: RegExp, t0: number): boolean => mlog.some(e => e.t > t0 && re.test(e.text));
        const x = (): number => q.pos()?.worldX ?? 0;
        const z = (): number => q.pos()?.worldZ ?? 0;
        const npcs = (id: number): any[] => (q.st()?.nearbyNpcs ?? []).filter((n: any) => n.id === id).sort((a: any, b: any) => a.distance - b.distance);
        const digGuard = createOwnKillLootGuard();
        const DIG_SPAWNS: readonly FixedGroundSpawn[] = [
            { id: ID.tray, x: 3370, z: 3378, level: 0, radius: 15, playerPrivate: true, label: 'digsite_panning_tray' },
            { id: ID.root, x: 3352, z: 9820, level: 0, radius: 18, playerPrivate: true, label: 'digsite_arcenia_root' },
            { id: ID.tablet, x: 3374, z: 9748, level: 0, radius: 12, playerPrivate: true, label: 'digsite_stone_tablet' },
        ];
        const ground = (id: number): any[] => {
            digGuard.observe(q.st(), q.T());
            const safe = digGuard.findSafeLoot(q.st(), id, q.T(), { extraAllowlist: DIG_SPAWNS, allowUnreachable: true });
            return safe ? [safe] : [];
        };
        const free = (): number => 28 - q.inv().length;
        const closeDialog = () => q.converse([], () => !q.dialogOpen(), 10);
        const dropJunk = async (keepFree = 4): Promise<void> => {
            if (free() >= keepFree) return;
            for (const it of q.inv().filter(i => !KEEP.has(i.id))) void q.s.direct({ type: 'dropItem', slot: it.slot, reason: 'SDK' });
            await q.waitTicks(1);
        };
        const findNpc = async (label: string, id: number, home?: { x: number; z: number }): Promise<any> => {
            if (!npcs(id)[0]) await q.waitUntil(() => !!npcs(id)[0], 3);
            if (npcs(id)[0]) return npcs(id)[0];
            const spots = home ? [home] : [...(SPAWNS[id] ?? [])].sort((a, b) => q.cheb(a.x, a.z) - q.cheb(b.x, b.z));
            for (const sp of spots) {
                await q.walk(`${label} approach`, [{ x: sp.x, z: sp.z, tol: 4 }]);
                if (npcs(id)[0]) return npcs(id)[0];
            }
            return npcs(id)[0] ?? q.fail(`${label}: no npc ${id}`);
        };
        const talkId = async (label: string, id: number, pats: RegExp[], ok: () => boolean, home?: { x: number; z: number }, maxTicks = 60): Promise<void> => {
            for (let i = 0; i < 4 && !ok(); i++) {
                await q.guard(label);
                if (i > 0) q.stats.retries++;
                const n = await findNpc(label, id, home);
                await q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex?.find((o: any) => /talk/i.test(o.text))?.opIndex ?? 1, reason: 'SDK' });
                await q.waitUntil(() => q.dialogOpen(), 20);
                if (!q.dialogOpen()) continue;
                let shut = 0;
                await q.converse(pats, () => { shut = q.dialogOpen() ? 0 : shut + 1; return ok() || shut >= 2; }, maxTicks);
            }
            if (!ok()) await q.fail(`talk ${label}`);
        };
        const useOnId = async (label: string, item: number, id: number, ok: () => boolean, home?: { x: number; z: number }, maxTicks = 40): Promise<void> => {
            for (let i = 0; i < 4 && !ok(); i++) {
                await q.guard(label);
                if (i > 0) q.stats.retries++;
                const n = await findNpc(label, id, home);
                if (!q.has(item)) await q.fail(`${label}: no item ${item}`);
                await q.useOnNpc(item, n);
                await q.waitUntil(() => q.dialogOpen() || ok(), 20);
                let shut = 0;
                await q.converse([], () => { shut = q.dialogOpen() ? 0 : shut + 1; return ok() || shut >= 2; }, maxTicks);
            }
            if (!ok()) await q.fail(`use ${label}`);
        };
        const useLoc = async (label: string, item: number, l: Loc, ok: () => boolean, ticks = 25): Promise<void> => {
            await q.step(label, () => q.useOnLoc(item, l), ok, ticks, 4);
            await closeDialog();
        };
        const pickup = async (label: string, id: number): Promise<void> => {
            await q.step(label, () => { const g = ground(id)[0]; return g ? q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' }) : q.waitTicks(1); }, () => q.has(id), 25, 4);
        };
        const toExaminer = () => q.walk('to examiner', [{ x: EXAMINER.x, z: EXAMINER.z, tol: 3 }]);

        // 1. Specimen jar, letter, Curator stamp, forced Exam 1
        if (!resumeAtErrands) {
        await q.walk('to cupboard', [{ x: 3355, z: 3333, tol: 1 }]);
        for (let i = 0; i < 6 && !q.has(ID.jar); i++) {
            const c = q.findLoc(l => l.x === L.cupboard.x && l.z === L.cupboard.z && /cupboard/i.test(l.name));
            if (!c) break;
            await q.opLoc(c, q.opIndex(c, /search|open/i));
            await q.waitUntil(() => q.has(ID.jar) || q.dialogOpen(), 6);
            await closeDialog();
        }
        if (!q.has(ID.jar)) await q.fail('specimen jar');
        await talkId('examiner 1', NPC.examiner, [/can i take an exam/i], () => q.has(ID.letter), EXAMINER, 60);
        await safeTeleWithStaff(q, 'varrock teleport', 'magic:varrock_teleport', 3212, 3424);
        await q.walk('to curator', [{ x: CURATOR.x, z: CURATOR.z - 2, tol: 2 }]);
        await talkId('curator', NPC.curator, [], () => q.has(ID.stamped), CURATOR, 40);
        await q.walk('museum to exam centre', [
            { x: 3244, z: 3439, tol: 2 }, { x: 3241, z: 3431, tol: 2 }, { x: 3272, z: 3430, tol: 2 },
            { x: 3289, z: 3400, tol: 3 }, { x: 3308, z: 3346, tol: 3 }, { x: EXAMINER.x, z: EXAMINER.z, tol: 3 },
        ]);
        await talkId('examiner 2', NPC.examiner, [/vegetarianism/i, /small pink fish/i, /rubber chickens/i], () => !q.has(ID.stamped), EXAMINER, 80);

        // 2. Exam 1 errands: sample 3 (bush), panning for sample 2 + uncut opal, pickpocket workman for sample 1 + brush
        await q.walk('to bush', [{ x: L.bush.x, z: L.bush.z + 1, tol: 1 }]);
        await q.step('bush', () => q.opLoc(L.bush, 1), () => q.has(ID.s3) || q.dialogOpen(), 12, 4);
        await q.converse([], () => q.has(ID.s3), 8);
        }

        await q.walk('to guide', [{ x: GUIDE.x - 2, z: GUIDE.z, tol: 2 }]);
        if (q.has(ID.tea)) await talkId('panning guide', NPC.guide, [/how do i become invited/i], () => !q.has(ID.tea), GUIDE, 40);
        if (!q.has(ID.tray) && !q.has(ID.trayMud)) {
            if (q.cheb(3370, 3378) > 3) await q.walk('to panning tray', [{ x: 3370, z: 3378, tol: 1 }]);
            await pickup('tray', ID.tray);
        }

        if (q.has(ID.uncutOpal) && !q.has(ID.opal)) {
            await q.step('cut bank opal', () => q.useOnItem(ID.chisel, ID.uncutOpal), () => !q.has(ID.uncutOpal), 6, 3);
        }
        const pan = () => q.findLoc(l => PAN.some(t => t.x === l.x && t.z === l.z) && /panning point/i.test(l.name)) ?? q.findLoc(l => /panning point/i.test(l.name));
        for (let i = 0; i < 600 && !(q.has(ID.s2) && q.has(ID.opal)); i++) {
            await q.guard('panning');
            await dropJunk(3);
            if (q.has(ID.uncutOpal) && !q.has(ID.opal)) {
                await q.step('cut panned opal', () => q.useOnItem(ID.chisel, ID.uncutOpal), () => !q.has(ID.uncutOpal), 6, 3);
                await closeDialog();
                continue;
            }
            if (q.has(ID.trayMud)) {
                await q.s.direct({ type: 'useInventoryItem', slot: q.slot(ID.trayMud)!, optionIndex: 2, reason: 'SDK' });
                await q.waitUntil(() => q.has(ID.tray), 4);
                if (!q.has(ID.tray)) await closeDialog();
                continue;
            }
            const p = pan();
            if (!p) { await q.walk('to pan', [{ x: 3377, z: 3374, tol: 1 }]); continue; }
            await q.opLoc(p, 1);
            await q.waitUntil(() => q.has(ID.trayMud), 10);
            if (!q.has(ID.trayMud)) await closeDialog();
        }
        if (!q.has(ID.s2)) await q.fail('rock sample 2');
        if (!q.has(ID.opal)) await q.fail('opal from panning');

        for (let i = 0; i < 80 && !(q.has(ID.s1) && q.has(ID.brush)); i++) {
            await q.guard('pickpocket');
            await dropJunk(3);
            const n = await findNpc('workman', NPC.workman);
            const t0 = q.T(), had = q.has(ID.s1);
            await q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex?.find((o: any) => /pickpocket/i.test(o.text))?.opIndex ?? 3, reason: 'SDK' });
            await q.waitUntil(() => msgSince(/^you (steal|find a specimen|fail)/i, t0) || (!had && q.has(ID.s1)), 10);
            if (q.dialogOpen()) await closeDialog();
            if (msgSince(/fail to pick/i, t0)) await q.waitTicks(7);
        }
        if (!(q.has(ID.s1) && q.has(ID.brush))) await q.fail('pickpocket workman');

        await useOnId('student 1 sample', ID.s1, NPC.s1, () => !q.has(ID.s1));
        await useOnId('student 3 sample', ID.s2, NPC.s3, () => !q.has(ID.s2));
        await useOnId('student 2 sample', ID.s3, NPC.s2, () => !q.has(ID.s3));
        await toExaminer();
        await talkId('exam 1', NPC.examiner, [/yes, i certainly am/i, /study of the earth, its contents/i, /all that have passed the appropriate/i, /gloves and boots to be worn/i],
            () => q.has(ID.trowel) && q.has(ID.cert1), EXAMINER, 80);

        // If Charcoal not held yet, dig Training site soil (3352..3357, 3396..3400) for Charcoal (1/13)
        if (!q.has(ID.charcoal) && !q.has(ID.ground)) {
            await q.walk('to training dig', [{ x: 3354, z: 3398, tol: 1 }]);
            for (let i = 0; i < 120 && !q.has(ID.charcoal); i++) {
                await q.guard('dig charcoal');
                await dropJunk(3);
                const soil = q.findLoc(l => /soil/i.test(l.name) && l.x >= TRAIN.x0 && l.x <= TRAIN.x1 && l.z >= TRAIN.z0 && l.z <= TRAIN.z1);
                if (!soil) { await q.walk('to train soil', [{ x: 3354, z: 3398, tol: 1 }]); continue; }
                const t0 = q.T();
                await q.useOnLoc(ID.trowel, soil);
                await q.waitUntil(() => msgSince(/you dig through the earth/i, t0), 4);
                await q.waitUntil(() => msgSince(/^you find/i, t0) || q.has(ID.charcoal), 10);
            }
            if (!q.has(ID.charcoal)) await q.fail('charcoal from training dig');
        }

        // 3. Exam 2
        if (!q.has(ID.liquid) && !q.has(ID.nitro) && !q.has(ID.mix1) && !q.has(ID.mix2) && !q.has(ID.compound)) {
            await q.walk('to barrel', [{ x: L.barrel.x, z: L.barrel.z - 1, tol: 1 }]);
            await useLoc('barrel open', ID.trowel, L.barrel, () => q.sawText(/it's opened it/i), 20);
            await useLoc('barrel vial', ID.vial, L.barrel, () => q.has(ID.liquid), 20);
        }
        await talkId('student 1 tip 2', NPC.s1, [], () => q.sawText(/correct rockpick usage/i));
        await talkId('student 3 tip 2', NPC.s3, [], () => q.sawText(/correct sample transportation/i));
        await talkId('student 2 tip 2', NPC.s2, [], () => q.sawText(/finds handling/i));
        await toExaminer();
        await talkId('exam 2', NPC.examiner, [/ready for the next exam/i, /rough form; kept only in sealed/i, /carefully handled, and gloves worn/i, /strike cleanly on its cleaving point/i],
            () => q.has(ID.cert2), EXAMINER, 80);
        if (q.has(ID.liquid)) await useOnId('expert liquid', ID.liquid, NPC.expert, () => q.has(ID.nitro), EXPERT);
        if (q.has(ID.charcoal) && q.has(ID.pestle)) await q.step('grind charcoal', () => q.useOnItem(ID.pestle, ID.charcoal), () => q.has(ID.ground), 4, 4);

        // 4. Exam 3
        await talkId('student 2 opal ask', NPC.s2, [], () => (q.sawText(/turn up for you/i) || q.sawText(/did you bring me the opal/i)) && !q.dialogOpen());
        await talkId('student 2 opal', NPC.s2, [], () => !q.has(ID.opal) && q.sawText(/samples cleaned and carried only in specimen jars/i));
        await talkId('student 1 tip 3', NPC.s1, [], () => q.sawText(/specimen brush use:/i));
        await talkId('student 3 tip 3', NPC.s3, [], () => q.sawText(/technique for handling bones is/i));
        await toExaminer();
        await talkId('exam 3', NPC.examiner, [/ready for the last exam/i, /cleaned, and carried only in specimen jars/i, /carefully and slowly using short strokes/i, /handle bones very carefully/i],
            () => q.has(ID.cert3), EXAMINER, 80);

        // 5. Level 3 soil -> Talisman
        await q.walk('to level 3 site', [{ x: 3354, z: 3403, tol: 1 }]);
        for (let i = 0; i < 300 && !q.has(ID.talisman); i++) {
            await q.guard('dig');
            await dropJunk(3);
            const soil = q.findLoc(l => /soil/i.test(l.name) && l.x >= L3.x0 && l.x <= L3.x1 && l.z >= L3.z0 && l.z <= L3.z1);
            if (!soil) { await q.walk('to soil', [{ x: 3353, z: 3406, tol: 1 }]); continue; }
            const t0 = q.T();
            await q.useOnLoc(ID.trowel, soil);
            await q.waitUntil(() => msgSince(/you dig through the earth/i, t0), 3);
            if (!msgSince(/you dig through the earth/i, t0)) {
                const d: any = q.s.sdk.getDialog();
                if (d?.isOpen && !d.isWaiting) await q.s.sdk.sendClickDialog(0);
                await q.useOnLoc(ID.trowel, soil);
                await q.waitUntil(() => msgSince(/you dig through the earth/i, t0), 8);
            }
            await q.waitUntil(() => msgSince(/^you find|clean your find/i, t0) || q.has(ID.talisman), 10);
            if (q.has(ID.talisman)) await closeDialog();
        }
        if (!q.has(ID.talisman)) await q.fail('talisman');
        await useOnId('expert talisman', ID.talisman, NPC.expert, () => q.has(ID.invite), EXPERT, 60);
        await useOnId('workman permit', ID.invite, NPC.workman, () => !q.has(ID.invite));

        // 6. Private dig + Chest + Compound + Blast + Stone tablet
        await q.walk('to winch 2', [{ x: L.winch2.x, z: L.winch2.z - 1, tol: 1 }]);
        await useLoc('rope winch 2', ID.rope, L.winch2, () => q.sawText(/tie the rope/i) || q.msgCount(/tie the rope/i) > 0, 20);
        await q.step('winch 2 down', () => q.opLoc(L.winch2, 1), () => z() > 9000, 15, 4);
        await talkId('workman 2 key', NPC.workman2, [/invited to research here/i, /find a chest key/i, /don't suppose i could use it/i, /^please\?$/i, /aww\.\.\. go on/i, /^pretty please!$/i, /sugar on top/i],
            () => q.has(ID.key), { x: 3352, z: 9820 }, 80);
        if (!q.has(ID.root)) {
            const r = ground(ID.root)[0];
            if (r) await pickup('root', ID.root);
        }
        await q.climb('private ladder up', () => q.locAt(L.ladderPriv.x, L.ladderPriv.z), /climb/i, () => z() < 9000);
        await q.walk('to chest', [{ x: L.chest.x - 1, z: L.chest.z, tol: 1 }]);
        await useLoc('chest key', ID.key, L.chest, () => !q.has(ID.key), 20);
        await q.step('chest search', () => { const c = q.locAt(L.chest.x, L.chest.z) ?? { id: 2360, x: L.chest.x, z: L.chest.z }; return q.opLoc(c, q.opIndex(c, /search/i)); }, () => q.has(ID.powder), 15, 4);
        await closeDialog();
        if (!q.has(ID.nitro) && q.has(ID.liquid)) await useOnId('expert liquid', ID.liquid, NPC.expert, () => q.has(ID.nitro), EXPERT);
        await useOnId('expert powder', ID.powder, NPC.expert, () => q.has(ID.nitrate), EXPERT);
        if (!q.has(ID.ground)) await q.step('grind charcoal', () => q.useOnItem(ID.pestle, ID.charcoal), () => q.has(ID.ground), 4, 4);
        await q.step('mix 1', () => q.useOnItem(ID.nitro, ID.nitrate), () => q.has(ID.mix1), 4, 4);
        await q.step('mix 2', () => q.useOnItem(ID.ground, ID.mix1), () => q.has(ID.mix2), 4, 4);
        if (!q.has(ID.root)) await q.fail('no arcenia root');
        await q.step('mix 3', () => q.useOnItem(ID.root, ID.mix2), () => q.has(ID.compound), 4, 4);
        await closeDialog();

        await q.walk('to winch 1', [{ x: L.winch1.x + 1, z: L.winch1.z, tol: 1 }]);
        await useLoc('rope winch 1', ID.rope, L.winch1, () => q.msgCount(/tie the rope/i) >= 2 || q.cnt(ID.rope) === 0, 20);
        await q.step('winch 1 down', () => q.opLoc(L.winch1, 1), () => z() > 9000, 15, 4);
        await q.walk('to bricks', [{ x: L.bricks.x, z: L.bricks.z + 1, tol: 0 }]);
        await useLoc('compound', ID.compound, L.bricks, () => !q.has(ID.compound), 20);
        if (!(x() === L.bricks.x && z() === L.bricks.z + 1)) await q.dash('blast tile', L.bricks.x, L.bricks.z + 1, 0, 15);
        await q.step('tinderbox', () => q.useOnLoc(ID.tinderbox, L.bricks), () => z() < 9792 && z() > 9000, 30, 3);
        await closeDialog();
        await q.walk('to tablet', [{ x: 3379, z: 9758, tol: 1 }, { x: 3374, z: 9748, tol: 1 }]);
        await pickup('tablet', ID.tablet);
        await q.walk('to ladder', [{ x: 3379, z: 9758, tol: 1 }, { x: L.ladderAltarB.x, z: L.ladderAltarB.z + 1, tol: 1 }]);
        await q.climb('altar ladder up', () => q.locAt(L.ladderAltarB.x, L.ladderAltarB.z) ?? L.ladderAltarB, /climb/i, () => z() < 9000);
        await useOnId('expert tablet', ID.tablet, NPC.expert, () => questDone || !q.has(ID.tablet), EXPERT, 60);
        await q.waitUntil(() => questDone, 10);
        await closeDialog();
    } finally {
        off();
    }
}

// =============================================================================
// 2. ACQUIRE MISSING FAMILY CREST FISH AT CATHERBY
// =============================================================================
async function acquireMissingCrestFish(q: QuestCtx, h: RunnerContext['helpers'], missing: number[]): Promise<void> {
    const RAW_BY_COOKED: Record<number, number> = {
        [ID.salmon]: 331,
        [ID.shrimp]: 317,
        [ID.bass]: 363,
        [ID.tuna]: 359,
        [ID.swordfish]: 371,
    };
    const neededRaw = new Set(missing.map(c => RAW_BY_COOKED[c]).filter((x): x is number => x !== undefined));
    const dropJunkIfFull = async () => {
        if (q.inv().length < 24) return;
        for (const it of q.inv()) {
            if (!neededRaw.has(it.id) && [335, 353, 341, 359, 371, 401, 407, 405, 1059, 1061, 685].includes(it.id)) {
                await h.dropAllId(q, it.id);
            }
        }
    };

    const fishRaw = async (
        rawId: number,
        cookedId: number,
        spotOp: RegExp,
        spotPairRe: RegExp,
        spotCoord: { x: number; z: number },
    ) => {
        if (q.has(cookedId) || q.has(rawId)) return;
        await q.walk(`to spot ${cookedId}`, [{ x: spotCoord.x, z: spotCoord.z, tol: 5 }]);
        for (let i = 0; i < 120 && !q.has(rawId); i++) {
            await q.guard(`fish ${rawId}`);
            await dropJunkIfFull();
            const spot = (q.st()?.nearbyNpcs ?? [])
                .filter((n: any) =>
                    /fishing spot/i.test(n.name ?? '')
                    && (n.optionsWithIndex ?? []).some((o: any) => spotOp.test(o.text))
                    && (n.optionsWithIndex ?? []).some((o: any) => spotPairRe.test(o.text)),
                )
                .sort((a: any, b: any) => a.distance - b.distance)[0];
            if (spot) {
                const op = (spot.optionsWithIndex ?? []).find((o: any) => spotOp.test(o.text))?.opIndex ?? 1;
                await q.s.direct({ type: 'interactNpc', npcIndex: spot.index, optionIndex: op, reason: 'SDK' });
                await q.waitUntil(() => q.has(rawId), 8);
            } else {
                await waitTicks(q.s, 1);
            }
        }
        if (!q.has(rawId)) await q.fail(`Failed to fish raw ${rawId}`);
    };

    // 1. Salmon (not sold/caught at Catherby — Gerrant in Port Sarim + Lumbridge River Lure)
    if (missing.includes(ID.salmon) && !q.has(ID.salmon)) {
        if (!q.has(ID.flyRod) || q.cnt(ID.feather) < 10) {
            await safeTeleWithStaff(q, 'lumbridge tele for gerrant', 'magic:lumbridge_teleport', 3222, 3218);
            await q.walk('to port sarim gerrant', [{ x: 3014, z: 3224, tol: 2 }]);
            await buyShopResilient(q, /^gerrant$/i, [
                ...(!q.has(ID.flyRod) ? [{ nameOrRe: /^fly fishing rod$/i, id: ID.flyRod, wantTotal: 1, stackable: false }] : []),
                ...(q.cnt(ID.feather) < 10 ? [{ nameOrRe: /^feather$/i, id: ID.feather, wantTotal: 25, stackable: true }] : []),
            ]);
            await safeTeleWithStaff(q, 'lumbridge tele for river salmon', 'magic:lumbridge_teleport', 3222, 3218);
            if (q.cnt(ID.feather) < 10) {
                // Shared-server Gerrant stock=0 fallback: gather feathers from Lumbridge chickens
                await q.walk('to chicken gate s9', [{ x: 3237, z: 3295, tol: 1 }]);
                await q.openDoor('chicken gate s9', 3237, 3295);
                await q.walk('to lumbridge chickens s9', [{ x: 3230, z: 3296, tol: 3 }]);
                const fGuard = createOwnKillLootGuard();
                await fastKillAndLoot(q, {
                    label: 'chickens feather s9',
                    guard: fGuard,
                    npcFilter: (n: any) => /^chicken$/i.test(n.name ?? '') && n.hp !== 0,
                    lootIds: [ID.feather],
                    stackableIds: new Set([ID.feather]),
                    done: () => q.cnt(ID.feather) >= 15,
                    recenter: { x: 3230, z: 3296 },
                    maxTicks: 400,
                });
            }
        }
        await fishRaw(331, ID.salmon, /^lure$/i, /^bait$/i, { x: 3239, z: 3251 });
    }

    // 2. Catherby fish (Shrimp, Bass, Tuna, Swordfish)
    const catherbyMissing = missing.filter(id => id !== ID.salmon && !q.has(id));
    if (catherbyMissing.length > 0) {
        await safeTeleWithStaff(q, 'camelot tele for fish', 'magic:camelot_teleport', 2757, 3478);
        await q.walk('to catherby harry', [{ x: 2834, z: 3443, tol: 2 }]);

        const buyTools: Array<{ nameOrRe: string | RegExp; id: number; wantTotal: number; stackable: boolean }> = [];
        if (catherbyMissing.includes(ID.shrimp) && !q.has(ID.smallNet)) buyTools.push({ nameOrRe: /small fishing net/i, id: ID.smallNet, wantTotal: 1, stackable: false });
        if (catherbyMissing.includes(ID.bass) && !q.has(ID.bigNet)) buyTools.push({ nameOrRe: /big fishing net/i, id: ID.bigNet, wantTotal: 1, stackable: false });
        if ((catherbyMissing.includes(ID.tuna) || catherbyMissing.includes(ID.swordfish)) && !q.has(ID.harpoon)) buyTools.push({ nameOrRe: /harpoon/i, id: ID.harpoon, wantTotal: 1, stackable: false });
        if (buyTools.length > 0) {
            await buyShopResilient(q, /^harry$/i, buyTools);
        }

        if (catherbyMissing.includes(ID.shrimp)) await fishRaw(317, ID.shrimp, /^net$/i, /^bait$/i, { x: 2837, z: 3431 });
        if (catherbyMissing.includes(ID.bass)) await fishRaw(363, ID.bass, /^net$/i, /^harpoon$/i, { x: 2845, z: 3431 });
        if (catherbyMissing.includes(ID.tuna)) await fishRaw(359, ID.tuna, /^harpoon$/i, /^cage$/i, { x: 2845, z: 3431 });
        if (catherbyMissing.includes(ID.swordfish)) await fishRaw(371, ID.swordfish, /^harpoon$/i, /^cage$/i, { x: 2845, z: 3431 });
    }

    // 3. Cook all acquired raw fish at Catherby Range (or Lumbridge Kitchen if already there)
    const toCook = missing.map(c => ({ rawId: RAW_BY_COOKED[c]!, cookedId: c })).filter(x => x.rawId && q.has(x.rawId) && !q.has(x.cookedId));
    if (toCook.length > 0) {
        if ((q.pos()?.worldX ?? 0) > 3000) {
            await q.walk('lumbridge kitchen door', [{ x: 3207, z: 3218, tol: 0 }]);
            await q.openDoor('lumbridge kitchen door', 3207, 3217);
            await q.walk('lumbridge kitchen inside', [{ x: 3207, z: 3216, tol: 0 }, { x: 3208, z: 3214, tol: 1 }]);
        } else {
            await q.walk('catherby range door', [{ x: 2816, z: 3437, tol: 1 }]);
            await q.openDoor('catherby range door', 2816, 3438);
            await q.walk('catherby range inside', [{ x: 2816, z: 3439, tol: 0 }, { x: 2818, z: 3443, tol: 1 }]);
        }
        const range = () => q.findLoc(l => /^range$/i.test(l.name ?? '') && l.distance <= 5);
        for (const { rawId, cookedId } of toCook) {
            await q.step(`cook ${rawId}`, async () => {
                const r = range();
                return r ? q.useOnLoc(rawId, r) : q.waitTicks(1);
            }, () => !q.has(rawId), 12, 5);
            if (!q.has(cookedId)) await q.fail(`Failed to cook raw=${rawId} -> ${cookedId}`);
        }
    }
}

// =============================================================================
// 3. FAMILY CREST HELPER (with Witchaven Dungeon mining + smelting)
// =============================================================================
async function runFamilyCrest(q: QuestCtx, h: RunnerContext['helpers']): Promise<void> {
    const DIMINTHEIS = { x: 3279, z: 3404 };
    const CALEB = { x: 2819, z: 3451 };
    const GEM_TRADER = { x: 3288, z: 3212 };
    const AVAN = { x: 3295, z: 3285 };
    const BOOT = { x: 2965, z: 9811 };
    const BOOT_LADDER = { x: 3019, z: 3450 };
    const JOHNATHON = { x: 3279, z: 3503 };
    const TRAPDOOR = { x: 3097, z: 3468 };
    const CHRONOZON = { x: 3087, z: 9937 };
    const GATE = { x: 3268, z: 3227 };
    const VGATE = { id: 2050, x: 3264, z: 3405 };
    const BLASTS = ['magic:wind_blast', 'magic:water_blast', 'magic:earth_blast', 'magic:fire_blast'];

    try {
        const named = (re: RegExp, near?: { x: number; z: number }, r = 6) => q.findLoc(l => re.test(l.name) && (!near || Math.max(Math.abs(l.x - near.x), Math.abs(l.z - near.z)) <= r));
        const gx = () => q.pos()?.worldX ?? 0;
        const crossGate = async (label: string, through: () => boolean) => {
            for (let i = 0; i < 5 && !through(); i++) {
                await q.guard(label);
                if (q.dialogOpen()) { await q.converse([/.*/], () => !q.dialogOpen(), 10); continue; }
                await q.opLoc(q.locAt(VGATE.x, VGATE.z) ?? VGATE, 1);
                await q.waitUntil(() => through() || q.dialogOpen(), 8);
            }
            await q.converse([/.*/], () => !q.dialogOpen(), 10);
            if (!through()) await q.fail(label);
        };
        const tollGate = async (): Promise<void> => {
            if ((q.pos()?.worldX ?? 0) >= GATE.x + 1) return;
            await q.walk('to toll gate', [{ x: GATE.x - 1, z: GATE.z, tol: 1 }]);
            for (let i = 0; i < 4 && (q.pos()?.worldX ?? 0) < GATE.x; i++) {
                await q.guard('toll gate');
                const g = q.findLoc(l => /gate/i.test(l.name) && l.x === GATE.x && Math.abs(l.z - GATE.z) <= 1);
                if (!g) { await q.waitTicks(1); continue; }
                await q.opLoc(g, q.opIndex(g, /open|pay/i));
                await q.converse([/^yes, ok/i], () => (q.pos()?.worldX ?? 0) >= GATE.x, 30);
            }
            if ((q.pos()?.worldX ?? 0) < GATE.x) await q.fail('toll gate');
        };

        const duelArenaOrLumbridge = async (label: string) => {
            if (DUELING_IDS.some(id => q.has(id))) {
                const ok = await rubTeleportJewellery(q, DUELING_IDS, /duel arena/i, { x: 3315, z: 3235, tol: 14 }).then(() => true).catch(() => false);
                if (ok) return;
            }
            await safeTeleWithStaff(q, label, 'magic:lumbridge_teleport', 3221, 3218);
            await tollGate();
        };

        // 1. Dimintheis & 2-4. Caleb
        if (!q.has(ID.avanPiece) && !q.has(ID.calebPiece) && !q.has(ID.crest) && !q.has(ID.steelGauntlets) && !q.has(ID.goldGauntlets)) {
            await q.walk('to varrock east gate crest', [{ x: VGATE.x - 1, z: VGATE.z, tol: 0 }]);
            await crossGate('varrock gate crest in', () => gx() >= VGATE.x);
            await q.walk('to dimintheis', [{ x: DIMINTHEIS.x, z: DIMINTHEIS.z, tol: 2 }]);
            await q.talk('dimintheis 1', /^dimintheis$/i, [/dump like this/i, /so where is this crest/i, /ok, i will help you/i], () => q.sawText(/i thank you greatly|still loves him/i), DIMINTHEIS);

            // 2-4. Caleb
            await safeTeleWithStaff(q, 'camelot teleport', 'magic:camelot_teleport', 2757, 3478);
            await q.walk('to caleb', [{ x: CALEB.x, z: CALEB.z, tol: 3 }]);
            await q.talk('caleb 1', /^caleb$/i, [/are you caleb/i, /so can i have your bit/i, /ok, i will get those/i], () => q.sawText(/it would help me a lot/i), CALEB);
            await q.talk('caleb 2', /^caleb$/i, [/what happened to the rest/i], () => q.has(ID.avanPiece) && q.sawText(/ask around there for him|not prepared to hand over/i), CALEB, 60);
        }

        const fcHasGoldCraft = q.cnt(ID.perfectOre) >= 2 || q.cnt(ID.perfectBar) >= 2 || (q.has(ID.perfectRing) && q.has(ID.perfectNeck)) || q.has(ID.calebPiece) || q.has(ID.crest);
        if (!fcHasGoldCraft) {
        // 5. Gem trader + Avan + Boot
        await duelArenaOrLumbridge('lumbridge teleport');
        await q.walk('to gem trader', [{ x: GEM_TRADER.x - 1, z: GEM_TRADER.z, tol: 2 }]);
        await q.talk('gem trader', /^gem trader$/i, [/search of a man named avan/i], () => q.sawText(/scorpions will deal with him/i), GEM_TRADER);

        await q.walk('to avan 1', [{ x: AVAN.x, z: AVAN.z - 2, tol: 2 }]);
        await q.talk('avan 1', /^man$/i, [/looking for a man named avan/i], () => q.sawText(/must first do something for me|perfect gold/i), AVAN, 60);

        await safeTeleWithStaff(q, 'falador teleport', 'magic:falador_teleport', 2965, 3378);
        await q.walk('to boot ladder', [{ x: BOOT_LADDER.x, z: BOOT_LADDER.z + 1, tol: 1 }]);
        await q.climb('boot ladder down', () => named(/ladder|trapdoor/i, BOOT_LADDER, 2), /climb-down/i, () => (q.pos()?.worldZ ?? 0) > 9000);
        await q.walk('to boot', [{ x: BOOT.x + 1, z: BOOT.z, tol: 2 }]);
        await q.talk('boot', /^boot$/i, [/very high quality gold/i], () => q.sawText(/east of the large city ardougne|exactly easy to get to/i), BOOT);

        // 6. Witchaven Dungeon: mine 2x Perfect gold ore (446)
        await safeTeleWithStaff(q, 'ardougne teleport witchaven', 'magic:ardougne_teleport', 2661, 3301);
        await q.walk('to witchaven ladder', [{ x: 2696, z: 3283, tol: 1 }]);
        await q.climb('witchaven ladder down', () => q.findLoc(l => l.id === 1754 && l.distance <= 6) ?? { id: 1754, x: 2696, z: 3282 }, /climb-down/i, () => (q.pos()?.worldZ ?? 0) > 9000);

        const pullLever = async (label: string, lx: number, lz: number, expectMsg: RegExp) => {
            await q.walk(`to ${label}`, [{ x: lx, z: lz, tol: 1 }]);
            const m0 = q.msgCount(expectMsg);
            await q.step(label, () => {
                const l = q.findLoc(k => k.x === lx && k.z === lz && /lever/i.test(k.name ?? '')) ?? { id: 2421, x: lx, z: lz };
                return q.opLoc(l, 1);
            }, () => q.msgCount(expectMsg) > m0, 12, 4);
        };
        const passDoor = async (label: string, dx: number, dz: number, sx: number, sz: number, passed: () => boolean) => {
            if (passed()) return;
            await q.walk(`to ${label}`, [{ x: sx, z: sz, tol: 0 }]);
            await q.step(label, () => {
                const d = q.findLoc(k => k.x === dx && k.z === dz && /door/i.test(k.name ?? '')) ?? { id: 2429, x: dx, z: dz };
                return q.opLoc(d, 1);
            }, passed, 12, 4);
        };
        // Exact Witchaven lever sequence:
        // Start: N=DOWN(2421), S=DOWN(2423), N_room=DOWN(2425)
        // 1. Pull N UP (2722,9710) -> opens 2429 (2722,9671)
        await pullLever('leverg UP', 2722, 9710, /now up/i);
        // 2. Enter south room via 2429 (2722,9671), pull S UP (2724,9669), exit via 2427 (2719,9671)
        await passDoor('door g2h1 in', 2722, 9671, 2722, 9672, () => (q.pos()?.worldZ ?? 0) <= 9671);
        await pullLever('leverh UP', 2724, 9669, /now up/i);
        await passDoor('door h2 out', 2719, 9671, 2719, 9671, () => (q.pos()?.worldZ ?? 0) >= 9672);
        // 3. Pull N DOWN (2722,9710) -> opens 2431 (2723,9711) into N-room, pull leveri UP (2722,9718), exit 2431
        await pullLever('leverg DOWN', 2722, 9710, /now down/i);
        await passDoor('door h2g1 in', 2723, 9711, 2723, 9710, () => (q.pos()?.worldZ ?? 0) >= 9711);
        await pullLever('leveri UP', 2722, 9718, /now up/i);
        await passDoor('door h2g1 out', 2723, 9711, 2723, 9711, () => (q.pos()?.worldZ ?? 0) <= 9710);
        // 4. Pull N UP (2722,9710), enter south room via 2427 (2719,9671), pull S DOWN (2724,9669), exit via 2429 (2722,9671)
        await pullLever('leverg UP 2', 2722, 9710, /now up/i);
        await passDoor('door h2 in', 2719, 9671, 2719, 9672, () => (q.pos()?.worldZ ?? 0) <= 9671);
        await pullLever('leverh DOWN', 2724, 9669, /now down/i);
        await passDoor('door g2h1 out', 2722, 9671, 2722, 9671, () => (q.pos()?.worldZ ?? 0) >= 9672);
        // 5. Enter Perfect gold ore room via 2430 (2727,9690)
        await passDoor('door i2h1 in', 2727, 9690, 2727, 9690, () => (q.pos()?.worldX ?? 0) >= 2728);
        await q.walk('to perfect gold rocks', [{ x: 2737, z: 9687, tol: 2 }]);
        await fastMineRock(q, {
            label: 'mine perfect gold',
            rockFilter: l => l.id === 2099 && (l.optionsWithIndex ?? []).some((o: any) => /mine/i.test(o.text)),
            oreId: ID.perfectOre,
            done: () => q.cnt(ID.perfectOre) >= 2,
            maxTicks: 240,
            waitTicksPerSwing: 16,
        });
        if (q.cnt(ID.perfectOre) < 2) await q.fail('Failed to mine 2x Perfect gold ore');
        }

        // 7. Ring of dueling (fallback Lumbridge Tele) -> Al Kharid Furnace: smelt 2x Perfect gold bar & craft Perfect ruby ring + necklace
        if (!q.has(ID.calebPiece) && !q.has(ID.crest)) {
        await duelArenaOrLumbridge('lumbridge tele for furnace');
        await q.walk('to al kharid furnace', [{ x: 3275, z: 3186, tol: 3 }]);
        const furnace = () => named(/^furnace$/i);
        for (let i = 0; i < 10 && q.cnt(ID.perfectBar) < 2 && !(q.has(ID.perfectRing) && q.has(ID.perfectNeck)); i++) {
            await q.guard('smelt perfect gold');
            const f = furnace();
            if (!f) { await waitTicks(q.s, 1); continue; }
            const b0 = q.cnt(ID.perfectBar);
            await q.useOnLoc(ID.perfectOre, f);
            await q.waitUntil(() => q.cnt(ID.perfectBar) > b0, 12);
        }
        if (q.cnt(ID.perfectBar) < 2 && !(q.has(ID.perfectRing) && q.has(ID.perfectNeck))) await q.fail(`Failed to smelt 2x Perfect gold bar (have ${q.cnt(ID.perfectBar)})`);
        await q.s.direct({ type: 'closeModal', reason: 'SDK' });

        const craftOne = async (label: string, com: number, product: number): Promise<void> => {
            await q.step(label, async () => {
                const f = furnace();
                if (!f) return q.waitTicks(1);
                await q.useOnLoc(ID.perfectBar, f);
                await q.waitUntil(() => !!q.st()?.modalOpen || q.cheb(f.x, f.z) <= 3, 15);
                return q.s.direct({ type: 'clickComponentWithOption', componentId: com, optionIndex: 1, slot: 3, reason: 'SDK' });
            }, () => q.has(product), 12, 4);
        };
        if (!q.has(ID.perfectRing)) await craftOne('perfect ruby ring', 4233, ID.perfectRing);
        if (!q.has(ID.perfectNeck)) await craftOne('perfect ruby necklace', 4239, ID.perfectNeck);
        await q.s.direct({ type: 'closeModal', reason: 'SDK' });

        // 8. Avan 2 -> Avan's piece (ID.calebPiece = 780)
        await q.walk('to avan 2', [{ x: AVAN.x, z: AVAN.z - 2, tol: 2 }]);
        await q.talk('avan 2', /^man$/i, [], () => q.has(ID.calebPiece), AVAN, 60);
        }

        // 9-10. Johnathon + Antipoison
        await safeTeleWithStaff(q, 'varrock teleport', 'magic:varrock_teleport', 3213, 3424);
        await q.walk('to jolly boar', [{ x: JOHNATHON.x, z: JOHNATHON.z - 6, tol: 4 }]);
        await q.climb('inn stairs up', () => q.findLoc(l => /stair/i.test(l.name) && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => q.lvl() === 1);
        await q.talk('johnathon 1', /^johnathon$/i, [/wish me luck|i will be on my way/i], () => q.sawText(/sweat is pouring|good luck\. you'll need it/i), JOHNATHON, 50);
        if (q.sawText(/sweat is pouring/i)) {
            await q.step('antipoison johnathon', async () => {
                const n = q.npc(/^johnathon$/i);
                const anti = [ID.anti1, ID.anti2, ID.anti3, ID.anti4].find(id => q.has(id));
                if (n && anti) await q.useOnNpc(anti, n);
            }, () => q.sawText(/chronozon/i) || q.dialogOpen(), 15, 4);
            await q.converse([/i will be on my way now/i, /wish me luck/i, /where can i find chronozon/i], () => !q.dialogOpen() && q.sawText(/chronozon/i), 60);
        }
        await q.climb('inn stairs down', () => q.findLoc(l => /stair/i.test(l.name) && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))), /climb-down/i, () => q.lvl() === 0);

        // 11. Chronozon — recharge prayer at nearest safe altar if low, keep armour on through dungeon, PFM at gate & in fight
        const maxP = q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1;
        if ((q.st()?.prayers?.prayerPoints ?? 0) < Math.min(40, maxP)) {
            await rechargePrayerOptimal(q, { fallbackAltar: { id: 409, x: 3051, z: 3498, level: 1, standX: 3051, standZ: 3497 } });
        }
        const setPfm = async (on: boolean): Promise<void> => {
            const p: any = q.st()?.prayers;
            const pfmOn = () => !!q.st()?.prayers?.activePrayers?.[14];
            if (pfmOn() === on || (on && ((p?.prayerPoints ?? 0) <= 0 || maxP < 37))) return;
            await q.step(`pfm ${on ? 'on' : 'off'}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: 14, reason: 'SDK' }), () => pfmOn() === on, 3, 3);
        };
        const extraAnti = [ID.anti1, ID.anti2, ID.anti3, ID.anti4].find(id => q.has(id));
        if (extraAnti) {
            await q.step('drink antipoison 2', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(extraAnti)!, optionIndex: 1, reason: 'SDK' }), () => !q.has(extraAnti), 3, 2);
        }

        await q.walk('to trapdoor', [{ x: TRAPDOOR.x, z: TRAPDOOR.z + 1, tol: 1 }]);
        for (let i = 0; i < 4 && (q.pos()?.worldZ ?? 0) < 9000; i++) {
            await q.guard('trapdoor');
            const t = named(/trapdoor/i, TRAPDOOR, 2);
            if (!t) { await q.waitTicks(1); continue; }
            const op = (t.optionsWithIndex ?? []).find((o: any) => /climb-down|open/i.test(o.text));
            await q.opLoc(t, op?.opIndex ?? 1);
            await q.waitUntil(() => (q.pos()?.worldZ ?? 0) > 9000, 8);
        }
        if ((q.pos()?.worldZ ?? 0) < 9000) await q.fail('trapdoor');
        await q.walk('to wild gate', [{ x: 3105, z: 9943, tol: 0 }]);
        await q.step('wild gate', () => { const g = q.findLoc((l: any) => l.x === 3105 && l.z === 9944) ?? { id: 1557, x: 3105, z: 9944 }; return q.opLoc(g, q.opIndex(g, /open/i)); },
            () => (q.pos()?.worldZ ?? 0) >= 9944 || !q.shutAt(3105, 9944), 6, 5);
        await q.dash('past wild gate', 3105, 9946, 1, 8);
        await q.dash('north of gate', 3104, 9952, 2, 12);
        await q.dash('west passage', 3092, 9950, 2, 20);
        await q.dash('to chronozon gate', 3089, 9946, 0, 12);
        await setPfm(true);
        await q.step('chronozon gate', () => { const g = q.findLoc((l: any) => l.x === 3089 && l.z === 9945) ?? { id: 2432, x: 3089, z: 9945 }; return q.opLoc(g, q.opIndex(g, /open/i)); },
            () => (q.pos()?.worldZ ?? 0) <= 9945, 6, 5);
        await q.walk('to chronozon', [{ x: CHRONOZON.x, z: CHRONOZON.z - 4, tol: 3 }]);
        const chz = () => q.npc(/^chronozon$/i);
        if (!chz()) await q.waitUntil(() => !!chz(), 30);

        const lastMsg = (re: RegExp): number => Math.max(-1, ...(q.st()?.gameMessages ?? []).filter((m: any) => m.type === 0 && re.test(m.text)).map((m: any) => m.observationId ?? m.tick));
        const attack = (n: any) => q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2, reason: 'SDK' });
        let blocked = lastMsg(/already under attack/i);
        const clearAttackers = async (): Promise<void> => {
            const b = lastMsg(/already under attack/i);
            if (b <= blocked) return;
            blocked = b;
            const npcs: any[] = (q.st()?.nearbyNpcs ?? []).filter((n: any) => !/chronozon/i.test(n.name));
            const foe = npcs.filter(n => n.distance <= 6 && isNpcTargetingMe(q.st(), n, (q.s as any).client?.selfSlot)).sort((a, y) => a.distance - y.distance)[0]
                ?? npcs.filter(n => n.distance <= 1 && /poison spider/i.test(n.name)).sort((a, y) => a.distance - y.distance)[0];
            if (!foe) return;
            for (let t = 0; t < 120; t++) {
                await q.guard(`fight ${foe.name}`);
                await setPfm(true);
                const n = (q.st()?.nearbyNpcs ?? []).find((x: any) => x.index === foe.index);
                if (!n || n.hp === 0) break;
                if (t % 4 === 0) await attack(n);
                await q.waitTicks(1);
            }
            await q.waitTicks(2);
        };

        // Strip melee armour and keep/wield chosen magic staff (Staff of air if Air < 60, else Staff of fire) at Chronozon's lair
        const hasStaffItem = (id: number) => q.has(id) || q.s.sdk.getEquipment().some((e: any) => e.id === id);
        const combatStaffId = q.cnt(ID.air) < 60 && hasStaffItem(ID.staffAir)
            ? ID.staffAir
            : hasStaffItem(ID.staffFire)
                ? ID.staffFire
                : hasStaffItem(ID.staffAir)
                    ? ID.staffAir
                    : undefined;
        if (q.inv().length >= 28) {
            const dropFood = q.inv().find((i: any) => [ID.cakeSlice, ID.cake23, ID.cake, ID.chocSlice, ID.trout].includes(i.id));
            if (dropFood) { await q.s.direct({ type: 'dropItem', slot: dropFood.slot, reason: 'SDK slot for strip' }); await q.waitTicks(1); }
        }
        for (const slot of [0, 3, 4, 5, 7]) {
            const eq = (q.st()?.equipment ?? []).find((e: any) => e.slot === slot && e.id > 0);
            if (!eq) continue;
            if (slot === 3 && combatStaffId !== undefined && eq.id === combatStaffId) continue;
            if (q.inv().length >= 28) break;
            await q.step(`remove ${slot}`, () => q.s.direct({ type: 'useEquipmentItem', slot, optionIndex: 1, reason: 'SDK' }), () => !(q.st()?.equipment ?? []).some((e: any) => e.slot === slot && e.id > 0), 3, 3);
        }
        if (combatStaffId !== undefined && !q.s.sdk.getEquipment().some((e: any) => e.id === combatStaffId) && q.has(combatStaffId)) {
            await q.step('wield combat staff', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(combatStaffId)!, optionIndex: 2, reason: 'SDK' }), () => q.s.sdk.getEquipment().some((e: any) => e.id === combatStaffId), 4, 4);
        }

        const chzGuard = createOwnKillLootGuard();
        try {
            for (let b = 0; b < BLASTS.length; b++) {
                let ok = false;
                for (let t = 0; t < 12 && !ok; t++) {
                    await q.guard(`blast ${b}`);
                    await setPfm(true);
                    chzGuard.observe(q.st(), q.T());
                    const n = chz();
                    if (!n) { await q.waitTicks(1); continue; }
                    chzGuard.noteAttacked(q.st(), n, q.T());
                    const w0 = lastMsg(/chronozon weakens/i);
                    await q.s.direct({ type: 'spellOnNpc', npcIndex: n.index, spellComponent: componentId(BLASTS[b]!), reason: 'SDK' });
                    await q.waitUntil(() => lastMsg(/chronozon weakens/i) > w0 || lastMsg(/already under attack|do not have enough/i) > blocked, 8);
                    if (lastMsg(/do not have enough/i) > blocked) await q.fail(`blast ${b}: out of runes`);
                    ok = lastMsg(/chronozon weakens/i) > w0;
                    if (!ok) await clearAttackers();
                }
                if (!ok) await q.fail(`blast ${b}`);
            }
            const regen0 = lastMsg(/chronozon regenerates/i);
            const pieceOnGround = () => {
                chzGuard.observe(q.st(), q.T());
                return chzGuard.findSafeLoot(q.st(), ID.johnPiece, q.T());
            };
            for (let t = 0; t < 300 && !pieceOnGround() && !q.has(ID.johnPiece); t++) {
                await q.guard('kill chronozon');
                await setPfm(true);
                chzGuard.observe(q.st(), q.T());
                const n = chz();
                const airEquipped = q.s.sdk.getEquipment().some((e: any) => e.id === ID.staffAir);
                const fireEquipped = q.s.sdk.getEquipment().some((e: any) => e.id === ID.staffFire);
                const fireLeft = (airEquipped || q.cnt(ID.air) >= 4) && (fireEquipped || q.cnt(ID.fire) >= 5) && q.cnt(ID.death) >= 1;
                if (n && t % 5 === 0) {
                    chzGuard.noteAttacked(q.st(), n, q.T());
                    await (fireLeft ? q.s.direct({ type: 'spellOnNpc', npcIndex: n.index, spellComponent: componentId('magic:fire_blast'), reason: 'SDK' }) : attack(n));
                }
                await q.waitTicks(1);
                await clearAttackers();
                if (lastMsg(/chronozon regenerates/i) > regen0) await q.fail('chronozon regenerates');
            }
            await q.step('take piece', () => pickupSafeGroundItem(q, chzGuard, ID.johnPiece), () => q.has(ID.johnPiece), 12, 5);
        } finally {
            await setPfm(false).catch(() => {});
        }

        // 12. Join crest -> Dimintheis -> Avan goldsmith gauntlets
        await q.step('join crest', () => q.useOnItem(ID.avanPiece, ID.calebPiece), () => q.has(ID.crest), 4, 4);
        await safeTeleWithStaff(q, 'varrock teleport 2', 'magic:varrock_teleport', 3213, 3424);
        for (const eid of [ID.excalibur, 1540, 1165, 1125, 1077]) {
            if (q.has(eid)) await h.equipById(q, eid).catch(() => {});
        }
        await q.walk('to varrock gate 2', [{ x: VGATE.x - 1, z: VGATE.z, tol: 0 }]);
        await crossGate('varrock gate in 2', () => gx() >= VGATE.x);
        await q.walk('back to dimintheis', [{ x: 3279, z: 3403, tol: 2 }]);
        await q.talk('dimintheis 2', /^dimintheis$/i, [], () => !q.has(ID.crest), DIMINTHEIS, 60);
        await q.waitUntil(() => q.has(ID.steelGauntlets), 5);

        await q.walk('to gate inside', [{ x: VGATE.x, z: VGATE.z, tol: 0 }]);
        await crossGate('varrock gate out 2', () => gx() < VGATE.x);
        await duelArenaOrLumbridge('lumbridge tele avan 3');
        await q.walk('to avan 3', [{ x: AVAN.x, z: AVAN.z - 2, tol: 2 }]);
        await q.talk('avan 3', /^man$/i, [/improve them for me/i], () => q.has(ID.goldGauntlets), AVAN, 60);
    } finally {
    }
}

// =============================================================================
// 4. UNDERGROUND PASS HELPER (adapted from scripts/generated/quest-upass.ts)
// =============================================================================
async function runUndergroundPass(q: QuestCtx, h: RunnerContext['helpers']): Promise<void> {
    const LATHAS = { x: 2578, z: 3293 };
    const KOFTIK1 = { x: 2436, z: 3315 };
    const ENTRANCE = { id: 3213, x: 2433, z: 3313 };
    const KOFTIK2 = { x: 2449, z: 9716 };
    const ROPE = { id: 3340, x: 2443, z: 9718 };
    const SWING = { id: 2276, x: 2460, z: 9699 };
    const LEVER = { id: 3337, x: 2466, z: 9672 };
    const HOLDS = { id: 3365, x: 2395, z: 9559 };

    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > 0) questDone = true; });
    try {
        const x = () => q.pos()?.worldX ?? 0;
        const z = () => q.pos()?.worldZ ?? 0;
        const use = (id: number, op: number) => q.s.direct({ type: 'useInventoryItem', slot: q.slot(id)!, optionIndex: op, reason: 'SDK' });
        const wield = async (label: string, id: number) => {
            if ((q.st()?.equipment ?? []).some((e: any) => e.id === id)) return;
            const op = (q.inv().find((i: any) => i.id === id)?.optionsWithIndex ?? []).find((o: any) => /wield|wear/i.test(o.text))?.opIndex ?? 2;
            await q.step(label, () => use(id, op), () => !q.has(id), 4, 3);
        };
        const msgSince = (re: RegExp, t: number) => (q.st()?.gameMessages ?? []).some((m: any) => m.type === 0 && m.tick >= t && re.test(m.text));
        const slide = async (label: string, lx: number, lz: number) => {
            const t0 = q.s.tick();
            await q.step(label, () => q.opLoc(q.locAt(lx, lz) ?? { id: 3309, x: lx, z: lz }, 1), () => msgSince(/step down the other side/i, t0), 20, 4);
            await q.waitTicks(3);
        };
        const cross = async (label: string, lx: number, lz: number, id: number, op: RegExp, done: () => boolean, ticks = 15) => {
            await q.step(label, () => { const l = q.locAt(lx, lz) ?? q.findLoc((k: any) => k.id === id && Math.abs(k.x - lx) <= 1 && Math.abs(k.z - lz) <= 1) ?? { id, x: lx, z: lz }; return q.opLoc(l, q.opIndex(l, op)); }, done, ticks, 4);
            await q.waitTicks(1);
        };
        const drop = async (label: string, ids: number[]) => {
            for (let i = 0; i < 6 && ids.some(id => q.has(id)); i++) {
                const it = q.inv().find((e: any) => ids.includes(e.id));
                if (it) await q.s.direct({ type: 'dropItem', slot: it.slot, reason: 'SDK' });
                await q.waitTicks(1);
            }
        };
        const upGuard = createOwnKillLootGuard();
        const pickup = async (label: string, id: number, gx?: number, gz?: number) => {
            if (gx !== undefined && gz !== undefined) await q.walk(`to ${label}`, [{ x: gx, z: gz, tol: 1 }]);
            for (let i = 0; i < 15 && !q.has(id); i++) {
                await q.guard(label);
                upGuard.observe(q.st(), q.T());
                if (i % 3 === 0) await pickupSafeGroundItem(q, upGuard, id, { timeoutTicks: 4 });
                await q.waitTicks(1);
            }
            if (!q.has(id)) await q.fail(`pickup ${label}`);
        };
        const PFM = 14;
        const demonFlick = createPrayerFlicker(PFM);
        let pfmWanted = false;
        const pfm = async (on: boolean) => {
            pfmWanted = on;
            if (on) demonFlick.reset();
            const p: any = q.st()?.prayers;
            if (!!p?.activePrayers?.[PFM] === on || (on && ((p?.prayerPoints ?? 0) <= 0 || (q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1) < 43))) return;
            await q.step(`pfm ${on}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' }), () => !!(q.st() as any)?.prayers?.activePrayers?.[PFM] === on, 3, 3);
        };
        const topUp = async (hpTo: number) => {
            for (let i = 0; i < 8 && q.hp() < hpTo; i++) {
                const f = q.inv().find((e: any) => ALL_FOOD_IDS.includes(e.id));
                if (!f) break;
                await q.s.direct({ type: 'useInventoryItem', slot: f.slot, optionIndex: 1, reason: 'SDK' });
                await q.waitTicks(3);
            }
        };
        const busyNpcUntil = new Map<number, number>();
        const kill = async (label: string, re: RegExp, dropId?: number, home?: { x: number; z: number }, dead?: () => boolean) => {
            for (let i = 0, unseen = 0; i < (dead ? 18 : 6) && !dead?.(); i++) {
                await q.guard(label);
                upGuard.observe(q.st(), q.T());
                let n = q.npc(re);
                if (!n && home) { await q.walk(`${label} approach`, [{ x: home.x, z: home.z, tol: 4 }]); n = q.npc(re); }
                if (!n) { await q.waitTicks(2); if (++unseen <= 40) i--; continue; }
                const alive = () => (q.st()?.nearbyNpcs ?? []).some((m: any) => m.index === n.index);
                let cleared = 0;
                for (let k = 0; k < 20 && alive(); k++) {
                    await q.guard(label);
                    upGuard.observe(q.st(), q.T());
                    const st = q.st();
                    const selfSlot = (q.s as any).client?.selfSlot;
                    const others: any[] = (st?.nearbyNpcs ?? []).filter((m: any) =>
                        m.index !== n.index
                        && m.hp !== 0
                        && (busyNpcUntil.get(m.index) ?? 0) <= q.T()
                        && isNpcTargetingMe(st, m, selfSlot)
                        && (m.optionsWithIndex ?? []).some((o: any) => /^attack$/i.test(o.text)));
                    if (others.length && ++cleared <= 40) {
                        const fightXp = () => ['Attack', 'Strength', 'Defence', 'Ranged', 'Magic'].reduce((sum, sKey) => sum + q.xp(sKey), 0);
                        const here = (m: any) => (q.st()?.nearbyNpcs ?? []).find((o: any) => o.index === m.index);
                        for (const other of others) {
                            const x0 = fightXp();
                            const hp0 = other.hp;
                            upGuard.noteAttacked(q.st(), other, q.T());
                            await q.attack(other);
                            await q.waitUntil(() => {
                                const cur = here(other);
                                return !cur || cur.hp === 0 || fightXp() > x0 || (typeof hp0 === 'number' && typeof cur.hp === 'number' && cur.hp < hp0);
                            }, 6);
                            const afterInit = here(other);
                            if (fightXp() === x0 && afterInit && (typeof hp0 !== 'number' || typeof afterInit.hp !== 'number' || afterInit.hp >= hp0)) {
                                busyNpcUntil.set(other.index, q.T() + 50);
                                continue;
                            }
                            let zeroDmgRounds = 0;
                            let prevXp = fightXp();
                            let prevHp = afterInit?.hp;
                            for (let j = 0; j < 20 && here(other); j++) {
                                await q.guard(label);
                                upGuard.noteAttacked(q.st(), other, q.T());
                                await q.attack(other);
                                await q.waitUntil(() => {
                                    const cur = here(other);
                                    return !cur || cur.hp === 0 || fightXp() > prevXp || (typeof prevHp === 'number' && typeof cur.hp === 'number' && cur.hp < prevHp);
                                }, 6);
                                const cur = here(other);
                                if (!cur || cur.hp === 0) break;
                                const dealt = fightXp() > prevXp || (typeof prevHp === 'number' && typeof cur.hp === 'number' && cur.hp < prevHp);
                                prevXp = fightXp();
                                prevHp = cur.hp;
                                if (dealt) {
                                    zeroDmgRounds = 0;
                                } else if (++zeroDmgRounds >= 3) {
                                    busyNpcUntil.set(other.index, q.T() + 50);
                                    break;
                                }
                            }
                            break;
                        }
                        k--;
                        continue;
                    }
                    upGuard.noteAttacked(q.st(), n, q.T());
                    if (pfmWanted && (q.st()?.prayers?.prayerPoints ?? 0) > 0) await demonFlick.tick(q, true);
                    await q.attack(n);
                    await q.waitUntil(() => !alive(), 6);
                }
                upGuard.observe(q.st(), q.T());
                await q.waitTicks(2);
                upGuard.observe(q.st(), q.T());
                if (dead ? dead() : dropId !== undefined ? q.has(dropId) || !!upGuard.findSafeLoot(q.st(), dropId, q.T()) : !(q.st()?.nearbyNpcs ?? []).some((m: any) => m.index === n.index)) break;
            }
            await q.waitTicks(2);
            upGuard.observe(q.st(), q.T());
            if (dropId !== undefined) await pickup(label, dropId);
        };
        const bridge = async (label: string, lx: number, lz: number, ax: number, az: number) => {
            await q.walk(`${label} approach`, [{ x: ax, z: az, tol: 0 }]);
            const t0 = q.s.tick();
            await cross(label, lx, lz, 3255, /cross/i, () => msgSince(/manage to cross safely/i, t0), 25);
            await q.waitTicks(2);
        };

        // 1. King Lathas -> West Ardougne -> Koftik -> Cave
        await q.talk('lathas', /^king lathas$/i, [], () => q.sawText(/go meet my main tracker, koftik/i), LATHAS, 80);
        await q.walk('to lathas door', [{ x: 2576, z: 3293, tol: 0 }]);
        await q.openDoor('lathas door', 2575, 3293);
        await q.climb('castle stairs', () => q.findLoc((l: any) => /stair/i.test(l.name) && l.distance <= 12), /climb-down|^climb$|walk-down/i, () => q.lvl() === 0);
        await q.walk('to city doors', [{ x: 2559, z: 3300, tol: 1 }]);
        await q.step('city doors', () => { const d = q.findLoc((l: any) => /door/i.test(l.name) && l.x >= 2557 && l.x <= 2558 && l.z >= 3299 && l.z <= 3300); return d ? q.opLoc(d, q.opIndex(d, /open/i)) : q.waitTicks(1); }, () => x() <= 2556, 12, 4);
        await q.walk('to koftik', [{ x: KOFTIK1.x + 1, z: KOFTIK1.z, tol: 3 }]);
        await q.talk('koftik', /^koftik$/i, [/i'll take my chances/i], () => q.sawText(/catch up with you by the bridge/i), KOFTIK1, 60);
        await q.step('cave', () => q.opLoc(q.locAt(ENTRANCE.x, ENTRANCE.z) ?? ENTRANCE, 1), () => z() > 9000, 15, 4);
        await slide('slide 1', 2478, 9721);
        await slide('slide 2', 2467, 9723);
        await slide('slide 3', 2460, 9720);

        // 4. Bridge + fire arrow (swap bow briefly, then re-wield Excalibur + DFS and drop bow/arrows)
        await q.talk('koftik 2', /^koftik$/i, [/probably just litter/i], () => q.has(ID.cloth), KOFTIK2, 60);
        await q.step('cloth arrow', () => q.useOnItem(ID.ironArrow, ID.cloth), () => q.has(ID.unlitArrow), 4, 3);
        await q.step('light arrow', () => q.useOnItem(ID.tinderbox, ID.unlitArrow), () => q.has(ID.litArrow), 4, 3);
        await wield('bow', ID.shortbow);
        await wield('lit arrow', ID.litArrow);
        await q.walk('to shot', [{ x: 2447, z: 9722, tol: 0 }]);
        await q.step('shoot rope', () => q.opLoc(q.locAt(ROPE.x, ROPE.z) ?? ROPE, 1), () => x() <= 2442, 20, 3);
        await wield('excalibur', ID.excalibur);
        await wield('dfs', ID.dfs);
        await drop('bow', [ID.shortbow, ID.ironArrow, ID.litArrow]);

        // 5. Swing + slides
        await q.walk('to swing', [{ x: 2462, z: 9699, tol: 1 }]);
        await q.step('swing', () => q.useOnLoc(ID.rope, q.locAt(SWING.x, SWING.z) ?? SWING), () => x() >= 2465, 15, 3);
        await slide('slide 4', 2491, 9691);
        await slide('slide 5', 2482, 9679);

        // 6. Spike grid (1-tile walk, never run)
        const band = (r: number) => 9673 + 2 * (r - 1);
        const fell = () => z() < 9600;
        const climbOut = async () => {
            await q.waitTicks(2);
            await q.step('hand holds', () => q.opLoc(q.findLoc((l: any) => l.id === HOLDS.id) ?? HOLDS, 1), () => z() > 9600, 10, 4);
            await q.waitTicks(1);
        };
        const tread = async (tiles: Array<[number, number]>): Promise<boolean> => {
            for (const [tx, tz] of tiles) {
                await q.guard('grid');
                for (let k = 0; k < 6 && !(x() === tx && z() === tz) && !fell(); k++) {
                    await q.s.direct({ type: 'walkTo', x: tx, z: tz, running: false, reason: 'SDK' });
                    await q.waitUntil(() => (x() === tx && z() === tz) || fell(), 4);
                }
                await q.waitTicks(1);
                if (fell()) return true;
                if (!(x() === tx && z() === tz)) await q.fail(`grid step ${tx},${tz}`);
            }
            await q.waitTicks(2);
            return fell();
        };
        const east = async (zz: number) => {
            if (fell()) await climbOut();
            for (let k = 0; k < 6 && !(x() === 2477 && z() === zz); k++) {
                await q.s.direct({ type: 'walkTo', x: 2477, z: zz, running: false, reason: 'SDK' });
                await q.waitUntil(() => x() === 2477 && z() === zz, 8);
            }
        };
        const XS = [[2476, 2475, 2474], [2473, 2472, 2471, 2470], [2469, 2468, 2467]];
        const seg = (c: number, r: number, prev?: number): Array<[number, number]> => {
            const t: Array<[number, number]> = [];
            if (prev !== undefined && prev !== r) {
                const px = XS[c - 1]![XS[c - 1]!.length - 1]!;
                const d = r > prev ? 1 : -1;
                for (let zz = band(prev) + d; zz !== band(r) + d; zz += d) t.push([px, zz]);
            }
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
        await q.step('lever', () => q.opLoc(q.locAt(LEVER.x, LEVER.z) ?? LEVER, 1), () => x() <= 2464, 15, 3);

        // 7. 4 orbs of light + well
        await pickup('orb 4', ID.orb4, 2416, 9698);
        await pickup('orb 2', ID.orb2, 2386, 9677);
        await pickup('orb 3', ID.orb3, 2385, 9685);
        await q.walk('to log trap', [{ x: 2383, z: 9669, tol: 1 }]);
        await q.step('orb 1', () => q.dialogOpen() ? q.converse([/yes, i'll give it a go/i], () => q.has(ID.orb1), 4) : q.opLoc(q.locAt(2382, 9668, /flat rock/i) ?? { id: 3339, x: 2382, z: 9668 }, 1), () => q.has(ID.orb1), 12, 5);
        await q.walk('to furnace', [{ x: 2454, z: 9683, tol: 2 }]);
        const FURNACE = { id: 3294, x: 2454, z: 9682 };
        for (const o of [ID.orb1, ID.orb2, ID.orb3, ID.orb4]) {
            await q.step(`furnace ${o}`, () => q.useOnLoc(o, q.findLoc((l: any) => l.id === FURNACE.id) ?? FURNACE), () => !q.has(o), 10, 3);
        }
        await q.walk('to well', [{ x: 2416, z: 9676, tol: 2 }]);
        await q.step('well', () => q.opLoc(q.findLoc((l: any) => l.id === 3264) ?? { id: 3264, x: 2416, z: 9674 }, 1), () => z() < 9665, 12, 3);

        // 8. Cells -> Unicorn -> Paladins
        await q.walk('to cell', [{ x: 2393, z: 9656, tol: 0 }]);
        await cross('cell lock', 2393, 9655, 3266, /pick|open/i, () => z() <= 9654);
        await q.step('mud', () => q.useOnLoc(ID.spade, q.findLoc((l: any) => l.id === 3216) ?? { id: 3216, x: 2393, z: 9650 }), () => z() <= 9647, 12, 3);
        await drop('spade', [ID.spade]);
        await q.walk('to ledge', [{ x: 2375, z: 9644, tol: 0 }]);
        await cross('ledge', 2374, 9644, 3238, /.*/, () => z() <= 9639, 20);
        await q.walk('to cage door 1', [{ x: 2379, z: 9619, tol: 0 }]);
        await cross('cage door 1', 2380, 9619, 3268, /pick|open/i, () => x() >= 2381);
        await q.walk('to cage door 2', [{ x: 2403, z: 9620, tol: 0 }]);
        await cross('cage door 2', 2404, 9620, 3268, /pick|open/i, () => x() >= 2404);
        await q.walk('to pipe', [{ x: 2419, z: 9605, tol: 0 }]);
        await cross('pipe', 2417, 9605, 3237, /.*/, () => x() <= 2413, 25);
        await q.walk('to cage', [{ x: 2397, z: 9606, tol: 1 }]);
        await q.step('railing', () => { const c = q.findLoc((l: any) => /^cage$/i.test(l.name) && l.z === 9605 && l.distance <= 5); return c ? q.opLoc(c, q.opIndex(c, /search/i)) : q.waitTicks(1); }, () => q.has(ID.railing), 10, 4);
        await q.walk('to boulder', [{ x: 2397, z: 9598, tol: 2 }]);
        await q.step('boulder', () => { const b = q.npc(/^boulder$/i); return b ? q.useOnNpc(ID.railing, b) : q.waitTicks(1); }, () => x() < 2385, 15, 3);
        await q.converse([], () => !q.dialogOpen(), 6);
        await q.walk('to smashed cage', [{ x: 2372, z: 9600, tol: 2 }]);
        await q.step('horn', () => q.opLoc(q.findLoc((l: any) => /smashed cage/i.test(l.name)) ?? { id: 3308, x: 2371, z: 9603 }, 1), () => q.has(ID.horn), 10, 3);
        await q.converse([], () => !q.dialogOpen(), 6);
        await q.walk('to tunnel 2', [{ x: 2375, z: 9610, tol: 1 }]);
        await q.step('tunnel 2', () => q.opLoc(q.findLoc((l: any) => (l.id === 3218 || l.id === 3219) && l.z === 9611 && l.x < 2380) ?? { id: 3219, x: 2375, z: 9611 }, 1), () => z() > 9660, 12, 3);

        // 9. Paladins
        await kill('sir jerro', /^sir jerro$/i, ID.badge1, { x: 2424, z: 9719 });
        await kill('sir carl', /^sir carl$/i, ID.badge2, { x: 2422, z: 9718 });
        await kill('sir harry', /^sir harry$/i, ID.badge3, { x: 2426, z: 9718 });
        await q.walk('to blood well', [{ x: 2375, z: 9719, tol: 2 }]);
        for (const o of [ID.horn, ID.badge1, ID.badge2, ID.badge3]) {
            await q.step(`well ${o}`, () => q.useOnLoc(o, q.findLoc((l: any) => l.id === 3305) ?? { id: 3305, x: 2373, z: 9718 }), () => !q.has(o), 10, 3);
        }
        await q.waitUntil(() => q.msgCount(/click from nearby/i) > 0, 5);
        await cross('skull door', 2368, 9717, 3220, /open/i, () => q.lvl() === 1, 15);

        // 10. Nilhoof
        await q.walk('to tunnel down', [{ x: 2150, z: 4547, tol: 2 }]);
        await cross('tunnel down', 2150, 4545, 3222, /descend/i, () => q.lvl() === 0, 15);
        await q.converse([], () => !q.dialogOpen(), 30);
        await q.talk('nilhoof', /^nilhoof$/i, [], () => q.msgCount(/gives you some food/i) > 0, { x: 2315, z: 9805 }, 60);

        // 11. Witch's cat -> Doll
        await cross('tunnel up', 2336, 9793, 3223, /ascend/i, () => q.lvl() === 1, 15);
        await bridge('bridge witch', 2156, 4582, 2159, 4582);
        await bridge('bridge cat', 2147, 4583, 2150, 4583);
        await q.step('cat', () => { const c = q.npc(/^witches cat$/i); return c ? q.s.direct({ type: 'interactNpc', npcIndex: c.index, optionIndex: 1, reason: 'SDK' }) : q.walk('to cat', [{ x: 2131, z: 4602, tol: 4 }]); }, () => q.has(ID.cat), 20, 4);
        await bridge('bridge cat back', 2147, 4583, 2146, 4583);
        await q.walk('to witch door', [{ x: 2159, z: 4566, tol: 1 }]);
        await q.step('cat on door', () => q.useOnLoc(ID.cat, q.findLoc((l: any) => l.id === 3270) ?? { id: 3270, x: 2158, z: 4566 }), () => !q.has(ID.cat), 15, 3);
        await q.waitUntil(() => q.msgCount(/witch takes the cat inside/i) > 0, 12);
        await q.walk('back to witch door', [{ x: 2158, z: 4566, tol: 0 }]);
        await cross('witch door', 2158, 4566, 3270, /open/i, () => x() <= 2157 && z() <= 4566, 12);
        await q.step('witch chest', () => q.dialogOpen() ? q.converse([], () => q.has(ID.doll), 3) : q.opLoc(q.findLoc((l: any) => l.id === 3272 || l.id === 3273) ?? { id: 3272, x: 2157, z: 4564 }, 1), () => q.has(ID.doll), 12, 4);
        await q.converse([], () => !q.dialogOpen(), 6);
        await drop('journal', [1494, 127, 145]);

        // 12. 3 Demons -> Shadow
        if (x() <= 2157 && z() <= 4566) await cross('witch door out', 2158, 4566, 3270, /open/i, () => x() >= 2158, 12);
        await q.dash('witch corridor', 2159, 4569, 0, 12);
        await bridge('bridge cat 2', 2147, 4583, 2150, 4583);
        await bridge('bridge west 1', 2127, 4592, 2130, 4592);
        await bridge('bridge west 2', 2123, 4582, 2123, 4585);
        await topUp(70);
        await pfm(true);
        try {
            await kill('othainian', /^othainian$/i, ID.amuletO, { x: 2123, z: 4562 });
        } finally {
            await pfm(false).catch(() => {});
        }
        await bridge('bridge west 2 back', 2123, 4582, 2123, 4581);
        await bridge('bridge west 1 back', 2127, 4592, 2127, 4591);
        await bridge('bridge demons', 2142, 4562, 2142, 4565);
        await topUp(70);
        await pfm(true);
        try {
            await kill('doomion', /^doomion$/i, ID.amuletD, { x: 2134, z: 4563 });
            await kill('holthion', /^holthion$/i, ID.amuletH, { x: 2133, z: 4556 });
        } finally {
            await pfm(false).catch(() => {});
        }
        await q.walk('to shadow chest', [{ x: 2136, z: 4577, tol: 1 }]);
        await q.step('shadow chest', () => q.opLoc(q.findLoc((l: any) => l.id === 3274) ?? { id: 3274, x: 2136, z: 4578 }, 1), () => q.has(ID.shadow), 12, 3);
        await q.step('shadow on doll', () => q.useOnItem(ID.shadow, ID.doll), () => !q.has(ID.shadow), 6, 3);

        // 13. Klank -> Brew + Ashes -> Kalrag
        if (z() < 4580 && x() < 2143) {
            await q.walk('to demons floor', [{ x: 2135, z: 4556, tol: 1 }]);
            await bridge('bridge demons out', 2142, 4562, 2142, 4561);
        }
        await q.walk('to bridge cat 3', [{ x: 2142, z: 4566, tol: 1 }, { x: 2142, z: 4582, tol: 1 }]);
        await bridge('bridge cat 3', 2147, 4583, 2146, 4583);
        await bridge('bridge witch back', 2156, 4582, 2155, 4582);
        await q.walk('to tunnel down 2', [{ x: 2150, z: 4547, tol: 2 }]);
        await cross('tunnel down 2', 2150, 4545, 3222, /descend/i, () => q.lvl() === 0, 15);
        await q.converse([], () => !q.dialogOpen(), 10);
        await q.talk('klank', /^klank$/i, [/what happened to them/i], () => q.has(ID.klankGauntlets), { x: 2323, z: 9803 }, 60);
        await q.walk('to brew hut', [{ x: 2325, z: 9801, tol: 0 }]);
        await q.openDoor('brew hut door', 2325, 9801);
        await q.walk('to barrel', [{ x: 2326, z: 9799, tol: 0 }]);
        await q.step('brew', () => q.useOnLoc(ID.bucket, q.findLoc((l: any) => l.id === 3344) ?? { id: 3344, x: 2327, z: 9799 }), () => q.has(ID.brew), 10, 3);
        await drop('bucket', [ID.bucket]);
        await q.walk('to tomb', [{ x: 2357, z: 9799, tol: 2 }]);
        const tomb = () => q.findLoc((l: any) => l.id === 3353 || l.id === 3354) ?? { id: 3353, x: 2356, z: 9800 };
        await q.step('pour brew', () => q.useOnLoc(ID.brew, tomb()), () => !q.has(ID.brew), 10, 3);
        await q.step('light tomb', () => q.useOnLoc(ID.tinderbox, tomb()), () => q.has(ID.ashes), 12, 3);
        await q.step('ashes on doll', () => q.useOnItem(ID.ashes, ID.doll), () => !q.has(ID.ashes), 15, 2);

        const b0 = q.msgCount(/smear the doll of iban/i);
        await topUp(70);
        await pfm(true);
        try {
            await kill('kalrag', /^kalrag$/i, undefined, { x: 2356, z: 9908 }, () => q.msgCount(/smear the doll of iban/i) > b0);
        } finally {
            await pfm(false).catch(() => {});
        }
        await q.waitUntil(() => q.msgCount(/smear the doll of iban/i) > b0, 8);
        await q.walk('to tunnel up 2', [{ x: 2305, z: 9915, tol: 1 }]);
        await cross('tunnel up 2', 2304, 9915, 3223, /ascend/i, () => q.lvl() === 1, 15);

        // 14. Dove
        await wield('gauntlets', ID.klankGauntlets);
        await bridge('bridge north', 2121, 4686, 2120, 4686);
        await q.walk('to dove cage', [{ x: 2133, z: 4701, tol: 1 }]);
        await q.step('dove', () => q.opLoc(q.findLoc((l: any) => l.id === 3351) ?? { id: 3351, x: 2134, z: 4702 }, 1), () => q.has(ID.dove), 12, 4);
        await q.step('dove on doll', () => q.useOnItem(ID.dove, ID.doll), () => !q.has(ID.dove), 6, 3);

        // 15. Temple + Iban
        await bridge('bridge temple 1', 2162, 4663, 2162, 4666);
        await bridge('bridge temple 2', 2161, 4654, 2161, 4657);
        await kill('disciple', /^iban disciple$/i, ID.robeOfZamorak, { x: 2155, z: 4648 });
        await pickup('robe bottom', ID.robeBottom);
        await drop('klanks gauntlets', [ID.klankGauntlets]);
        const preTempleEq = [...(q.st()?.equipment ?? [])];
        if (preTempleEq.length > 0) {
            await batchProcess5PerTick(q, preTempleEq, (w: any) =>
                q.s.direct({ type: 'useEquipmentItem', slot: w.slot, optionIndex: 1, reason: 'SDK 5/t temple unequip' }));
        }
        if ((q.st()?.equipment ?? []).length > 0) await q.fail('unequip before temple');
        await wield('robe top', ID.robeOfZamorak);
        await wield('robe bottom', ID.robeBottom);
        await topUp(75);
        await q.walk('to temple door', [{ x: 2145, z: 4647, tol: 1 }]);
        await cross('temple door', 2143, 4647, 3334, /open/i, () => x() <= 2142, 12);
        await q.step('doll on altar', () => q.useOnLoc(ID.doll, q.findLoc((l: any) => l.id === 3359) ?? { id: 3359, x: 2136, z: 4647 }), () => q.lvl() === 0, 6, 15);

        // 16. Koftik out -> King Lathas
        await q.talk('koftik out', /^koftik$/i, [], () => z() > 9700, { x: 2443, z: 9607 }, 60);
        await q.walk('to exit', [{ x: 2495, z: 9714, tol: 1 }]);
        await cross('exit', 2496, 9713, 3214, /.*/, () => z() < 4000, 12);
        await q.walk('to city doors 2', [{ x: 2556, z: 3300, tol: 1 }]);
        await q.step('city doors 2', () => { const d = q.findLoc((l: any) => /door/i.test(l.name) && l.x >= 2557 && l.x <= 2558 && l.z >= 3299 && l.z <= 3300); return d ? q.opLoc(d, q.opIndex(d, /open/i)) : q.waitTicks(1); }, () => x() >= 2559, 12, 4);
        await q.walk('to castle stairs', [{ x: 2572, z: 3295, tol: 1 }]);
        await q.climb('castle stairs up', () => q.findLoc((l: any) => l.id === 1722 && l.distance <= 12) ?? { id: 1722, x: 2571, z: 3295 }, /climb-up|^climb$|walk-up/i, () => q.lvl() === 1);
        await q.walk('to lathas door 2', [{ x: 2574, z: 3293, tol: 0 }]);
        await q.openDoor('lathas door 2', 2575, 3293);
        await q.talk('lathas 2', /^king lathas$/i, [], () => questDone, LATHAS, 120, true);
        await q.converse([], () => !q.dialogOpen(), 10);
    } finally {
        off();
    }
}

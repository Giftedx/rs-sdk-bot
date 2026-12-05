// Strict Ironman live run, quest sweep 5 (standalone script): its receipt passes at 57 quest points or more
// (stage-receipt.ts).

import { waitTicks } from '../../packages/core/src/ticks';
import { componentId } from '../../packages/core/src/logout';
import { openQuest, type Loc } from '../../scripts/generated/quest-lib';
import {
    bestAffordablePickaxeTier,
    bestOwnedPickaxeId,
    buyShopResilient,
    createOwnKillLootGuard,
    ensureBestPickaxe,
    fastKillAndLoot,
    fastMineRock,
    fastThieveKnight,
    installSafeProcessHooks,
    isPlayerTargetingNpc,
    PICKAXE_IDS,
    pickupSafeGroundItem,
    rechargePrayerOptimal,
    safeEndQuest,
    safeEscapeCombat,
    safeFailQuest,
    safeTeleWithStaff,
    walkWithWeave,
} from './live-safety';
import {
    attachTracker,
    closeBankChecked,
    depositAllExceptIds,
    itemId,
    logCheckpoint,
    openBankChecked,
    questStateOf,
    recordDiscrepancy,
    skillLvl,
    withdrawIds,
} from '../ironman-live-test/audit-helpers';

const SWEEP = 5;
const MAIN_NAME = process.argv[2]!;

const ID = {
    coins: itemId('coins'),
    axe: itemId('bronze_axe'),
    pickaxe: itemId('bronze_pickaxe'),
    spade: itemId('spade'),
    knife: itemId('knife'),
    hammer: itemId('hammer'),
    sword: itemId('bronze_sword'),
    staffAir: itemId('staff_of_air'),
    staffWater: itemId('staff_of_water'),
    staffFire: itemId('staff_of_fire'),
    ironChain: itemId('iron_chainbody'),
    medHelm: itemId('bronze_med_helm'),
    // Jewellery & moulds
    chisel: itemId('chisel'),
    ringMould: itemId('ring_mould'),
    necklaceMould: itemId('necklace_mould'),
    amuletMould: 1595,
    needle: 1733,
    thread: 1734,
    steelAxe: 1353,
    goldBar: 2357,
    goldOre: itemId('gold_ore'),
    uncutSapphire: itemId('uncut_sapphire'),
    sapphire: itemId('sapphire'),
    uncutEmerald: itemId('uncut_emerald'),
    emerald: itemId('emerald'),
    sapphireNecklace: itemId('sapphire_necklace'),
    sapphireRing: itemId('sapphire_ring'),
    emeraldRing: itemId('emerald_ring'),
    gamesNecklace: 3853, // Games necklace(8)
    ringDueling: 2552,   // Ring of dueling(8)
    ringRecoil: 2550,    // Ring of recoil
    goldRing: itemId('gold_ring'),
    shears: itemId('shears'),
    tinderbox: itemId('tinderbox'),
    pot: itemId('pot_empty'),
    grain: itemId('grain'),
    logs: itemId('logs'),
    ashes: itemId('ashes'),
    wool: itemId('wool'),
    ballWool: itemId('ball_of_wool'),
    onion: itemId('onion'),
    yellowDye: itemId('yellowdye'),
    plainWig: itemId('plainwig'),
    battlestaff: itemId('battlestaff'),
    // Runes
    air: itemId('airrune'),
    water: itemId('waterrune'),
    earth: itemId('earthrune'),
    fire: itemId('firerune'),
    chaos: itemId('chaosrune'),
    cosmic: itemId('cosmicrune'),
    nature: itemId('naturerune'),
    law: itemId('lawrune'),
    // Food & pots
    cake: 1891,
    cake23: 1893,
    cakeSlice: 1895,
    bread: itemId('bread'),
    bucket: itemId('bucket_empty'),
    bucketWater: itemId('bucket_water'),
    milk: itemId('bucket_milk'),
    potFlour: itemId('pot_flour'),
    pastryDough: itemId('pastry_dough'),
    pieDish: itemId('piedish'),
    pieShell: itemId('pie_shell'),
    rawRedPie: itemId('uncooked_redberry_pie'),
    redPie: 2325,
    redberries: itemId('redberries'),
    beer: 1917,
    sardine: itemId('raw_sardine'),
    doogle: itemId('doogleleaves'),
    seasonedSardine: 1552,
    kitten: 1554,
    // Quest items
    key1: 2399,
    key2: 2400,
    key3: 2401,
    silverlight: 2402,
    chestKey: 432,
    pirateMsg: 433,
    barcrawlCard: 455,
    mould: 4,
    notesCannon: 3,
    goblinMail: 288,
    orangeMail: 286,
    blueMail: 287,
    cabbage: 1965,
    ironOre: itemId('iron_ore'),
    ironBar: 2351,
    blurite: 668,
    portrait: 666,
    bluriteSword: 667,
    garlic: 1550,
    stake: 1549,
    blondWig: itemId('blondwig'),
    skinPaste: itemId('skinpaste'),
    pinkSkirt: itemId('pink_skirt'),
    rope: 954,
    princeKey: itemId('princeskey'),
    // Tourist Trap
    dShirt: 1833,
    dRobe: 1835,
    dBoots: 1837,
    sShirt: 1844,
    sRobe: 1845,
    sBoots: 1846,
    waterskin4: 1823,
    shantayPass: 1854,
    bronzeBar: itemId('bronze_bar'),
    feather: itemId('feather'),
    metalKey: 1839,
    bedKey: 1852,
    plans: 1850,
    dartTip: 1853,
    dart: 1849,
    pineapple: 1851,
    barrel: 1841,
    ana: 1842,
};

const DUEL_RINGS = [2552, 2554, 2556, 2558, 2560, 2562, 2564, 2566] as const;
const GAMES_NECKS = [3853, 3855, 3857, 3859, 3861, 3863, 3865, 3867] as const;

const q = await openQuest({
    name: MAIN_NAME,
    cap: 45000,
    eatAt: 28,
    food: [ID.cake, ID.cake23, ID.cakeSlice, ID.bread, 1901],
    reservedFood: { [ID.redPie]: 1, [ID.cabbage]: 1 },
    keepAlive: true,
    burst: true,
});
installSafeProcessHooks(() => [q.s], { watchAbortFlag: true });
const tracker = attachTracker(q);
const s5Guard = createOwnKillLootGuard();
q.s.onTick(() => s5Guard.observe(q.st(), q.T()));

try {
    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    const lvl = () => q.lvl();
    const closeDlg = async () => { if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 10); };
    const worn = (id: number) => (q.st()?.equipment ?? []).some((e: any) => e?.id === id);
    const heldOrWorn = (id: number) => q.has(id) || worn(id);
    const wear = async (id: number) => {
        if (worn(id)) return;
        const item = q.inv().find((i: any) => i.id === id);
        if (!item) throw new Error(`wear missing id=${id}`);
        const op = (item.optionsWithIndex ?? []).find((o: any) => /wear|wield/i.test(o.text))?.opIndex ?? 2;
        await q.step(`wear ${id}`, () => q.s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: op, reason: 'SDK' }), () => worn(id), 4, 3);
    };
    const remove = async (id: number) => {
        const e = (q.st()?.equipment ?? []).find((k: any) => k?.id === id);
        if (!e) return;
        await q.step(`remove ${id}`, () => q.s.direct({ type: 'useEquipmentItem', slot: e.slot, optionIndex: 1, reason: 'SDK' }), () => !worn(id), 4, 3);
    };
    const pfmOn = () => !!q.st()?.prayers?.activePrayers?.[14];
    const prayerPts = () => q.st()?.prayers?.prayerPoints ?? 0;
    const setPfm = async (on: boolean) => {
        if (pfmOn() === on || (on && prayerPts() <= 0)) return;
        await q.step(`pfm ${on ? 'on' : 'off'}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: 14, reason: 'SDK' }), () => pfmOn() === on, 4, 3);
    };
    const ground = (id: number): any => {
        const nowT = q.T();
        s5Guard.observe(q.st(), nowT);
        return s5Guard.findSafeLoot(q.st(), [id], nowT, { maxDistance: 20 });
    };
    const pickup = (label: string, id: number, ticks = 15, tries = 5) =>
        q.step(label, () => pickupSafeGroundItem(q, s5Guard, [id], { maxDistance: 20, timeoutTicks: 8 }), () => q.has(id), ticks, tries);
    const stairs = (sx: number, sz: number, re: RegExp) => () =>
        q.findLoc(l => Math.abs(l.x - sx) <= 1 && Math.abs(l.z - sz) <= 1 && (l.optionsWithIndex ?? []).some((o: any) => re.test(o.text)));
    const stampBarcrawl = async (label: string, npcRe: RegExp, pos: { x: number; z: number }) => {
        const signRe = /sign(s|ing)? (your|2) (barcrawl )?cards?|scrawls his signature|already (signed|drank|visited)/i;
        const buyRe = /^(you buy|the bartender|the barmaid)/i;
        const s0 = q.msgCount(signRe);
        const b0 = q.msgCount(buyRe);
        await q.talk(label, npcRe, [/alfred grimhand/i], () => q.msgCount(signRe) > s0 || q.msgCount(buyRe) > b0, pos, 40);
        await q.waitUntil(() => q.msgCount(signRe) > s0 || q.sawText(/already/i), 20);
        await closeDlg();
    };

    const FOOD_LIST = [ID.cake, ID.bread, 1901] as const;
    const foodCountTotal = () => FOOD_LIST.reduce((sum, id) => sum + q.cnt(id), 0);
    const withdrawFood = async (targetTotal: number) => {
        await openBankChecked(q);
        for (const id of FOOD_LIST) {
            const need = targetTotal - foodCountTotal();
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
    const availBank = (id: number) => q.st()?.bank?.items?.find((b: any) => b.id === id)?.count ?? 0;

    const LY_FENCE = { id: 2618, x: 3305, z: 3493 };
    const LY_LADDER = { id: 1747, x: 3310, z: 3509 };
    const CRATES = [{ x: 3305, z: 3500 }, { x: 3310, z: 3499 }, { x: 3307, z: 3507 }, { x: 3303, z: 3506 }, { x: 3298, z: 3514 }, { x: 3311, z: 3511 }];
    const blockLumberyardCrates = async () => {
        const lyPfm = await import('../../vendor/rs-sdk/sdk/pathfinding');
        const lyGrid = await import('../../vendor/rs-sdk/server/vendor/rsmod-pathfinder');
        lyPfm.initPathfinding();
        for (const k of CRATES) {
            lyPfm.isTileWalkable(0, k.x, k.z);
            let mask = 0;
            for (let bit = 0; bit < 32; bit++) if (lyGrid.isFlagged(k.x, k.z, 0, 1 << bit)) mask |= 1 << bit;
            lyGrid.__set(k.x, k.z, 0, mask | 2097152);
        }
    };
    const ensureOutsideLumberyard = async () => {
        await blockLumberyardCrates();
        if (lvl() === 1) {
            await q.climb('ly ladder down exit', () => q.findLoc(l => l.x === LY_LADDER.x && l.z === LY_LADDER.z && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))) ?? { ...LY_LADDER, id: 1746 }, /climb-down/i, () => lvl() === 0);
        }
        if (z() > 3506 && x() >= 3307) {
            await q.dash('ly dodge crate w', 3306, 3508, 0, 15);
        }
        if (z() > 3497) {
            await q.dash('ly clear crates s', 3306, 3497, 0, 25);
        }
        await q.dash('ly to fence', LY_FENCE.x, LY_FENCE.z + 1, 0, 20);
        await q.step('ly fence out', () => q.opLoc(q.locAt(LY_FENCE.x, LY_FENCE.z) ?? LY_FENCE, 1), () => z() < LY_FENCE.z, 8, 4);
        console.log(`LY exited yard at ${x()},${z()},${lvl()}`);
    };
    if (x() >= 3294 && x() <= 3330 && z() >= 3493 && z() <= 3518) {
        await ensureOutsideLumberyard();
    }

    const gertrudeReadyFinish = questStateOf(q, "Gertrude's Cat") === 'started'
        && !q.has(ID.sardine)
        && !q.has(ID.seasonedSardine)
        && !q.has(ID.milk)
        && !q.has(ID.kitten)
        && (q.has(ID.pirateMsg) || q.has(ID.stake));
    const alreadyDoneVarrockLeg1 = questStateOf(q, "Gertrude's Cat") === 'complete' || gertrudeReadyFinish;
    const pastGoblinDip = questStateOf(q, 'Demon Slayer') === 'complete'
        && questStateOf(q, "Gertrude's Cat") === 'complete'
        && questStateOf(q, "Pirate's Treasure") === 'complete'
        && questStateOf(q, 'Goblin Diplomacy') === 'complete';
    const pastKnightsSword = pastGoblinDip
        && questStateOf(q, "Black Knight's Fortress") === 'complete'
        && questStateOf(q, "The Knight's Sword") === 'complete';
    const insideBfk = () => lvl() === 1 && x() >= 3015 && x() <= 3035 && z() >= 3500 && z() <= 3522;
    const escapeBfkL1 = async () => {
        if (!insideBfk()) return;
        if (x() >= 3025 && z() <= 3509) {
            const s1 = { id: 2341, x: 3030, z: 3510 };
            await q.step('secret wall back', () => q.opLoc(q.locAt(s1.x, s1.z) ?? s1, 1), () => z() >= 3510, 12, 4);
        }
        await q.walk('to hall ladder top', [{ x: 3022, z: 3517, tol: 0 }]);
        await q.climb('hall ladder down', () => q.locAt(3022, 3518) ?? { id: 1749, x: 3022, z: 3518 }, /climb-down|^climb/i, () => lvl() === 0);
        await q.step('door2 out', () => q.opLoc(q.locAt(3020, 3515) ?? { id: 2338, x: 3020, z: 3515 }, 1), () => q.dialogOpen() || x() <= 3019, 12, 4);
        if (q.dialogOpen()) await q.converse([], () => x() <= 3019 && !q.dialogOpen(), 20);
        await q.step('door1 out', () => q.opLoc(q.locAt(3016, 3514) ?? { id: 2337, x: 3016, z: 3514 }, 1), () => z() <= 3513 || !q.shutAt(3016, 3514), 12, 4);
        if (z() > 3513) await q.dash('out of the gate', 3016, 3512, 1);
    };
    const startedEastOfWhiteWolf = x() >= 2850;

    // =========================================================================
    // 1. Milk 1x Bucket of milk + Top up Baker Food (16+) + Withdraw Tele Runes at East Ardougne South Bank BEFORE Varrock Tele!
    // =========================================================================
    if (!startedEastOfWhiteWolf) {
        if (!q.near(2655, 3283, 6)) await q.walk('to ardy south bank s5 start', [{ x: 2655, z: 3283, tol: 2 }]);
        await openBankChecked(q);
        await withdrawIds(q, [{ id: ID.bucket, amount: 1 }]);
        const totalBankFoods = FOOD_LIST.reduce((sum, id) => sum + availBank(id), 0);
        await closeBankChecked(q);
        if (totalBankFoods < 14) {
            await q.walk('to ardy baker restock s5', [{ x: 2654, z: 3311, tol: 2 }]);
            await buyShopResilient(q, /^baker$/i, [
                { id: ID.cake, nameOrRe: /^cake$/i, wantTotal: q.cnt(ID.cake) + 10, stackable: false },
                { id: ID.bread, nameOrRe: /^bread$/i, wantTotal: q.cnt(ID.bread) + 10, stackable: false },
                { id: 1901, nameOrRe: /^chocolate slice$/i, wantTotal: q.cnt(1901) + 10, stackable: false },
            ]);
        }
        await q.walk('to east ardy cow s5', [{ x: 2660, z: 3345, tol: 3 }]);
        await q.step('milk cow s5', () => {
            const c = q.npc(/^cow$/i);
            return c ? q.useOnNpc(ID.bucket, c) : q.waitTicks(1);
        }, () => q.has(ID.milk), 15, 5);
        await q.walk('to ardy south bank store milk', [{ x: 2655, z: 3283, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([ID.coins, ID.staffAir, ID.staffWater, ID.staffFire, ID.air, ID.fire, ID.water, ID.earth, ID.law, ID.nature, ID.chaos, ID.cosmic]));
        await withdrawIds(q, [
            ...(availBank(ID.staffAir) > 0 && !q.has(ID.staffAir) && !worn(ID.staffAir) ? [{ id: ID.staffAir, amount: 1 }] : []),
            ...(availBank(ID.staffWater) > 0 && !q.has(ID.staffWater) && !worn(ID.staffWater) ? [{ id: ID.staffWater, amount: 1 }] : []),
            ...(availBank(ID.staffFire) > 0 && !q.has(ID.staffFire) && !worn(ID.staffFire) ? [{ id: ID.staffFire, amount: 1 }] : []),
            ...(availBank(ID.law) > 0 ? [{ id: ID.law, amount: q.cnt(ID.law) + availBank(ID.law) }] : []),
            ...(availBank(ID.air) > 0 ? [{ id: ID.air, amount: q.cnt(ID.air) + availBank(ID.air) }] : []),
            ...(availBank(ID.fire) > 0 ? [{ id: ID.fire, amount: q.cnt(ID.fire) + availBank(ID.fire) }] : []),
            ...(availBank(ID.water) > 0 ? [{ id: ID.water, amount: q.cnt(ID.water) + availBank(ID.water) }] : []),
            ...(availBank(ID.earth) > 0 ? [{ id: ID.earth, amount: q.cnt(ID.earth) + availBank(ID.earth) }] : []),
            ...(availBank(ID.nature) > 0 ? [{ id: ID.nature, amount: q.cnt(ID.nature) + availBank(ID.nature) }] : []),
            ...(availBank(ID.cosmic) > 0 ? [{ id: ID.cosmic, amount: q.cnt(ID.cosmic) + availBank(ID.cosmic) }] : []),
        ]);
        await closeBankChecked(q);

        // Choose staff for Varrock Teleport (requires 1 Law + 3 Air + 1 Fire): prefer Staff of fire if Fire runes are 0 and Air >= 3!
        const hasAirStaffS5 = worn(ID.staffAir) || q.has(ID.staffAir);
        const hasFireStaffS5 = worn(ID.staffFire) || q.has(ID.staffFire);
        if (hasFireStaffS5 && q.cnt(ID.fire) === 0 && q.cnt(ID.air) >= 3) {
            await wear(ID.staffFire);
        } else if (hasAirStaffS5 && q.cnt(ID.fire) >= 1) {
            await wear(ID.staffAir);
        }

        // Pre-flight rune assertion before Sweep 5 Varrock Tele + Superheat + Enchant (Water runes can be bought at Aubury/Staff of water or walked for Falador!)
        const canVarrockTeleNow = q.cnt(ID.law) >= 1 && ((worn(ID.staffFire) && q.cnt(ID.air) >= 3) || (worn(ID.staffAir) && q.cnt(ID.fire) >= 1) || (q.cnt(ID.air) >= 3 && q.cnt(ID.fire) >= 1));
        if (!canVarrockTeleNow || (!hasAirStaffS5 && q.cnt(ID.air) < 3) || (!hasFireStaffS5 && q.cnt(ID.fire) < 5) || q.cnt(ID.law) < 8 || q.cnt(ID.cosmic) < 4 || q.cnt(ID.nature) < 2) {
            throw new Error(`Sweep 5 insufficient starting runes: staffAir=${hasAirStaffS5} staffFire=${hasFireStaffS5} air=${q.cnt(ID.air)} fire=${q.cnt(ID.fire)} water=${q.cnt(ID.water)} law=${q.cnt(ID.law)} cosmic=${q.cnt(ID.cosmic)} nature=${q.cnt(ID.nature)}`);
        }
    }

    const teleOrWalkFalador = async (label: string, fallbackWaypoints: Array<{ x: number; z: number; tol?: number }>) => {
        await safeTeleWithStaff(q, label, 'magic:falador_teleport', 2965, 3378, {
            onFallbackWalk: async () => {
                console.log(`WARN ${label}: skipping Falador Teleport (water=${q.cnt(ID.water)}, air=${q.cnt(ID.air)}, law=${q.cnt(ID.law)}), walking overland`);
                await escapeBfkL1();
                if (z() > 9000) {
                    await q.walk(`${label} ice ladder out`, [{ x: 3008, z: 9550, tol: 2 }]);
                    await q.climb(`${label} ice cellar up`, stairs(3008, 9550, /climb-up|climb up/i), /climb-up|climb up/i, () => z() < 4000);
                }
                await q.walk(`${label} walk`, [...fallbackWaypoints, { x: 2965, z: 3378, tol: 2 }]);
            },
        });
    };

    // =========================================================================
    // 2. [Leg 1] Varrock Tele -> Zaff Staves -> Aubury Water/Air/Fire/Earth Runes -> Superheat 2x Iron Bar BEFORE Barcrawl Stat Drains!
    // =========================================================================
    if (!pastGoblinDip) {
    if (!startedEastOfWhiteWolf) {
        await safeTeleWithStaff(q, 'varrock tele 1', 'magic:varrock_teleport', 3212, 3424);
    }

    if (gertrudeReadyFinish && questStateOf(q, "Gertrude's Cat") !== 'complete') {
        await q.walk('to gertrude resume finish', [{ x: 3151, z: 3410, tol: 2 }]);
        await q.openDoor('gertrude door resume end', 3150, 3412).catch(() => {});
        await q.talk('gertrude resume end', /^gertrude$/i, [], () => questStateOf(q, "Gertrude's Cat") === 'complete', { x: 3151, z: 3410 }, 60, true);
        await closeDlg();
        await q.openDoor('gertrude door resume out', 3150, 3412).catch(() => {});
    }

    // Buy missing Staff of air / Staff of fire / Staff of water in ONE Zaff visit (3203,3433)
    const needAirStaff = !worn(ID.staffAir) && !q.has(ID.staffAir);
    const needFireStaff = !worn(ID.staffFire) && !q.has(ID.staffFire);
    const needWaterStaff = !worn(ID.staffWater) && !q.has(ID.staffWater);
    const zaffBuys = [
        ...(needAirStaff ? [{ nameOrRe: 'Staff of air', id: ID.staffAir, wantTotal: 1, stackable: false }] : []),
        ...(needFireStaff ? [{ nameOrRe: 'Staff of fire', id: ID.staffFire, wantTotal: 1, stackable: false }] : []),
        ...(needWaterStaff ? [{ nameOrRe: 'Staff of water', id: ID.staffWater, wantTotal: 1, stackable: false }] : []),
    ];
    if (!alreadyDoneVarrockLeg1 && zaffBuys.length > 0) {
        await q.walk('to zaff', [{ x: 3203, z: 3433, tol: 2 }]);
        await buyShopResilient(q, /^zaff$/i, zaffBuys);
        if ((needAirStaff && !q.has(ID.staffAir) && !worn(ID.staffAir)) || (needFireStaff && !q.has(ID.staffFire) && !worn(ID.staffFire))) {
            throw new Error(`Zaff staves incomplete: air=${q.has(ID.staffAir) || worn(ID.staffAir)} fire=${q.has(ID.staffFire) || worn(ID.staffFire)}`);
        }
    }
    const hasAirStaffS5 = worn(ID.staffAir) || q.has(ID.staffAir);
    const hasWaterStaffS5 = worn(ID.staffWater) || q.has(ID.staffWater);
    const hasFireStaffS5 = worn(ID.staffFire) || q.has(ID.staffFire);
    if ((!hasWaterStaffS5 && q.cnt(ID.water) < 12) || (!hasAirStaffS5 && q.cnt(ID.air) < 25) || (!hasFireStaffS5 && q.cnt(ID.fire) < 15) || q.cnt(ID.earth) < 5) {
        await q.walk('to aubury s5 runes', [{ x: 3253, z: 3402, tol: 2 }]);
        await buyShopResilient(q, /^aubury$/i, [
            ...(!hasWaterStaffS5 ? [{ id: ID.water, wantTotal: 30, stackable: true }] : []),
            ...(!hasAirStaffS5 ? [{ id: ID.air, wantTotal: 60, stackable: true }] : []),
            ...(!hasFireStaffS5 ? [{ id: ID.fire, wantTotal: 25, stackable: true }] : []),
            { id: ID.earth, wantTotal: 15, stackable: true },
        ]);
    }

    // Varrock West Bank: withdraw Leg 1 Varrock gear + Superheat 2x Iron Ore cleanly BEFORE Blue Moon (#2 -5 Smithing) & Jolly Boar (#3 -5 Magic)!
    if (q.has(ID.pirateMsg)) {
        await q.step('read pirate msg prebank', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(ID.pirateMsg)!, optionIndex: 1, reason: 'SDK' }), () => q.sawText(/white knights/i) || !!(q.st() as any)?.interface?.isOpen, 6, 3);
        await q.s.direct({ type: 'closeModal', reason: 'SDK' }).catch(() => {});
    }
    await q.walk('to varrock west bank 1', [{ x: 3185, z: 3436, tol: 2 }]);
    await openBankChecked(q);
    await depositAllExceptIds(q, new Set([ID.coins, ID.air, ID.water, ID.earth, ID.fire, ID.law, ID.nature, ID.staffAir, ID.staffWater, ID.staffFire, ...(questStateOf(q, 'Demon Slayer') !== 'complete' ? [ID.silverlight] : [])]));
    const needBars = (q.cnt(ID.ironBar) + availBank(ID.ironBar)) < 2;
    const needDemonSlayer = questStateOf(q, 'Demon Slayer') !== 'complete';
    const hasSilverlightNowOrBank = worn(ID.silverlight) || q.has(ID.silverlight) || availBank(ID.silverlight) > 0;
    const needChest = questStateOf(q, "Pirate's Treasure") !== 'complete' && !q.has(ID.pirateMsg) && availBank(ID.pirateMsg) === 0 && (q.has(ID.chestKey) || availBank(ID.chestKey) > 0);
    const needGertrude = questStateOf(q, "Gertrude's Cat") !== 'complete';
    const needStake = questStateOf(q, 'Vampire Slayer') !== 'complete' && !q.has(ID.stake) && availBank(ID.stake) === 0;
    const targetBeers = needStake ? 4 : 3;
    const needBeers = questStateOf(q, 'Prince Ali Rescue') !== 'complete' && (q.cnt(ID.beer) + availBank(ID.beer)) < targetBeers;
    const needBarcrawlVarrock = !alreadyDoneVarrockLeg1;
    await withdrawIds(q, [
        ...(needBars ? [{ id: ID.ironOre, amount: 2 }] : []),
        ...(needDemonSlayer && !hasSilverlightNowOrBank ? [{ id: ID.key1, amount: 1 }, { id: ID.key2, amount: 1 }, { id: ID.key3, amount: 1 }] : []),
        ...(needDemonSlayer && !q.has(ID.silverlight) && !worn(ID.silverlight) && availBank(ID.silverlight) > 0 ? [{ id: ID.silverlight, amount: 1 }] : []),
        ...(needChest && !q.has(ID.chestKey) ? [{ id: ID.chestKey, amount: 1 }] : []),
        ...(needBarcrawlVarrock && availBank(ID.barcrawlCard) > 0 ? [{ id: ID.barcrawlCard, amount: 1 }] : []),
        ...(needGertrude && availBank(ID.sardine) > 0 ? [{ id: ID.sardine, amount: 1 }] : []),
        ...(needGertrude && availBank(ID.milk) > 0 ? [{ id: ID.milk, amount: 1 }] : []),
        ...(needBars && !worn(ID.staffFire) && !q.has(ID.staffFire) && availBank(ID.staffFire) > 0 ? [{ id: ID.staffFire, amount: 1 }] : []),
    ]);
    await withdrawFood(4);
    await closeBankChecked(q);

    if (needBars) {
        recordDiscrepancy(
            SWEEP,
            'Sweep 5 Varrock Barcrawl #2/#3 Smithing & Magic Drain Before Superheat (Guide L233-241)',
            'Guide L233-234 runs Blue Moon Barcrawl #2 (-5 Smithing: 15->10) and Jolly Boar #3 (-5 Magic) in Varrock before casting Superheat Iron (requires 15 Smithing & 43 Magic) in Falador',
            'bartender.rs2:52-56,129-132 drains Smithing 15->10 on Blue Moon Barcrawl and Magic -5 on Jolly Boar Barcrawl; buy Zaff Staff of fire and Superheat 2x Iron ore in Varrock BEFORE Barcrawl #2/#3',
            'bug',
            q.T(),
        );

        await wear(ID.staffFire);
        for (let i = 0; i < 6 && q.has(ID.ironOre); i++) {
            const ore = q.inv().find((it: any) => it.id === ID.ironOre);
            if (!ore) break;
            const c0 = q.cnt(ID.ironBar);
            await q.s.direct({ type: 'spellOnItem', slot: ore.slot, spellComponent: componentId('magic:superheat_item'), reason: 'SDK' });
            await q.waitUntil(() => q.cnt(ID.ironBar) > c0, 3);
        }
        if (q.cnt(ID.ironBar) < 2) throw new Error(`Failed superheating 2x Iron bar: have ${q.cnt(ID.ironBar)}`);
        await wear(ID.staffAir);
        // Deposit Staff of fire & 2x Iron bar until Falador leg (frees 2 slots!)
        await openBankChecked(q);
        for (const depId of [ID.ironBar, ID.staffFire]) {
            const it = q.inv().find((x: any) => x.id === depId);
            if (it) { await q.s.bot.depositItem(it, -1); await waitTicks(q.s, 1); }
        }
        await closeBankChecked(q);
    }

    // Sir Prysin (Silverlight) -> Reldo (Knight's Sword S2) -> Delrith (+3 QP)
    if (needDemonSlayer && !q.has(ID.silverlight) && !worn(ID.silverlight)) {
        await q.walk('to prysin s5', [{ x: 3207, z: 3472, tol: 1 }]);
        await q.openDoor('prysin door s5', 3206, 3472);
        await q.talk('prysin silverlight', /^sir prysin$/i, [], () => q.has(ID.silverlight), { x: 3204, z: 3473 }, 60);
        await q.openDoor('prysin door out s5', 3206, 3472);
    }

    if (questStateOf(q, "The Knight's Sword") === 'not started') {
        await q.walk('to reldo s5', [{ x: 3210, z: 3495, tol: 2 }]);
        await q.talk('reldo s5', /^reldo$/i, [/imcando dwarves/i], () => q.sawText(/really like redberry pie/i), { x: 3209, z: 3495 }, 60);
    }

    if (questStateOf(q, 'Demon Slayer') !== 'complete') {
        await q.walk('to delrith circle', [{ x: 3229, z: 3373, tol: 2 }]);
        await wear(ID.silverlight);
        await setPfm(true);
        for (let t = 0; t < 400 && (questStateOf(q, 'Demon Slayer') !== 'complete' || q.dialogOpen()); t++) {
            await q.guard('delrith');
            if (q.hp() <= Math.min(35, Math.max(4, skillLvl(q, 'Hitpoints') - 3))) {
                const ed = q.inv().find((x: any) => x.id === ID.bread || x.id === 1901 || x.id === ID.cake || x.id === ID.cake23 || x.id === ID.cakeSlice);
                if (ed) { await q.s.direct({ type: 'useInventoryItem', slot: ed.slot, optionIndex: 1, reason: 'SDK' }); await waitTicks(q.s, 3); continue; }
            }
            const d: any = q.s.sdk.getDialog();
            if (d?.isOpen) {
                if (pfmOn()) await setPfm(false);
                if (!d.isWaiting) {
                    const opts: any[] = d.options ?? [];
                    const opt = opts.find((o: any) => /carlem aber camerinthum purchai gabindo/i.test(o.text ?? ''));
                    const cont = opts.find((o: any) => /click here to continue/i.test(o.text ?? ''));
                    if (opt) {
                        await q.s.sdk.sendClickDialog(opt.index);
                    } else if (opts.length === 0 || cont) {
                        await q.s.sdk.sendClickDialog(cont ? cont.index : 0);
                    } else {
                        console.log(`WARN delrith unexpected options=${JSON.stringify(opts.map((o: any) => o.text))}`);
                    }
                }
                await waitTicks(q.s, 1);
                continue;
            }
            if (!pfmOn() && prayerPts() > 0) await setPfm(true);
            const n = (q.st()?.nearbyNpcs ?? []).find((m: any) => /^delrith$/i.test(m.name ?? '') && (m.optionsWithIndex ?? []).some((o: any) => /attack/i.test(o.text)));
            const engaged = n && isPlayerTargetingNpc(q.st(), n.index);
            if (n && !engaged) {
                await q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2, reason: 'SDK' });
            }
            await waitTicks(q.s, 1);
        }
        await setPfm(false);
        await closeDlg();
        if (questStateOf(q, 'Demon Slayer') !== 'complete') {
            throw new Error(`Demon Slayer did not complete at Delrith (state=${questStateOf(q, 'Demon Slayer')})`);
        }
        await wear(ID.staffAir);
    }

    // Blue Moon Inn: Pirate's Chest (3218,3396,1) + Barcrawl #2/10 (50 gp) + buy 3-4x Beer!
    if (needChest) {
        await q.walk('to blue moon stairs', [{ x: 3227, z: 3394, tol: 1 }]);
        await q.climb('blue moon up', stairs(3227, 3393, /climb-up/i), /climb-up/i, () => lvl() === 1);
        await q.walk('to hector door', [{ x: 3223, z: 3395, tol: 0 }]);
        await q.openDoor('hector door', 3222, 3395);
        await q.step('pirate chest', () => q.useOnLoc(ID.chestKey, q.locAt(3218, 3396) ?? { id: 2079, x: 3218, z: 3396 }), () => q.has(ID.pirateMsg), 10, 4);
        await closeDlg();
        await q.openDoor('hector door out', 3222, 3395);
        await q.climb('blue moon down', stairs(3227, 3393, /climb-down/i), /climb-down/i, () => lvl() === 0);
        await q.step('read pirate msg', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(ID.pirateMsg)!, optionIndex: 1, reason: 'SDK' }), () => q.sawText(/white knights/i) || !!(q.st() as any)?.interface?.isOpen, 6, 3);
        await q.s.direct({ type: 'closeModal', reason: 'SDK' });
    }

    if (needBarcrawlVarrock || needBeers) {
        await q.walk('to bluemoon bar', [{ x: 3226, z: 3399, tol: 2 }]);
        if (needBarcrawlVarrock) await stampBarcrawl('barcrawl 2 bluemoon', /^bartender$/i, { x: 3226, z: 3399 });
        if (needBeers) {
            for (let b = 0; b < 4 && q.cnt(ID.beer) < targetBeers; b++) {
                const b0 = q.cnt(ID.beer);
                await q.talk(`buy beer ${b}`, /^bartender$/i, [/glass of your finest ale/i], () => q.cnt(ID.beer) > b0, { x: 3226, z: 3399 }, 30);
            }
        }
    }

    // Recharge Prayer at nearest safe altar before Falador/BKF/Draynor!
    if (prayerPts() < skillLvl(q, 'Prayer')) {
        await rechargePrayerOptimal(q, { fallbackAltar: { id: 409, x: 3253, z: 3486, standX: 3253, standZ: 3487 } });
    }

    // Jolly Boar Inn: Dr Harlow Stake (give 1x Beer) + Barcrawl #3/10 (10 gp)
    if (needStake || needBarcrawlVarrock) {
        await q.walk('to jolly boar', [{ x: 3277, z: 3492, tol: 3 }]);
        if (needStake) {
            await q.talk('harlow 1', /^dr harlow$/i, [/morgan needs your help/i, /ok mate/i], () => q.has(ID.stake) || q.sawText(/buy ush a drink anyway/i), { x: 3277, z: 3492 }, 60);
            if (!q.has(ID.stake)) await q.talk('harlow 2', /^dr harlow$/i, [/ok mate/i], () => q.has(ID.stake), { x: 3277, z: 3492 }, 60);
        }
        if (needBarcrawlVarrock) await stampBarcrawl('barcrawl 3 jollyboar', /^bartender$/i, { x: 3277, z: 3488 });
    }

    // Gertrude's Cat Finish: Pick Doogle leaves (3151,3399) + Sardine -> Gertrude -> Shilop (+Wilough within 2 tiles!) -> Lumberyard (+1 QP, 54 Cooking!)
    if (questStateOf(q, "Gertrude's Cat") !== 'complete') {
        await q.walk('to doogle leaves', [{ x: 3151, z: 3399, tol: 2 }]);
        await pickup('pickup doogle', ID.doogle, 20, 4);
        await q.step('season sardine', () => q.useOnItem(ID.doogle, ID.sardine), () => q.has(ID.seasonedSardine), 6, 3);
        if (questStateOf(q, "Gertrude's Cat") === 'not started') {
            await q.walk('to gertrude s5', [{ x: 3151, z: 3410, tol: 2 }]);
            await q.openDoor('gertrude door s5', 3150, 3412).catch(() => {});
            await q.talk('gertrude 1 s5', /^gertrude$/i, [/i suppose i could/i], () => q.sawText(/shilop and wilough/i), { x: 3151, z: 3410 }, 60);
            await q.openDoor('gertrude door out s5', 3150, 3412).catch(() => {});
        }
        await q.walk('to shilop s5', [{ x: 3221, z: 3434, tol: 3 }]);
        for (let tries = 0; tries < 8 && !q.sawText(/broken fence/i); tries++) {
            await q.guard('shilop s5');
            const sh = q.npc(/^shilop$/i), wi = q.npc(/^wilough$/i);
            if (!sh || !wi || Math.max(Math.abs(sh.x - wi.x), Math.abs(sh.z - wi.z)) > 2) { await waitTicks(q.s, 1); tries--; continue; }
            const boy = sh.distance <= wi.distance ? sh : wi;
            await q.talkTo(boy);
            await q.waitUntil(() => q.dialogOpen(), 12);
            let shut = 0;
            await q.converse([/what will make you tell me/i, /okay then, i'll pay/i], () => { shut = q.dialogOpen() ? 0 : shut + 1; return (q.sawText(/broken fence/i) && shut >= 2) || shut >= 3; }, 80);
        }
        await q.walk('to ly fence', [{ x: LY_FENCE.x, z: LY_FENCE.z - 1, tol: 0 }]);
        await q.step('ly fence in', () => q.opLoc(q.locAt(LY_FENCE.x, LY_FENCE.z) ?? LY_FENCE, 1), () => z() >= LY_FENCE.z, 8, 4);
        await q.walk('to ly ladder', [{ x: LY_LADDER.x, z: LY_LADDER.z - 1, tol: 1 }]);
        await q.climb('ly ladder up 1', () => q.locAt(LY_LADDER.x, LY_LADDER.z) ?? LY_LADDER, /climb-up/i, () => lvl() === 1);
        const fluffs = () => q.npc(/^gertrudes cat$/i);
        await q.step('fluffs milk', () => { const c = fluffs(); return c ? q.useOnNpc(ID.milk, c) : q.waitTicks(1); }, () => !q.has(ID.milk), 12, 4);
        await q.step('fluffs sardine', () => { const c = fluffs(); return c ? q.useOnNpc(ID.seasonedSardine, c) : q.waitTicks(1); }, () => !q.has(ID.seasonedSardine), 12, 4);
        await q.climb('ly ladder down', () => q.findLoc(l => l.x === LY_LADDER.x && l.z === LY_LADDER.z && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))) ?? { ...LY_LADDER, id: 1746 }, /climb-down/i, () => lvl() === 0);
        await q.waitUntil(() => (q.st()?.nearbyNpcs ?? []).some((m: any) => /crate/i.test(m.name ?? '')), 8);
        // Block crate NPC tiles in pathfinding so walkTo doesn't route through crates (scripts/generated/quest-fluffs.ts:89-115)
        await blockLumberyardCrates();
        const lyPfm = await import('../../vendor/rs-sdk/sdk/pathfinding');
        const crateOrder = [...CRATES].sort((a, b) => q.cheb(a.x, a.z) - q.cheb(b.x, b.z));
        for (const k of crateOrder) {
            if (q.has(ID.kitten)) break;
            await q.guard('crates');
            const crateNpc = (q.st()?.nearbyNpcs ?? []).find((m: any) => m.x === k.x && m.z === k.z && /crate/i.test(m.name ?? ''));
            console.log(`CRATE try ${k.x},${k.z} at ${x()},${z()},${lvl()} npc=${!!crateNpc}`);
            if (!crateNpc) continue;
            for (const [dx, dz] of [[0, -1], [-1, 0], [1, 0], [0, 1]]) {
                if (q.cheb(k.x, k.z) <= 1) break;
                if (!lyPfm.isTileWalkable(0, k.x + dx!, k.z + dz!)) continue;
                const wr = await q.s.bot.walkTo(k.x + dx!, k.z + dz!, 0, { timeout: 10_000 });
                console.log(`CRATE walk ${k.x + dx!},${k.z + dz!} -> ${wr.success}:${wr.message} now=${x()},${z()}`);
            }
            const m0 = q.msgCount(/you find nothing/i);
            await q.s.direct({ type: 'interactNpc', npcIndex: crateNpc.index, optionIndex: crateNpc.optionsWithIndex?.[0]?.opIndex ?? 1, reason: 'SDK' });
            await q.waitUntil(() => q.has(ID.kitten) || q.msgCount(/you find nothing/i) > m0, 25);
            await closeDlg();
        }
        console.log(`CRATES done kitten=${q.has(ID.kitten)} at ${x()},${z()},${lvl()}`);
        if (!q.has(ID.kitten)) throw new Error('Kitten not found in lumberyard crates');
        if (x() <= 3308 && z() <= 3507) {
            await q.dash('ly clear 2', 3306, 3506, 0);
            await q.dash('ly north 2', 3306, 3508, 0);
        }
        console.log(`LY before ladder2 walk at ${x()},${z()},${lvl()}`);
        await q.dash('to ly ladder 2 dash', LY_LADDER.x, LY_LADDER.z - 1, 1, 20);
        if (Math.max(Math.abs(x() - LY_LADDER.x), Math.abs(z() - (LY_LADDER.z - 1))) > 1) {
            await q.walk('to ly ladder 2', [{ x: LY_LADDER.x, z: LY_LADDER.z - 1, tol: 1 }]);
        }
        console.log(`LY at ladder2=${x()},${z()},${lvl()}`);
        await q.climb('ly ladder up 2', () => q.locAt(LY_LADDER.x, LY_LADDER.z) ?? LY_LADDER, /climb-up/i, () => lvl() === 1);
        console.log(`LY climbed up2=${x()},${z()},${lvl()}`);
        await q.step('fluffs kitten', () => { const c = fluffs(); return c ? q.useOnNpc(ID.kitten, c) : q.waitTicks(1); }, () => !q.has(ID.kitten), 15, 4);
        await q.waitUntil(() => !q.has(ID.kitten), 10);
        await closeDlg();
        await q.climb('ly ladder down 2', () => q.findLoc(l => l.x === LY_LADDER.x && l.z === LY_LADDER.z && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))) ?? { ...LY_LADDER, id: 1746 }, /climb-down/i, () => lvl() === 0);
        await ensureOutsideLumberyard();
        await q.walk('to gertrude finish', [{ x: 3151, z: 3410, tol: 2 }]);
        await q.openDoor('gertrude door end', 3150, 3412).catch(() => {});
        await q.talk('gertrude end', /^gertrude$/i, [], () => questStateOf(q, "Gertrude's Cat") === 'complete', { x: 3151, z: 3410 }, 60, true);
        await closeDlg();
        await q.openDoor('gertrude door end out', 3150, 3412).catch(() => {});
    }

    // Bake Redberry pie NOW at 54 Cooking (0% burn!) -> Varrock West Bank withdraw Pot of flour, Pie dish, Redberries, Bucket
    if (questStateOf(q, "The Knight's Sword") !== 'complete' && !q.has(ID.redPie)) {
        await q.walk('to varrock west bank pie', [{ x: 3185, z: 3436, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([ID.coins, ID.air, ID.water, ID.earth, ID.fire, ID.law, ID.nature, ID.staffAir, ID.staffWater, ID.redPie]));
        if (availBank(ID.redPie) > 0) {
            await withdrawIds(q, [{ id: ID.redPie, amount: 1 }]);
            await closeBankChecked(q);
        } else {
            await withdrawIds(q, [
                { id: ID.potFlour, amount: 1 },
                { id: ID.pieDish, amount: 1 },
                { id: ID.redberries, amount: 1 },
                { id: ID.bucket, amount: 1 },
            ]);
            await closeBankChecked(q);

            await q.walk('to varrock fountain pie', [{ x: 3237, z: 3434, tol: 2 }]);
            await q.step('fill bucket pie', () => q.useOnLoc(ID.bucket, q.findLoc(l => l.id === 879 || /fountain/i.test(l.name ?? '')) ?? { id: 879, x: 3238, z: 3434 }), () => q.has(ID.bucketWater), 12, 4);
            await q.step('mix pastry', () => q.useOnItem(ID.potFlour, ID.bucketWater), () => q.dialogOpen() || q.has(ID.pastryDough), 8, 3);
            await q.converse([/pastry dough/i], () => q.has(ID.pastryDough) && !q.dialogOpen(), 15);
            await q.step('make pie shell', () => q.useOnItem(ID.pastryDough, ID.pieDish), () => q.has(ID.pieShell), 6, 3);
            await q.step('fill redberry pie', () => q.useOnItem(ID.redberries, ID.pieShell), () => q.has(ID.rawRedPie), 6, 3);
            await q.walk('to varrock cooking range', [{ x: 3237, z: 3409, tol: 2 }]);
            await q.step('bake redberry pie', () => q.useOnLoc(ID.rawRedPie, q.findLoc(l => /range/i.test(l.name ?? '')) ?? { id: 2728, x: 3237, z: 3409 }), () => q.has(ID.redPie), 15, 4);
            await closeDlg();
        }
    }

    // =========================================================================
    // 3. [Leg 2] Falador Tele -> Pirate's Dig -> Rising Sun Barcrawl #4 -> Nulodion -> Goblin Dip -> BKF -> Knight's Sword
    // =========================================================================
    await q.walk('to varrock west bank fally prep', [{ x: 3185, z: 3436, tol: 2 }]);
    await openBankChecked(q);
    await depositAllExceptIds(q, new Set([ID.coins, ID.air, ID.water, ID.earth, ID.fire, ID.law, ID.staffAir, ID.staffWater, ID.redPie, ...PICKAXE_IDS]));
    const leg2PickId = bestOwnedPickaxeId(q) ?? ID.pickaxe;
    await withdrawIds(q, [
        ...(availBank(ID.coins) > 0 && q.cnt(ID.coins) === 0 ? [{ id: ID.coins, amount: availBank(ID.coins) }] : []),
        { id: ID.spade, amount: 1 },
        { id: ID.barcrawlCard, amount: 1 },
        { id: ID.goblinMail, amount: 1 },
        { id: ID.orangeMail, amount: 1 },
        { id: ID.blueMail, amount: 1 },
        { id: ID.ironChain, amount: 1 },
        { id: ID.medHelm, amount: 1 },
        ...(heldOrWorn(leg2PickId) ? [] : [{ id: leg2PickId, amount: 1 }]),
        { id: ID.ironBar, amount: 2 },
    ]);
    await withdrawFood(4);
    await closeBankChecked(q);
    // Log Horvik discrepancy if Guide L229 asks to buy Iron chainbody for 210 gp when Sweep 3 already bought it at Wayne
    recordDiscrepancy(
        SWEEP,
        'Sweep 5 Redundant Horvik Iron Chainbody Purchase (Guide L229)',
        'Guide L229 lists buying Iron chainbody at Horvik (210 gp) during Sweep 5',
        'Sweep 3 already bought Iron chainbody at Wayne in Falador; withdraw it from bank instead of spending 210 gp twice',
        'route',
        q.T(),
    );

    await teleOrWalkFalador('falador tele 1', [{ x: 3051, z: 3420, tol: 3 }]);

    // Pirate's Dig in Falador Park (2999,3383) — PFM on + kill Gardener first (dig.rs2:7-8 blocks digging while Gardener within 10 tiles)!
    recordDiscrepancy(
        SWEEP,
        "Sweep 5 Pirate's Treasure Park Dig Blocked by Gardener (Guide L237)",
        'Guide L237 says dig Falador Park with Protect Melee vs Gardener',
        'quest_hunt dig.rs2:7-8 refuses digging while falador_gardener is within 10 tiles; must kill/clear Gardener first before using spade at (2999,3383)',
        'detail',
        q.T(),
    );
    await setPfm(true);
    await q.walk('to pirate dig', [{ x: 2999, z: 3383, tol: 0 }]);
    for (let i = 0; i < 12 && questStateOf(q, "Pirate's Treasure") !== 'complete'; i++) {
        await q.guard('pirate dig');
        const g = q.npc(/^gardener$/i);
        if (g && q.cheb(g.x, g.z) <= 11) {
            for (let k = 0; k < 15; k++) {
                await q.guard('pirate dig fight');
                const gNow = q.npc(/^gardener$/i);
                if (!gNow || q.cheb(gNow.x, gNow.z) > 11) break;
                const engaged = isPlayerTargetingNpc(q.st(), gNow.index);
                if (!engaged) await q.s.direct({ type: 'interactNpc', npcIndex: gNow.index, optionIndex: gNow.optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2, reason: 'SDK' });
                if (await q.waitUntil(() => { const m = q.npc(/^gardener$/i); return !m || q.cheb(m.x, m.z) > 11; }, 6)) break;
            }
            await q.waitUntil(() => !(q.pos() as any)?.combat?.inCombat, 20);
            if (x() !== 2999 || z() !== 3383) await q.dash('back to pirate X', 2999, 3383, 0);
        }
        await q.s.direct({ type: 'useInventoryItem', slot: q.slot(ID.spade)!, optionIndex: 1, reason: 'SDK' });
        await q.waitUntil(() => q.dialogOpen() || questStateOf(q, "Pirate's Treasure") === 'complete', 10);
    }
    await q.converse([], () => questStateOf(q, "Pirate's Treasure") === 'complete', 30);
    await closeDlg();
    await setPfm(false);

    // Bank Pirate's Chest loot + Squire Portrait + Nulodion notes smoothly later; first stamp Rising Sun Barcrawl #4/10 (70 gp)
    await q.walk('to rising sun', [{ x: 2957, z: 3370, tol: 2 }]);
    await stampBarcrawl('barcrawl 4 risingsun', /^barmaid$/i, { x: 2957, z: 3370 });

    // Grab 1x Cabbage at Falador South Cabbage Patch (3055,3290) before Goblin Village? No, Nulodion -> Goblin Village -> BKF -> Squire/Thurgo! Let's grab Nulodion first!
    await q.walk('to nulodion', [{ x: 3015, z: 3453, tol: 0 }]);
    await q.step('nulodion door', () => q.opLoc(q.findLoc(l => l.id === 3 || (/door/i.test(l.name ?? '') && l.x === 3015 && l.z === 3453)) ?? { id: 3, x: 3015, z: 3453 }, 1), () => x() < 3015, 10, 4);
    await q.talk('nulodion ammo', /^nulodion$/i, [], () => q.has(ID.notesCannon) && q.has(ID.mould), { x: 3011, z: 3453 }, 60);
    await q.step('nulodion door out', () => q.opLoc(q.findLoc(l => l.id === 3 || (/door/i.test(l.name ?? '') && l.x === 3015 && l.z === 3453)) ?? { id: 3, x: 3015, z: 3453 }, 1), () => x() >= 3015, 10, 4);

    // Zero-detour Nurmof upgrade via Dwarven Mine North Ladder `(3019,3451)` (4 tiles from Nulodion)
    if (q.cnt(ID.coins) >= 500) {
        const curPick = bestOwnedPickaxeId(q, { includeBank: false });
        const targetTier = bestAffordablePickaxeTier(skillLvl(q, 'Mining'), q.cnt(ID.coins));
        const rankIdx = (id: number | null) => (id ? PICKAXE_IDS.indexOf(id) : 99);
        if (targetTier && rankIdx(targetTier.id) < rankIdx(curPick)) {
            await ensureBestPickaxe(q, { preferNorthLadder: true, dropObsolete: true });
        }
    }

    // Goblin Diplomacy Finish (+5 QP, 32 Crafting, Gold bar)
    await q.walk('to wartface hut', [{ x: 2957, z: 3508, tol: 1 }]);
    await q.openDoor('goblin hut l', 2957, 3509);
    await q.openDoor('goblin hut r', 2958, 3509);
    const ww = /^general wartface$/i;
    await q.talk('wartface 1', ww, [/pick an armour colour/i], () => q.sawText(/bring us orange armour|orange might be good/i), { x: 2957, z: 3511 });
    await q.talk('wartface 2', ww, [], () => !q.has(ID.orangeMail), { x: 2957, z: 3511 });
    await q.talk('wartface 3', ww, [], () => !q.has(ID.blueMail), { x: 2957, z: 3511 });
    await q.talk('wartface 4', ww, [], () => questStateOf(q, 'Goblin Diplomacy') === 'complete', { x: 2957, z: 3511 }, 40, true);
    await closeDlg();
    }

    // Pick 1x regular Cabbage right outside Edgeville Monastery (3052,3494) directly beside Black Knights' Fortress (0-backtrack)!
    const insideBfkCauldron = lvl() === 1 && x() >= 3025 && x() <= 3034 && z() >= 3501 && z() <= 3510;
    if (questStateOf(q, "Black Knight's Fortress") !== 'complete' && !insideBfkCauldron) {
    await q.walk('to monastery cabbage patch', [{ x: 3052, z: 3494, tol: 3 }]);
    for (let i = 0; i < 20 && !q.has(ID.cabbage); i++) {
        const cab = q.findLoc(l => /^cabbage$/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /pick/i.test(o.text)));
        if (cab) { await q.opLoc(cab, q.opIndex(cab, /pick/i)); await q.waitUntil(() => q.has(ID.cabbage), 8); }
        else await waitTicks(q.s, 2);
    }

    // Black Knights' Fortress (Bronze med helm + Iron chainbody + PFM inside!)
    await wear(ID.ironChain);
    await wear(ID.medHelm);
    const BK = {
        door1: { id: 2337, x: 3016, z: 3514 },
        door2: { id: 2338, x: 3020, z: 3515 },
        secret0: { id: 2341, x: 3016, z: 3517 },
        ladder0: { id: 1750, x: 3015, z: 3519 },
        ladder1: { id: 1750, x: 3016, z: 3519 },
        top2w: { id: 1746, x: 3017, z: 3516 },
        ladder1w: { id: 1747, x: 3017, z: 3516 },
        top2n: { id: 1749, x: 3016, z: 3519 },
        top1w: { id: 1749, x: 3015, z: 3519 },
        ladder1b: { id: 1750, x: 3023, z: 3513 },
        top2e: { id: 1749, x: 3025, z: 3513 },
        ladder1e: { id: 1750, x: 3025, z: 3513 },
        top2c: { id: 1749, x: 3023, z: 3513 },
        door3: { id: 2339, x: 3025, z: 3511 },
        top1: { id: 1746, x: 3021, z: 3510 },
        ladder0b: { id: 1747, x: 3021, z: 3510 },
        hallLadder: { id: 1750, x: 3022, z: 3518 },
        grill: { id: 2342, x: 3025, z: 3507 },
        secret1: { id: 2341, x: 3030, z: 3510 },
        hole: { id: 2336, x: 3031, z: 3507 },
    };
    const bkClimb = (label: string, l: Loc, arrived: () => boolean) => q.climb(label, () => q.locAt(l.x, l.z) ?? l, /climb/i, arrived);
    await q.walk('to bk fortress', [{ x: 3016, z: 3512, tol: 1 }]);
    await setPfm(true);
    await q.step('bk door1', () => q.opLoc(BK.door1), () => z() >= 3515, 12, 4);
    await q.dash('bk secret0 tile', 3016, 3516, 0);
    await q.step('bk secret0 in', () => q.opLoc(BK.secret0), () => z() >= 3517, 12, 4);
    await bkClimb('bk ladder0 up', BK.ladder0, () => lvl() === 1);
    await bkClimb('bk ladder1 up', BK.ladder1, () => lvl() === 2);
    await bkClimb('bk top2w down', BK.top2w, () => lvl() === 1);
    await q.openDoor('bk l1 a', 3019, 3515);
    await q.openDoor('bk l1 b', 3021, 3515);
    await bkClimb('bk ladder1b up', BK.ladder1b, () => lvl() === 2);
    await bkClimb('bk top2e down', BK.top2e, () => lvl() === 1);
    await q.step('bk door3 w', () => q.opLoc(BK.door3), () => x() <= 3025 && z() <= 3511, 12, 4);
    await bkClimb('bk top1 down', BK.top1, () => lvl() === 0);
    await q.step('bk grill', () => q.opLoc(BK.grill), () => q.dialogOpen(), 20, 4);
    await q.converse([], () => q.sawText(/yes mithreth/i) && !q.dialogOpen(), 40);
    await bkClimb('bk grill up', BK.ladder0b, () => lvl() === 1);
    await q.step('bk door3 e', () => q.opLoc(BK.door3), () => x() >= 3026, 12, 4);
    await bkClimb('bk ladder1e up', BK.ladder1e, () => lvl() === 2);
    await bkClimb('bk top2c down', BK.top2c, () => lvl() === 1);
    await q.walk('bk to ladder1w', [{ x: 3016, z: 3516, tol: 0 }]);
    await bkClimb('bk ladder1w up', BK.ladder1w, () => lvl() === 2);
    await bkClimb('bk top2n down', BK.top2n, () => lvl() === 1);
    await bkClimb('bk top1w down', BK.top1w, () => lvl() === 0);
    await q.step('bk secret0 out', () => q.opLoc(BK.secret0), () => z() <= 3516, 12, 4);
    await q.step('bk door2', () => q.opLoc(BK.door2), () => q.dialogOpen() || x() >= 3020, 12, 4);
    await q.converse([/going in anyway/i], () => x() >= 3020 && !q.dialogOpen(), 20);
    await q.dash('bk hall ladder', 3022, 3517, 0);
    await bkClimb('bk hall up', BK.hallLadder, () => lvl() === 1);
    await q.walk('bk to secret1', [{ x: 3029, z: 3517, tol: 0 }, { x: 3030, z: 3516, tol: 0 }, { x: 3030, z: 3510, tol: 0 }]);
    await q.step('bk secret1 in', () => q.opLoc(BK.secret1), () => z() <= 3509, 12, 4);
    await q.step('bk cabbage', () => q.useOnLoc(ID.cabbage, BK.hole), () => q.msgCount(/lands in the cauldron/i) > 0 || q.sawText(/successfully sabotaged/i), 6, 4);
    await q.converse([], () => q.sawText(/successfully sabotaged/i) && !q.dialogOpen(), 30);
    }
    await setPfm(false);
    await remove(ID.ironChain);
    await remove(ID.medHelm);

    if (questStateOf(q, "Black Knight's Fortress") !== 'complete') {
        await teleOrWalkFalador('falador tele 2', [{ x: 3008, z: 3495, tol: 3 }, { x: 2982, z: 3440, tol: 3 }]);
        // Sir Amik finish (+3 QP, +2,500 gp) -> Squire & Vyvin Portrait -> Thurgo (Redberry pie + Blurite ore -> Blurite sword) -> Squire (+1 QP, 82 Smithing!)
        await q.walk('to fally castle stairs 0', [{ x: 2955, z: 3337, tol: 1 }]);
        await q.climb('fally L0->L1', stairs(2954, 3338, /climb-up/i), /climb-up/i, () => lvl() === 1);
        await q.walk('to fally L1', [{ x: 2959, z: 3338, tol: 1 }]);
        await q.climb('fally L1->L2', stairs(2960, 3338, /climb-up/i), /climb-up/i, () => lvl() === 2);
        await q.openDoor('amik door s5', 2959, 3334);
        await q.talk('amik 2', /^sir amik varze$/i, [], () => questStateOf(q, "Black Knight's Fortress") === 'complete', { x: 2960, z: 3336 }, 60, true);
        await closeDlg();
        await q.openDoor('amik door out s5', 2959, 3334);
        await q.walk('to fally stairs down 2', [{ x: 2959, z: 3338, tol: 1 }]);
        await q.climb('fally L2->L1', stairs(2960, 3338, /climb-down/i), /climb-down/i, () => lvl() === 1);
        await q.walk('to fally stairs down 1', [{ x: 2955, z: 3338, tol: 1 }]);
        await q.climb('fally L1->L0', stairs(2954, 3338, /climb-down/i), /climb-down/i, () => lvl() === 0);
    }

    // Knight's Sword: quest_squire.rs2:72-78 gates Squire portrait dialog on %squire=4 (Thurgo pie + sword FIRST!)
    if (!pastKnightsSword) {
    recordDiscrepancy(
        SWEEP,
        "Sweep 5 Knight's Sword Portrait Requires Thurgo First (Guide L241)",
        'Guide L241 grabs Vyvin Portrait before visiting Thurgo (single Thurgo trip)',
        'quest_squire.rs2:72-78 gates Squire portrait dialog on %squire=4 (Thurgo pie + sword); must visit Thurgo + mine Blurite first, Falador Tele -> Squire -> Portrait -> return to Thurgo (Blurite sword) -> Falador Tele -> Squire',
        'bug',
        q.T(),
    );
    // Conditional post-BKF fallback if pre-Sir-Amik GP was short of Adamant (`+2,500 gp` unlocks higher tier)
    {
        const curHeldPick = bestOwnedPickaxeId(q, { includeBank: false });
        const addyRank = PICKAXE_IDS.indexOf(1271);
        const curRank = curHeldPick ? PICKAXE_IDS.indexOf(curHeldPick) : 99;
        const postBkfTarget = bestAffordablePickaxeTier(skillLvl(q, 'Mining'), q.cnt(ID.coins));
        if (curRank > addyRank && postBkfTarget && PICKAXE_IDS.indexOf(postBkfTarget.id) < curRank) {
            await ensureBestPickaxe(q, { preferNorthLadder: true, dropObsolete: true });
        }
    }
    await q.walk('to thurgo 1', [{ x: 3007, z: 3320, tol: 3 }, { x: 3007, z: 3220, tol: 3 }, { x: 3002, z: 3160, tol: 3 }, { x: 3002, z: 3145, tol: 2 }]);
    await q.talk('thurgo pie', /^thurgo$/i, [/would you like (a|some) redberry pie/i], () => !q.has(ID.redPie) && q.sawText(/that was good pie/i), { x: 3001, z: 3144 }, 40);
    await q.talk('thurgo sword', /^thurgo$/i, [], () => q.sawText(/bring me a picture or something/i), { x: 3001, z: 3144 }, 40);
    await q.walk('to ice cellar', [{ x: 3008, z: 3151, tol: 1 }]);
    if (prayerPts() < 20) {
        await rechargePrayerOptimal(q, { fallbackAltar: { id: 2640, x: 3051, z: 3498, level: 1, standX: 3051, standZ: 3497 } });
        await q.walk('back to ice cellar', [{ x: 3008, z: 3151, tol: 1 }]);
    }
    await q.climb('ice cellar down', stairs(3008, 3150, /climb-down|climb down/i), /climb-down|climb down/i, () => z() > 9000);
    await setPfm(true);
    await q.walk('to blurite rock', [{ x: 3030, z: 9560, tol: 3 }, { x: 3050, z: 9566, tol: 2 }]);
    await fastMineRock(q, {
        label: 'blurite mine',
        rockFilter: l => l.id === 2110,
        oreId: ID.blurite,
        done: () => q.has(ID.blurite),
        maxTicks: 300,
        waitTicksPerSwing: 10,
    });
    await teleOrWalkFalador('falador tele 3', [{ x: 3007, z: 3220, tol: 3 }, { x: 3007, z: 3320, tol: 3 }]);
    await setPfm(false);

    // Squire (unlocks %squire=5) -> Vyvin's Portrait -> Thurgo (Portrait + Blurite + 2x Iron Bar -> Blurite Sword) -> Squire (+1 QP, 82 Smithing!)
    await q.walk('to squire 2', [{ x: 2977, z: 3342, tol: 2 }]);
    await q.talk('squire 2', /^squire$/i, [], () => q.sawText(/keeps it in a cupboard in his room/i), { x: 2977, z: 3342 }, 40);
    await q.walk('to tower ladder vyvin', [{ x: 2994, z: 3340, tol: 1 }]);
    await q.climb('tower ladder up vyvin', stairs(2994, 3341, /climb-up|climb up/i), /climb-up|climb up/i, () => lvl() === 1);
    await q.walk('to vyvin stairs', [{ x: 2985, z: 3337, tol: 1 }]);
    await q.climb('vyvin stairs up', stairs(2984, 3337, /climb-up|climb up|^climb$/i), /climb-up|climb up|^climb$/i, () => lvl() === 2);
    await q.openDoor('vyvin door', 2982, 3337);
    for (let i = 0; i < 200 && !q.has(ID.portrait); i++) {
        await q.guard('vyvin cupboard');
        if (q.dialogOpen()) { await closeDlg(); continue; }
        const v = q.npc(/^sir vyvin$/i);
        if (v && q.cheb(v.x, v.z) <= 2) { await waitTicks(q.s, 1); continue; }
        const c = q.findLoc(l => l.x === 2984 && l.z === 3336 && /cupboard/i.test(l.name ?? ''));
        if (!c) { await waitTicks(q.s, 1); continue; }
        const search = (c.optionsWithIndex ?? []).some((o: any) => /search/i.test(o.text));
        await q.opLoc(c, q.opIndex(c, search ? /search/i : /open/i));
        await q.waitUntil(() => q.has(ID.portrait) || q.dialogOpen(), 6);
    }
    await closeDlg();
    await q.openDoor('vyvin door out', 2982, 3337);
    await q.climb('vyvin stairs down', stairs(2984, 3337, /climb-down|climb down|^climb$/i), /climb-down|climb down|^climb$/i, () => lvl() === 1);
    await q.walk('to tower ladder down', [{ x: 2994, z: 3340, tol: 1 }]);
    await q.climb('tower ladder down vyvin', stairs(2994, 3341, /climb-down|climb down/i), /climb-down|climb down/i, () => lvl() === 0);

    await q.walk('to thurgo 2', [{ x: 3007, z: 3320, tol: 3 }, { x: 3007, z: 3220, tol: 3 }, { x: 3002, z: 3160, tol: 3 }, { x: 3002, z: 3145, tol: 2 }]);
    await q.talk('thurgo portrait', /^thurgo$/i, [], () => !q.has(ID.portrait), { x: 3001, z: 3144 }, 60);
    await q.talk('thurgo make sword', /^thurgo$/i, [], () => q.has(ID.bluriteSword), { x: 3001, z: 3144 }, 40);
    await teleOrWalkFalador('falador tele 4', [{ x: 3007, z: 3220, tol: 3 }, { x: 3007, z: 3320, tol: 3 }]);
    await q.walk('to squire 3', [{ x: 2978, z: 3342, tol: 2 }]);
    await q.talk('squire 3', /^squire$/i, [], () => questStateOf(q, "The Knight's Sword") === 'complete', { x: 2977, z: 3342 }, 40, true);
    await closeDlg();
    }

    // =========================================================================
    // 4. [Leg 3] Draynor Bank Swap -> Count Draynor (99 Attack!) -> Osman -> Prince Ali -> Jewellery Network -> Tourist Trap
    // =========================================================================
    if (questStateOf(q, 'Vampire Slayer') !== 'complete' && (!q.has(ID.garlic) || !q.has(ID.stake) || !q.has(ID.hammer) || (!q.has(ID.silverlight) && !worn(ID.silverlight)))) {
        await q.walk('to draynor bank leg 3', [{ x: 3092, z: 3243, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([ID.coins, ID.air, ID.water, ID.earth, ID.fire, ID.law, ID.cosmic, ID.staffAir, ID.staffWater, ID.beer, ID.goldBar]));
        await withdrawIds(q, [
            { id: ID.garlic, amount: 1 },
            { id: ID.stake, amount: 1 },
            { id: ID.hammer, amount: 1 },
            { id: ID.silverlight, amount: 1 },
        ]);
        await withdrawFood(4);
        await closeBankChecked(q);
    }

    // Recharge Prayer at Lumbridge Church Altar if low before Count Draynor
    const escapeManorEast = async () => {
        if (z() > 9000) {
            await q.climb('crypt stairs up', () => q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /up/i.test(o.text))), /up/i, () => z() < 9000);
        }
        if (x() >= 3113 && x() <= 3122 && z() >= 3354 && z() <= 3367) {
            await q.walk('manor exit east', [{ x: 3124, z: 3361, tol: 2 }]);
        }
    };
    if (questStateOf(q, 'Vampire Slayer') !== 'complete') {
        if (prayerPts() < 20) {
            await rechargePrayerOptimal(q, { fallbackAltar: { id: 409, x: 3243, z: 3205, standX: 3243, standZ: 3206 } });
        }
        // Count Draynor (+3 QP -> 99 Attack!)
        const inManorGround = () => lvl() === 0 && x() >= 3099 && x() <= 3122 && z() >= 3354 && z() <= 3375;
        if (!inManorGround() && z() < 9000) {
            await q.walk('to manor count approach', [{ x: 3108, z: 3348, tol: 2 }]);
            await q.dash('to manor doorstep', 3108, 3352, 1, 15);
            await q.step('manor door vampire', () => { const d = q.findLoc(l => (l.id === 134 || l.id === 135) && l.z === 3353); return d ? q.opLoc(d, 1) : q.waitTicks(1); }, () => z() >= 3354 && z() < 9000, 8, 4);
        }
        if (z() < 9000) {
            if (x() < 3113) {
                await q.openDoor('manor hall vampire', 3109, 3358);
                await q.dash('manor nw vampire', 3106, 3367, 0);
                await q.openDoor('manor corr vampire', 3106, 3368);
                await q.dash('manor ne vampire', 3114, 3370, 0);
            }
            await q.dash('manor east vampire', 3118, 3362, 1);
            await q.dash('to crypt stairs', 3115, 3356, 0);
            await q.climb('crypt stairs down', () => q.locAt(3115, 3357) ?? { id: 2616, x: 3115, z: 3357 }, /walk-down|climb-down|go-down/i, () => z() > 9000);
        }
        await wear(ID.silverlight);
        await setPfm(true);
        await q.step('coffin count', () => q.opLoc(q.locAt(3077, 9775) ?? { id: 2614, x: 3077, z: 9775 }, 1), () => !!q.npc(/^count draynor$/i), 10, 4);
        for (let t = 0; t < 200 && questStateOf(q, 'Vampire Slayer') !== 'complete'; t++) {
            await q.guard('count draynor');
            if (q.hp() <= Math.min(35, Math.max(4, skillLvl(q, 'Hitpoints') - 3))) {
                const ed = q.inv().find((x: any) => x.id === ID.bread || x.id === 1901 || x.id === ID.cake || x.id === ID.cake23 || x.id === ID.cakeSlice);
                if (ed) { await q.s.direct({ type: 'useInventoryItem', slot: ed.slot, optionIndex: 1, reason: 'SDK' }); await waitTicks(q.s, 3); continue; }
            }
            if (!pfmOn() && prayerPts() > 0) {
                await setPfm(true);
            }
            const n = q.npc(/^count draynor$/i);
            const engaged = n && isPlayerTargetingNpc(q.st(), n.index);
            if (n && q.has(ID.stake) && !engaged) await q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2, reason: 'SDK' });
            await waitTicks(q.s, 1);
        }
        await setPfm(false);
        if (questStateOf(q, 'Vampire Slayer') !== 'complete') {
            throw new Error(`Vampire Slayer did not complete at Count Draynor (state=${questStateOf(q, 'Vampire Slayer')})`);
        }
        await escapeManorEast();
    }

    const crossAlKharidToll = async () => {
        if (x() >= 3268) return;
        await q.walk('to al kharid toll', [{ x: 3267, z: 3227, tol: 1 }]);
        for (let i = 0; i < 4 && x() < 3268; i++) {
            await q.guard('toll gate');
            const g = q.findLoc(l => /gate/i.test(l.name ?? '') && l.x === 3268 && Math.abs(l.z - 3227) <= 1);
            if (!g) { await waitTicks(q.s, 1); continue; }
            await q.opLoc(g, q.opIndex(g, /open|pay/i));
            await q.converse([/^yes, ok/i], () => x() >= 3268, 30);
        }
        if (x() < 3268) throw new Error(`Al Kharid toll gate failed at ${x()},${z()}`);
    };

    const hasPrincePrepDone = questStateOf(q, 'Vampire Slayer') === 'complete'
        && q.has(ID.princeKey)
        && q.has(ID.blondWig)
        && q.has(ID.skinPaste)
        && q.has(ID.pinkSkirt)
        && q.has(ID.rope);

    if (questStateOf(q, 'Prince Ali Rescue') !== 'complete') {
    let recoveredAliReady = false;
    if (!hasPrincePrepDone) {
        await escapeManorEast();
        if (q.cheb(3092, 3243) > 8 && q.cheb(3269, 3167) > 8 && q.cheb(3253, 3420) > 8) {
            const nearestBank = z() >= 3320
                ? { x: 3253, z: 3420, tol: 2 }
                : x() >= 3260
                    ? { x: 3269, z: 3167, tol: 2 }
                    : { x: 3092, z: 3243, tol: 2 };
            await q.walk('to bank recovery check', [nearestBank]);
        }
        await openBankChecked(q);
        const hasAnywhere = (id: number) => worn(id) || q.has(id) || availBank(id) > 0;
        const hasAnyOf = (ids: readonly number[]) => ids.some(hasAnywhere);
        const needsRecovery = questStateOf(q, 'Vampire Slayer') === 'complete'
            && (q.cnt(ID.coins) + availBank(ID.coins) < 1500
                || !hasAnywhere(ID.silverlight)
                || !hasAnyOf(GAMES_NECKS)
                || !hasAnywhere(ID.blondWig)
                || !hasAnywhere(ID.skinPaste)
                || !hasAnywhere(ID.pinkSkirt)
                || !hasAnywhere(ID.rope));

        if (needsRecovery) {
            console.log(`RECOVERY post-jail start coins=${q.cnt(ID.coins) + availBank(ID.coins)} silverlight=${hasAnywhere(ID.silverlight)} gamesNeck=${hasAnyOf(GAMES_NECKS)} blondWig=${hasAnywhere(ID.blondWig)} skinPaste=${hasAnywhere(ID.skinPaste)} pinkSkirt=${hasAnywhere(ID.pinkSkirt)} rope=${hasAnywhere(ID.rope)}`);
            // R1: Fast 2-tick Coins at East Ardougne Knights (Thieving 99 -> ~4000 gp in ~90s)
            const totalCoins = q.cnt(ID.coins) + availBank(ID.coins);
            if (totalCoins < 4000) {
                await depositAllExceptIds(q, new Set([ID.coins, ID.staffWater, ...DUEL_RINGS]));
                const bankDuel = DUEL_RINGS.find(id => availBank(id) > 0);
                const bankCoins = availBank(ID.coins);
                const wList: Array<{ id: number; amount: number }> = [];
                if (bankCoins > 0) wList.push({ id: ID.coins, amount: bankCoins });
                if (!worn(ID.staffWater) && !q.has(ID.staffWater) && availBank(ID.staffWater) > 0) wList.push({ id: ID.staffWater, amount: 1 });
                if (!DUEL_RINGS.some(id => q.has(id)) && bankDuel) wList.push({ id: bankDuel, amount: 1 });
                if (q.cnt(ID.law) < 2 && availBank(ID.law) >= 2 - q.cnt(ID.law)) wList.push({ id: ID.law, amount: 2 - q.cnt(ID.law) });
                if (wList.length > 0) await withdrawIds(q, wList);
                await withdrawFood(4);
                await closeBankChecked(q);
                if (q.has(ID.staffWater) && !worn(ID.staffWater)) await wear(ID.staffWater);
                await safeTeleWithStaff(q, 'ardy tele recovery', 'magic:ardougne_teleport', 2661, 3301);
                await q.walk('to ardy knights coins', [{ x: 2660, z: 3308, tol: 2 }]);
                await fastThieveKnight(q, {
                    targetGp: 4000,
                    knightArea: { x: 2660, z: 3308 },
                    foodIds: [...FOOD_LIST],
                    eatAt: 45,
                    onNeedFood: async () => false,
                    maxTicks: 900,
                });
                if (q.cnt(ID.coins) < 3000) throw new Error(`Recovery coins short at Knights: ${q.cnt(ID.coins)}`);
                const heldRing = DUEL_RINGS.find(id => q.has(id));
                if (heldRing) {
                    await q.step('duel ring arena rec', async () => {
                        const it = q.inv().find((i: any) => DUEL_RINGS.includes(i.id as any));
                        if (!it) throw new Error('Lost Ring of dueling');
                        const rub = (it.optionsWithIndex ?? []).find((o: any) => /rub/i.test(o.text))?.opIndex ?? 4;
                        await q.s.direct({ type: 'useInventoryItem', slot: it.slot, optionIndex: rub, reason: 'SDK' });
                        await q.waitUntil(() => q.dialogOpen() || x() >= 3290, 8);
                        if (q.dialogOpen()) await q.converse([/duel arena/i], () => x() >= 3290 && !q.dialogOpen(), 12);
                    }, () => x() >= 3290, 15, 3);
                    await closeDlg();
                } else {
                    await q.walk('walk ak recovery', [{ x: 3269, z: 3167, tol: 2 }]);
                }
            }

            // R2: Al Kharid Bank -> Spare Gold Bar (preserve 1 in bank for S7 Watch Tower!) -> Games necklace(8) + Ring mould
            const needPasteToolsHere = !hasAnywhere(ID.skinPaste) && !(q.has(ID.axe) && q.has(ID.tinderbox) && q.has(ID.pot) && q.has(ID.bucket));
            const needWigToolsHere = !hasAnywhere(ID.blondWig) && !q.has(ID.shears);
            if (!hasAnyOf(GAMES_NECKS) || needPasteToolsHere || needWigToolsHere) {
                if (x() < 3268 && q.cheb(3269, 3167) > 30) {
                    await crossAlKharidToll();
                }
                await q.walk('to al kharid bank rec', [{ x: 3269, z: 3167, tol: 2 }]);
                await openBankChecked(q);
                await depositAllExceptIds(q, new Set([ID.coins, ID.staffWater, ID.silverlight, ...GAMES_NECKS, ...DUEL_RINGS]));
                if (availBank(ID.coins) > 0) await withdrawIds(q, [{ id: ID.coins, amount: availBank(ID.coins) }]);
            }

            if (!hasAnyOf(GAMES_NECKS)) {
                if (q.cnt(ID.goldBar) + availBank(ID.goldBar) < 2) {
                    const pickW: Array<{ id: number; amount: number }> = [];
                    const recPick = bestOwnedPickaxeId(q) ?? ID.pickaxe;
                    if (!heldOrWorn(recPick) && availBank(recPick) > 0) pickW.push({ id: recPick, amount: 1 });
                    if (!worn(ID.staffFire) && !q.has(ID.staffFire) && availBank(ID.staffFire) > 0) pickW.push({ id: ID.staffFire, amount: 1 });
                    if (availBank(ID.nature) > 0 && q.cnt(ID.nature) < 2) pickW.push({ id: ID.nature, amount: Math.min(3, availBank(ID.nature)) });
                    if (pickW.length > 0) await withdrawIds(q, pickW);
                    await closeBankChecked(q);
                    if (q.has(ID.staffFire)) await wear(ID.staffFire);
                    await q.walk('to ak chasm gold rocks', [{ x: 3299, z: 3279, tol: 2 }, { x: 3295, z: 3287, tol: 2 }]);
                    const shComp = componentId('magic:superheat_item');
                    for (let t = 0; t < 160 && !q.has(ID.goldBar); t++) {
                        await q.guard('mine gold ore rec');
                        if (q.has(ID.goldOre)) {
                            if (q.cnt(ID.nature) >= 1 && (worn(ID.staffFire) || q.cnt(ID.fire) >= 4)) {
                                await q.s.direct({ type: 'spellOnItem', slot: q.slot(ID.goldOre)!, spellComponent: shComp, reason: 'SDK' });
                                await q.waitUntil(() => !q.has(ID.goldOre), 6);
                                if (q.has(ID.goldBar)) break;
                            } else {
                                break;
                            }
                        }
                        const rock = q.findLoc(l => (l.id === 2098 || l.id === 2099) && Math.abs(l.x - 3294) <= 4 && Math.abs(l.z - 3287) <= 4);
                        if (rock) {
                            await q.s.direct({ type: 'interactLoc', x: rock.x, z: rock.z, locId: rock.id, optionIndex: 1, reason: 'SDK fast gold rock' });
                            await q.waitUntil(() => q.has(ID.goldOre), 15);
                        } else {
                            await waitTicks(q.s, 1);
                        }
                    }
                    if (q.has(ID.goldOre) && !q.has(ID.goldBar)) {
                        await q.walk('to ak furnace gold rec', [{ x: 3276, z: 3186, tol: 2 }]);
                        const f = q.findLoc(l => /furnace/i.test(l.name ?? '')) ?? { id: 11666, x: 3274, z: 3186 };
                        await q.step('smelt gold ore rec', () => q.useOnLoc(ID.goldOre, f), () => q.has(ID.goldBar), 15, 4);
                    }
                    if (!q.has(ID.goldBar)) throw new Error('Failed to mine/smelt spare Gold bar for Games necklace');
                    await q.walk('to ak bank post gold', [{ x: 3269, z: 3167, tol: 2 }]);
                    await openBankChecked(q);
                    if (worn(ID.staffFire)) {
                        const eqF = (q.st()?.equipment ?? []).find((e: any) => e?.id === ID.staffFire);
                        if (eqF) { await q.s.direct({ type: 'useEquipmentItem', slot: eqF.slot, optionIndex: 1, reason: 'SDK' }); await waitTicks(q.s, 1); }
                    }
                    await depositAllExceptIds(q, new Set([ID.coins, ID.goldBar, ...DUEL_RINGS]));
                }
                const jNeed: Array<{ id: number; amount: number }> = [];
                if (!q.has(ID.goldBar) && availBank(ID.goldBar) > 0) jNeed.push({ id: ID.goldBar, amount: 1 });
                if (q.cnt(ID.cosmic) < 2 && availBank(ID.cosmic) > 0) jNeed.push({ id: ID.cosmic, amount: Math.min(2, availBank(ID.cosmic)) });
                if (!q.has(ID.necklaceMould) && availBank(ID.necklaceMould) > 0) jNeed.push({ id: ID.necklaceMould, amount: 1 });
                if (!q.has(ID.chisel) && availBank(ID.chisel) > 0) jNeed.push({ id: ID.chisel, amount: 1 });
                if (!worn(ID.staffWater) && !q.has(ID.staffWater) && availBank(ID.staffWater) > 0) jNeed.push({ id: ID.staffWater, amount: 1 });
                if (jNeed.length > 0) await withdrawIds(q, jNeed);
                await closeBankChecked(q);

                const dommikNeed: Array<{ nameOrRe: string | RegExp; id: number; wantTotal: number }> = [];
                if (!q.has(ID.necklaceMould)) dommikNeed.push({ nameOrRe: 'Necklace mould', id: ID.necklaceMould, wantTotal: 1 });
                if (!hasAnywhere(ID.ringMould)) dommikNeed.push({ nameOrRe: 'Ring mould', id: ID.ringMould, wantTotal: 1 });
                if (!q.has(ID.chisel)) dommikNeed.push({ nameOrRe: 'Chisel', id: ID.chisel, wantTotal: 1 });
                if (dommikNeed.length > 0) {
                    await q.walk('to dommik rec', [{ x: 3322, z: 3194, tol: 2 }]);
                    await buyShopResilient(q, /^dommik$/i, dommikNeed);
                }
                await q.walk('to gem trader rec', [{ x: 3288, z: 3212, tol: 2 }]);
                await buyShopResilient(q, /^gem trader$/i, [
                    { nameOrRe: /^sapphire$/i, id: ID.sapphire, wantTotal: 1, stackable: false },
                ]);
                if (!q.has(ID.sapphire)) {
                    await buyShopResilient(q, /^gem trader$/i, [
                        { nameOrRe: /^uncut sapphire$/i, id: ID.uncutSapphire, wantTotal: 1, stackable: false },
                    ]);
                }
                if (!q.has(ID.sapphire) && !q.has(ID.uncutSapphire)) {
                    // Fallback: East Ardougne Gem Merchant / Gem Stall (Thieving 75+, guarantees Uncut sapphire in seconds)
                    await q.walk('to ak bank law sapphire rec', [{ x: 3269, z: 3167, tol: 2 }]);
                    await openBankChecked(q);
                    if (q.cnt(ID.law) < 2 && availBank(ID.law) >= 2 - q.cnt(ID.law)) {
                        await withdrawIds(q, [{ id: ID.law, amount: 2 - q.cnt(ID.law) }]);
                    }
                    await closeBankChecked(q);
                    await safeTeleWithStaff(q, 'ardy tele gem rec', 'magic:ardougne_teleport', 2661, 3301);
                    await q.walk('to ardy gem stall rec', [{ x: 2669, z: 3303, tol: 2 }]);
                    await buyShopResilient(q, /gem merchant/i, [
                        { nameOrRe: /^sapphire$/i, id: ID.sapphire, wantTotal: 1, stackable: false },
                    ]);
                    if (!q.has(ID.sapphire) && !q.has(ID.uncutSapphire)) {
                        await setPfm(true);
                        for (let stT = 0; stT < 120 && !q.has(ID.uncutSapphire); stT++) {
                            await q.guard('steal gem stall rec');
                            if (!pfmOn() && prayerPts() > 0) await setPfm(true);
                            const stall = q.findLoc(l => /gem stall/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /steal/i.test(o.text)));
                            if (stall) {
                                await q.opLoc(stall, q.opIndex(stall, /steal/i));
                                await q.waitUntil(() => q.has(ID.uncutSapphire), 6);
                            } else {
                                await waitTicks(q.s, 3);
                            }
                        }
                        await setPfm(false);
                    }
                    const retRing = DUEL_RINGS.find(id => q.has(id));
                    if (retRing) {
                        await q.step('duel ring post gem rec', async () => {
                            const it = q.inv().find((i: any) => DUEL_RINGS.includes(i.id as any));
                            if (!it) throw new Error('Lost Ring of dueling');
                            const rub = (it.optionsWithIndex ?? []).find((o: any) => /rub/i.test(o.text))?.opIndex ?? 4;
                            await q.s.direct({ type: 'useInventoryItem', slot: it.slot, optionIndex: rub, reason: 'SDK' });
                            await q.waitUntil(() => q.dialogOpen() || x() >= 3290, 8);
                            if (q.dialogOpen()) await q.converse([/duel arena/i], () => x() >= 3290 && !q.dialogOpen(), 12);
                        }, () => x() >= 3290, 15, 3);
                        await closeDlg();
                    } else {
                        await safeTeleWithStaff(q, 'lumby tele post gem rec', 'magic:lumbridge_teleport', 3222, 3218);
                        await crossAlKharidToll();
                    }
                }
                if (q.has(ID.uncutSapphire) && !q.has(ID.sapphire)) {
                    await q.step('cut sapphire rec', () => q.useOnItem(ID.chisel, ID.uncutSapphire), () => q.has(ID.sapphire), 8, 3);
                }
                if (!q.has(ID.sapphire)) throw new Error('Failed acquiring Sapphire for Games necklace recovery');
                await q.walk('to ak furnace games neck rec', [{ x: 3276, z: 3186, tol: 2 }]);
                const fLoc = q.findLoc(l => /furnace/i.test(l.name ?? '')) ?? { id: 11666, x: 3274, z: 3186 };
                await q.step('craft sapph neck rec', async () => {
                    await q.useOnLoc(ID.goldBar, fLoc);
                    await q.waitUntil(() => q.cheb(fLoc.x, fLoc.z) <= 3, 15);
                    await waitTicks(q.s, 2);
                    return q.s.direct({ type: 'clickComponentWithOption', componentId: 4239, optionIndex: 1, slot: 1, reason: 'SDK' });
                }, () => q.has(ID.sapphireNecklace), 12, 4);
                await q.s.direct({ type: 'closeModal', reason: 'SDK' }).catch(() => {});
                if (!worn(ID.staffWater) && q.has(ID.staffWater)) await wear(ID.staffWater);
                await q.step('enchant games neck rec', () => {
                    const sn = q.inv().find((i: any) => i.id === ID.sapphireNecklace);
                    return sn ? q.s.direct({ type: 'spellOnItem', slot: sn.slot, spellComponent: componentId('magic:enchant_lvl1'), reason: 'SDK' }) : q.waitTicks(1);
                }, () => q.has(ID.gamesNecklace), 10, 4);
                await waitTicks(q.s, 2);
                await q.walk('to ak bank post games neck rec', [{ x: 3269, z: 3167, tol: 2 }]);
                await openBankChecked(q);
            }

            // Prepare tools from Bank for R3/R4 Varrock + Lumbridge recovery
            if (worn(ID.staffWater)) {
                const eqW = (q.st()?.equipment ?? []).find((e: any) => e?.id === ID.staffWater);
                if (eqW) { await q.s.direct({ type: 'useEquipmentItem', slot: eqW.slot, optionIndex: 1, reason: 'SDK' }); await waitTicks(q.s, 1); }
            }
            const needPasteNow = !hasAnywhere(ID.skinPaste);
            const needWigNow = !hasAnywhere(ID.blondWig);
            const needSkirtNow = !hasAnywhere(ID.pinkSkirt);
            const needRopeNow = !hasAnywhere(ID.rope);
            const needSilverNow = !hasAnywhere(ID.silverlight);
            if (!q.st()?.bank?.isOpen && (!hasAnyOf(GAMES_NECKS) || needPasteToolsHere || needWigToolsHere)) {
                await openBankChecked(q);
            }
            if (q.st()?.bank?.isOpen) {
                await depositAllExceptIds(q, new Set([
                    ID.coins, ID.silverlight, ID.pinkSkirt, ID.skinPaste, ID.blondWig, ID.rope, ID.princeKey,
                    ID.axe, ID.tinderbox, ID.pot, ID.bucket, ID.bucketWater, ID.potFlour, ID.ashes, ID.redberries,
                    ID.shears, ID.cake, ID.bread, 1901, ID.air, ID.water, ID.fire,
                ]));
                const toolList: Array<{ id: number; amount: number }> = [];
                if (availBank(ID.air) > 0) toolList.push({ id: ID.air, amount: availBank(ID.air) });
                if (availBank(ID.water) > 0) toolList.push({ id: ID.water, amount: availBank(ID.water) });
                if (availBank(ID.fire) > 0) toolList.push({ id: ID.fire, amount: availBank(ID.fire) });
                if (needPasteNow) {
                    if (!q.has(ID.axe) && availBank(ID.axe) > 0) toolList.push({ id: ID.axe, amount: 1 });
                    if (!q.has(ID.tinderbox) && availBank(ID.tinderbox) > 0) toolList.push({ id: ID.tinderbox, amount: 1 });
                    if (!q.has(ID.pot) && !q.has(ID.potFlour) && availBank(ID.pot) > 0) toolList.push({ id: ID.pot, amount: 1 });
                    if (!q.has(ID.bucket) && !q.has(ID.bucketWater) && availBank(ID.bucket) > 0) toolList.push({ id: ID.bucket, amount: 1 });
                }
                if (needWigNow && !q.has(ID.shears) && availBank(ID.shears) > 0) toolList.push({ id: ID.shears, amount: 1 });
                if (availBank(ID.silverlight) > 0 && !q.has(ID.silverlight) && !worn(ID.silverlight)) toolList.push({ id: ID.silverlight, amount: 1 });
                if (availBank(ID.blondWig) > 0 && !q.has(ID.blondWig)) toolList.push({ id: ID.blondWig, amount: 1 });
                if (availBank(ID.skinPaste) > 0 && !q.has(ID.skinPaste)) toolList.push({ id: ID.skinPaste, amount: 1 });
                if (availBank(ID.pinkSkirt) > 0 && !q.has(ID.pinkSkirt)) toolList.push({ id: ID.pinkSkirt, amount: 1 });
                if (availBank(ID.rope) > 0 && !q.has(ID.rope)) toolList.push({ id: ID.rope, amount: 1 });
                if (availBank(ID.princeKey) > 0 && !q.has(ID.princeKey)) toolList.push({ id: ID.princeKey, amount: 1 });
                if (toolList.length > 0) await withdrawIds(q, toolList);
                await withdrawFood(2);
                await closeBankChecked(q);
            }

            // R3: Varrock (Redberries -> Thessalia/Fancy Pink skirt -> Sir Prysin Silverlight -> Fountain Water + Ashes)
            const needVarrock = needPasteNow || needSkirtNow || needSilverNow;
            if (needVarrock) {
                if (z() < 3320) await q.walk('to varrock north ak gap', [{ x: 3284, z: 3325, tol: 3 }]);
                if (needPasteNow && !q.has(ID.redberries)) {
                    await q.walk('to se varrock redberries', [{ x: 3271, z: 3368, tol: 2 }]);
                    await q.step('pick redberries rec', async () => {
                        if (await pickupSafeGroundItem(q, s5Guard, [ID.redberries], { maxDistance: 12, timeoutTicks: 4 })) return;
                        const b = q.findLoc(l => /redberr/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /pick/i.test(o.text)));
                        return b ? q.opLoc(b, q.opIndex(b, /pick/i)) : q.waitTicks(1);
                    }, () => q.has(ID.redberries), 20, 4);
                }
                if (needSkirtNow && !q.has(ID.pinkSkirt)) {
                    await q.walk('to thessalia skirt rec', [{ x: 3204, z: 3417, tol: 2 }]);
                    await buyShopResilient(q, /^thessalia$/i, [{ nameOrRe: 'Pink skirt', id: ID.pinkSkirt, wantTotal: 1, stackable: false }]);
                    if (!q.has(ID.pinkSkirt)) {
                        await q.walk('to fancy clothes skirt rec', [{ x: 3284, z: 3395, tol: 1 }]);
                        await q.openDoor('fancy shop door rec', 3284, 3396);
                        await q.walk('inside fancy skirt rec', [{ x: 3281, z: 3398, tol: 2 }]);
                        await buyShopResilient(q, /^fancy dress shop owner$/i, [{ nameOrRe: 'Pink skirt', id: ID.pinkSkirt, wantTotal: 1, stackable: false }]);
                        await q.openDoor('fancy shop door out rec', 3284, 3396);
                    }
                }
                if (needSilverNow && !q.has(ID.silverlight)) {
                    await q.walk('to sir prysin rec', [{ x: 3204, z: 3473, tol: 2 }]);
                    await q.talk('prysin reclaim silverlight', /^sir prysin$/i, [/lost silverlight/i, /borrowing it again/i, /okay, i'll pay/i], () => q.has(ID.silverlight), { x: 3204, z: 3473 }, 80);
                    await closeDlg();
                }
                if (needPasteNow) {
                    if (!q.has(ID.bucketWater)) {
                        await q.walk('to varrock fountain rec', [{ x: 3237, z: 3434, tol: 2 }]);
                        const fnt = q.findLoc(l => l.id === 879 || /fountain/i.test(l.name ?? '')) ?? { id: 879, x: 3238, z: 3434 };
                        await q.step('fill bucket varrock rec', () => q.useOnLoc(ID.bucket, fnt), () => q.has(ID.bucketWater), 15, 4);
                    }
                    if (!q.has(ID.ashes)) {
                        await q.walk('to varrock trees ashes rec', [{ x: 3162, z: 3421, tol: 2 }]);
                        for (let i = 0; i < 20 && !q.has(ID.logs); i++) {
                            await q.guard('chop log ashes rec');
                            const t = q.findLoc(l => /^tree$/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /chop/i.test(o.text)));
                            if (t) {
                                await q.s.direct({ type: 'interactLoc', x: t.x, z: t.z, locId: t.id, optionIndex: q.opIndex(t, /chop/i) || 1, reason: 'SDK fast log rec' });
                                await q.waitUntil(() => q.has(ID.logs), 12);
                            } else {
                                await waitTicks(q.s, 1);
                            }
                        }
                        if (!q.has(ID.logs)) throw new Error('Recovery failed chopping 1x Logs');
                        s5Guard.recordSelfTile(x(), z(), lvl(), q.T(), ID.ashes);
                        const br = await q.s.bot.burnLogs(/^logs$/i);
                        if (!br.success && q.has(ID.logs)) {
                            await q.step('light log rec', () => q.useOnItem(ID.tinderbox, ID.logs), () => !q.has(ID.logs), 20, 4);
                        }
                        s5Guard.recordSelfTile(x(), z(), lvl(), q.T(), ID.ashes);
                        await q.waitUntil(() => !!ground(ID.ashes), 220);
                        await pickup('pickup ashes rec', ID.ashes, 25, 4);
                    }
                }
            }

            // R4: Lumbridge Mill (Pot of flour) + Fred's Farm (2x Onion + 3x Wool) + Castle L1 (3x Ball of wool)
            if (needPasteNow && !q.has(ID.potFlour)) {
                await q.walk('to wheat gate rec', [{ x: 3161, z: 3290, tol: 1 }]);
                await q.openDoor('wheat gate rec', 3161, 3291);
                await q.walk('to wheat rec', [{ x: 3155, z: 3300, tol: 2 }]);
                await q.step('pick wheat rec', () => {
                    const w = q.findLoc(l => /wheat/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /pick/i.test(o.text)));
                    return w ? q.opLoc(w, q.opIndex(w, /pick/i)) : q.waitTicks(1);
                }, () => q.has(ID.grain), 15, 4);
                await q.walk('to windmill rec', [{ x: 3166, z: 3304, tol: 1 }]);
                await q.openDoor('windmill door rec', 3166, 3303);
                await q.climb('mill rec L0->L1', () => q.findLoc(l => /ladder/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => lvl() === 1);
                await q.climb('mill rec L1->L2', () => q.findLoc(l => /ladder/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => lvl() === 2);
                await q.step('fill hopper rec', () => q.useOnLoc(ID.grain, q.findLoc(l => /hopper/i.test(l.name ?? '') && !/controls|lever/i.test(l.name ?? ''))), () => !q.has(ID.grain), 15, 4);
                const ch0 = q.msgCount(/slides down the chute/i);
                await q.step('operate hopper rec', () => q.opLoc(q.findLoc(l => /hopper controls|lever/i.test(l.name ?? '')), 1), () => q.msgCount(/slides down the chute/i) > ch0, 15, 4);
                await q.climb('mill rec L2->L1', () => q.findLoc(l => /ladder/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))), /climb-down/i, () => lvl() === 1);
                await q.climb('mill rec L1->L0', () => q.findLoc(l => /ladder/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))), /climb-down/i, () => lvl() === 0);
                await q.step('empty flour bin rec', () => q.opLoc(q.findLoc(l => /flour bin/i.test(l.name ?? '')), 1), () => q.has(ID.potFlour), 15, 4);
            }

            if (needWigNow && !q.has(ID.blondWig)) {
                await q.walk('to fred onions rec', [{ x: 3189, z: 3267, tol: 2 }]);
                while (q.cnt(ID.onion) < 2) {
                    const on = q.findLoc(l => /onion/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /pick/i.test(o.text)));
                    if (on) {
                        const b4 = q.cnt(ID.onion);
                        await q.opLoc(on, q.opIndex(on, /pick/i));
                        await q.waitUntil(() => q.cnt(ID.onion) > b4, 10);
                    } else await waitTicks(q.s, 2);
                }
                await q.walk('to lumby sheep rec', [{ x: 3200, z: 3270, tol: 1 }]);
                let missShear = 0;
                while (q.cnt(ID.wool) + q.cnt(ID.ballWool) < 3) {
                    await q.guard('shear sheep rec');
                    const sheep = (q.st()?.nearbyNpcs ?? []).filter((n: any) => n.id === 43).sort((a: any, b: any) => a.distance - b.distance)[0];
                    if (!sheep) {
                        await q.waitUntil(() => (q.st()?.nearbyNpcs ?? []).some((n: any) => n.id === 43), 80);
                        continue;
                    }
                    if (q.dialogOpen()) await closeDlg();
                    const w0 = q.cnt(ID.wool);
                    const m0 = q.msgCount(/sheep manages to get away|already been shorn/i);
                    await q.useOnNpc(ID.shears, sheep);
                    await q.waitUntil(() => q.cnt(ID.wool) > w0 || q.msgCount(/sheep manages to get away|already been shorn/i) > m0, 12);
                    if (q.dialogOpen()) await closeDlg();
                    if (q.cnt(ID.wool) > w0) missShear = 0;
                    else if (++missShear > 20) throw new Error('Shearing sheep made no progress during recovery');
                }
                await q.walk('to lumby castle stairs rec', [{ x: 3206, z: 3209, tol: 2 }]);
                await q.climb('lumby castle L0->L1 rec', () => q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => lvl() === 1);
                await q.walk('to lumby spinning wheel rec', [{ x: 3209, z: 3213, tol: 1 }]);
                while (q.cnt(ID.wool) > 0 && q.cnt(ID.ballWool) < 3) {
                    await q.guard('spin wool rec');
                    const wheel = q.findLoc(l => /spinning wheel/i.test(l.name ?? ''));
                    if (!wheel) throw new Error('Missing spinning wheel on Lumbridge Castle L1');
                    if (q.dialogOpen()) await closeDlg();
                    const bw0 = q.cnt(ID.ballWool);
                    await q.useOnLoc(ID.wool, wheel);
                    await q.waitUntil(() => q.cnt(ID.ballWool) > bw0, 8);
                }
                if (q.cnt(ID.ballWool) < 3) throw new Error(`Failed spinning 3x Ball of wool (have ${q.cnt(ID.ballWool)})`);
                await q.climb('lumby castle L1->L0 rec', () => q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))), /climb-down/i, () => lvl() === 0);
            }

            // R5: Draynor (Aggie -> Ned -> Leela) -> Bank spare tools -> Prayer -> ready for Jail
            if (needPasteNow && !q.has(ID.skinPaste)) {
                await q.walk('to aggie door rec', [{ x: 3089, z: 3258, tol: 1 }]);
                await q.openDoor('aggie door rec', 3088, 3258);
                await q.talk('aggie paste rec', /^aggie$/i, [/make skin paste/i, /mix me some skin paste/i], () => q.has(ID.skinPaste), { x: 3086, z: 3258 }, 60);
            }
            if (needWigNow && !q.has(ID.blondWig) && !q.has(ID.yellowDye)) {
                if (x() > 3088 || q.cheb(3086, 3258) > 8) {
                    await q.walk('to aggie dye walk rec', [{ x: 3089, z: 3258, tol: 1 }]);
                    await q.openDoor('aggie dye door rec', 3088, 3258);
                }
                await q.step('aggie yellow dye rec', () => {
                    const ag = q.npc(/^aggie$/i);
                    return ag ? q.useOnNpc(ID.onion, ag) : q.waitTicks(1);
                }, () => q.has(ID.yellowDye) || q.dialogOpen(), 15, 4);
                await q.converse([], () => q.has(ID.yellowDye) && !q.dialogOpen(), 15);
            }
            if (x() <= 3087 && z() >= 3256 && z() <= 3261) {
                await q.openDoor('aggie door out rec', 3088, 3258);
            }
            if ((needWigNow && !q.has(ID.blondWig)) || (needRopeNow && !q.has(ID.rope))) {
                await q.walk('to ned door rec', [{ x: 3101, z: 3258, tol: 1 }]);
                await q.openDoor('ned door rec', 3101, 3258);
                if (needWigNow && !q.has(ID.blondWig)) {
                    await q.talk('ned wig rec', /^ned$/i, [/other things from wool/i, /some sort of wig/i, /please, make me a wig/i], () => q.has(ID.plainWig), { x: 3100, z: 3258 }, 60);
                    await q.step('dye wig rec', () => q.useOnItem(ID.yellowDye, ID.plainWig), () => q.has(ID.blondWig), 5, 3);
                }
                if (needRopeNow && !q.has(ID.rope)) {
                    await q.talk('ned rope rec', /^ned$/i, [/would like some rope/i, /please sell me some rope/i], () => q.has(ID.rope), { x: 3100, z: 3258 }, 60);
                }
                await q.openDoor('ned door out rec', 3101, 3258);
            }
            if (!q.has(ID.princeKey)) {
                await q.walk('to leela key rec', [{ x: 3113, z: 3263, tol: 2 }]);
                await q.talk('leela key rec', /^leela$/i, [], () => q.has(ID.princeKey) && !q.dialogOpen(), { x: 3113, z: 3263 }, 60);
            }

            await q.walk('to draynor bank post rec', [{ x: 3092, z: 3243, tol: 2 }]);
            await openBankChecked(q);
            await depositAllExceptIds(q, new Set([ID.coins, ID.silverlight, ID.blondWig, ID.skinPaste, ID.pinkSkirt, ID.rope, ID.princeKey, ID.beer]));
            const ensureKitW: Array<{ id: number; amount: number }> = [];
            for (const kid of [ID.silverlight, ID.blondWig, ID.skinPaste, ID.pinkSkirt, ID.rope, ID.princeKey]) {
                if (!q.has(kid) && !worn(kid) && availBank(kid) > 0) ensureKitW.push({ id: kid, amount: 1 });
            }
            if (ensureKitW.length > 0) await withdrawIds(q, ensureKitW);
            await withdrawFood(4);
            await closeBankChecked(q);
            if (prayerPts() < 25) {
                await rechargePrayerOptimal(q, { fallbackAltar: { id: 409, x: 3243, z: 3205, standX: 3243, standZ: 3206 } });
            }
            recoveredAliReady = true;
            console.log(`RECOVERY post-jail done coins=${q.cnt(ID.coins)} inv=[${q.inv().map((i: any) => `${i.name}(${i.id})`).join(', ')}]`);
        }
    }
    if (!hasPrincePrepDone && !recoveredAliReady) {
    // Draynor Bank: swap for Prince Ali kit + Al Kharid Jewellery kit!
    await escapeManorEast();
    await q.walk('to draynor bank ali prep', [{ x: 3092, z: 3243, tol: 2 }]);
    await openBankChecked(q);
    await depositAllExceptIds(q, new Set([ID.coins, ID.air, ID.water, ID.cosmic, ID.beer, ID.staffAir, ID.staffWater, ID.silverlight]));
    // Check if Emerald/Chisel/Gold bar x2 are already in bank!
    const bkAli: any[] = q.st()?.bank?.items ?? [];
    const needWithdraw: Array<{ id: number; amount: number }> = [
        { id: ID.blondWig, amount: 1 },
        { id: ID.skinPaste, amount: 1 },
        { id: ID.pinkSkirt, amount: 1 },
        { id: ID.rope, amount: 1 },
        { id: ID.ringMould, amount: 1 },
        { id: ID.necklaceMould, amount: 1 },
        { id: ID.goldBar, amount: Math.min(2, bkAli.find((b: any) => b.id === ID.goldBar)?.count ?? 0) },
    ];
    for (const [optId, want] of [[ID.emerald, 1], [ID.uncutEmerald, 1], [ID.chisel, 1], [ID.bronzeBar, 1], [ID.beer, 3], [ID.cosmic, 2], [ID.water, 1]] as const) {
        if (!q.has(optId) && bkAli.some((b: any) => b.id === optId && b.count >= want)) needWithdraw.push({ id: optId, amount: want });
    }
    // Osman needs keyprint + bronzeBar(1); withdraw keyprint (exact obj name 'keyprint')
    const keyPrintId = itemId('keyprint');
    await withdrawIds(q, [...needWithdraw.filter(x => x.amount > 0), { id: keyPrintId, amount: 1 }]);
    await closeBankChecked(q);

    // Recharge Prayer at nearest safe altar if < 25 before Prince Ali Jail & Tourist Trap Captain
    if (prayerPts() < 25) {
        await rechargePrayerOptimal(q, { fallbackAltar: { id: 409, x: 3243, z: 3205, standX: 3243, standZ: 3206 } });
    }

    // Prep Steel axe at Bob's Axes (3230,3203) in Lumbridge if missing before entering Al Kharid
    if (!heldOrWorn(ID.steelAxe) && q.cnt(ID.coins) >= 250) {
        await q.walk('to bob steel axe', [{ x: 3230, z: 3203, tol: 2 }]);
        await buyShopResilient(q, /^bob$/i, [{ nameOrRe: 'Steel axe', id: ID.steelAxe, wantTotal: 1 }]);
    }

    // Hassan -> buy 1x Bronze bar at Shantay if not in bank -> Osman (keyprint -> bronze key -> Leela)
    await crossAlKharidToll();
    if (!q.has(ID.bronzeBar)) {
        await q.walk('to shantay bronze bar', [{ x: 3304, z: 3123, tol: 2 }]);
        await buyShopResilient(q, /^shantay$/i, [{ nameOrRe: 'Bronze bar', id: ID.bronzeBar, wantTotal: 1 }]);
        if (!q.has(ID.bronzeBar)) throw new Error('Shantay Bronze bar for Osman failed');
    }
    if (questStateOf(q, 'Prince Ali Rescue') === 'not started') {
        await q.walk('to hassan', [{ x: 3298, z: 3163, tol: 2 }]);
        await q.talk('hassan 1', /^hassan$/i, [/can i help you/i], () => q.sawText(/see the spymaster, osman/i), { x: 3298, z: 3163 });
        await q.walk('to osman 1', [{ x: 3287, z: 3179, tol: 2 }]);
        await q.talk('osman 1', /^osman$/i, [/first thing i must do/i, /better go find some things/i], () => q.sawText(/don't forget to find leela/i), { x: 3286, z: 3180 }, 80);
    } else {
        await q.walk('to osman 2', [{ x: 3287, z: 3179, tol: 2 }]);
    }
    await q.talk('osman 2', /^osman$/i, [/try to find the other items/i], () => !q.has(keyPrintId), { x: 3286, z: 3180 }, 60);
    await closeDlg();

    // Al Kharid Jewellery NOW while here! Gem Trader (non-blocking) -> Dommik (Chisel + Amulet mould + Needle + Thread) -> Furnace -> Enchant!
    await q.walk('to gem trader', [{ x: 3288, z: 3212, tol: 2 }]);
    await buyShopResilient(q, /^gem trader$/i, [
        { nameOrRe: /^sapphire$/i, id: ID.sapphire, wantTotal: 2 },
        { nameOrRe: /^uncut sapphire$/i, id: ID.uncutSapphire, wantTotal: 1 },
        ...(!q.has(ID.emerald) && !q.has(ID.uncutEmerald) ? [{ nameOrRe: /^uncut emerald$/i, id: ID.uncutEmerald, wantTotal: 1 }] : []),
    ]);
    await q.walk('to dommik', [{ x: 3322, z: 3194, tol: 2 }]);
    await buyShopResilient(q, /^dommik$/i, [
        ...(!q.has(ID.chisel) ? [{ nameOrRe: 'Chisel', id: ID.chisel, wantTotal: 1 }] : []),
        ...(!q.has(ID.amuletMould) ? [{ nameOrRe: 'Amulet mould', id: ID.amuletMould, wantTotal: 1 }] : []),
        ...(!q.has(ID.needle) ? [{ nameOrRe: 'Needle', id: ID.needle, wantTotal: 1 }] : []),
        ...(!q.has(ID.thread) ? [{ nameOrRe: 'Thread', id: ID.thread, wantTotal: 1 }] : []),
    ]);
    if (q.has(ID.chisel) && q.has(ID.uncutSapphire)) {
        await q.step('cut sapphire', () => q.useOnItem(ID.chisel, ID.uncutSapphire), () => q.has(ID.sapphire), 8, 3);
    }
    if (q.has(ID.chisel) && q.has(ID.uncutEmerald)) {
        await q.step('cut emerald', () => q.useOnItem(ID.chisel, ID.uncutEmerald), () => q.has(ID.emerald), 8, 3);
    }

    // Smelt Sapphire necklace + Emerald ring (+ optional Sapphire ring -> Ring of recoil) at Al Kharid Furnace (3274,3186)
    await q.walk('to al kharid furnace jewl', [{ x: 3276, z: 3186, tol: 2 }]);
    const akFurnace = () => q.findLoc(l => /furnace/i.test(l.name ?? '')) ?? { id: 11666, x: 3274, z: 3186 };
    const craftJewel = async (label: string, com: number, slot: number, product: number) => {
        await q.step(label, async () => {
            const f = akFurnace();
            await q.useOnLoc(ID.goldBar, f);
            await q.waitUntil(() => q.cheb(f.x, f.z) <= 3, 15);
            await waitTicks(q.s, 2);
            return q.s.direct({ type: 'clickComponentWithOption', componentId: com, optionIndex: 1, slot, reason: 'SDK' });
        }, () => q.has(product), 12, 4);
    };
    if (q.has(ID.goldBar) && q.has(ID.sapphire)) await craftJewel('craft sapph neck', 4239, 1, ID.sapphireNecklace);
    if (q.has(ID.goldBar) && q.has(ID.emerald)) {
        await craftJewel('craft emerald ring', 4233, 2, ID.emeraldRing);
    }
    if (q.has(ID.goldBar) && q.has(ID.sapphire) && q.has(ID.ringMould)) {
        await craftJewel('craft sapph ring recoil', 4233, 1, ID.sapphireRing);
    }
    await q.s.direct({ type: 'closeModal', reason: 'SDK' }).catch(() => {});
    // Walk to Draynor Leela while weaving jewellery enchants (Games necklace + Ring of recoil + Ring of dueling)
    let lastJewelEnchant = -10;
    await walkWithWeave(
        q,
        () => q.walk('to draynor leela', [{ x: 3113, z: 3263, tol: 2 }]),
        async () => {
            const now = q.T();
            if (now - lastJewelEnchant < 3) return;
            if (q.has(ID.emeraldRing) && q.cnt(ID.cosmic) >= 1 && (q.cnt(ID.air) >= 3 || worn(ID.staffAir))) {
                const er = q.inv().find((i: any) => i.id === ID.emeraldRing);
                if (er) {
                    lastJewelEnchant = now;
                    await q.s.direct({ type: 'spellOnItem', slot: er.slot, spellComponent: componentId('magic:enchant_lvl2'), reason: 'SDK weave dueling' });
                    return;
                }
            }
            if (q.has(ID.sapphireNecklace) && q.cnt(ID.cosmic) >= 1 && (q.cnt(ID.water) >= 1 || worn(ID.staffWater))) {
                const sn = q.inv().find((i: any) => i.id === ID.sapphireNecklace);
                if (sn) {
                    lastJewelEnchant = now;
                    await q.s.direct({ type: 'spellOnItem', slot: sn.slot, spellComponent: componentId('magic:enchant_lvl1'), reason: 'SDK weave games' });
                    return;
                }
            }
            if (q.has(ID.sapphireRing) && q.cnt(ID.cosmic) >= 1 && (q.cnt(ID.water) >= 1 || worn(ID.staffWater))) {
                const sr = q.inv().find((i: any) => i.id === ID.sapphireRing);
                if (sr) {
                    lastJewelEnchant = now;
                    await q.s.direct({ type: 'spellOnItem', slot: sr.slot, spellComponent: componentId('magic:enchant_lvl1'), reason: 'SDK weave recoil' });
                }
            }
        },
    );
    // Finish any unenchanted jewellery on arrival
    if (q.has(ID.sapphireNecklace) && q.cnt(ID.cosmic) >= 1 && (q.cnt(ID.water) >= 1 || worn(ID.staffWater) || q.has(ID.staffWater))) {
        if (q.cnt(ID.water) < 1 && (worn(ID.staffWater) || q.has(ID.staffWater))) await wear(ID.staffWater);
        await q.step('enchant games necklace', () => {
            const sn = q.inv().find((i: any) => i.id === ID.sapphireNecklace);
            return sn ? q.s.direct({ type: 'spellOnItem', slot: sn.slot, spellComponent: componentId('magic:enchant_lvl1'), reason: 'SDK' }) : q.waitTicks(1);
        }, () => q.has(ID.gamesNecklace), 10, 4);
    }
    if (q.has(ID.sapphireRing) && q.cnt(ID.cosmic) >= 1 && (q.cnt(ID.water) >= 1 || worn(ID.staffWater) || q.has(ID.staffWater))) {
        if (q.cnt(ID.water) < 1 && (worn(ID.staffWater) || q.has(ID.staffWater))) await wear(ID.staffWater);
        await q.step('enchant ring of recoil', () => {
            const sr = q.inv().find((i: any) => i.id === ID.sapphireRing);
            return sr ? q.s.direct({ type: 'spellOnItem', slot: sr.slot, spellComponent: componentId('magic:enchant_lvl1'), reason: 'SDK' }) : q.waitTicks(1);
        }, () => q.has(ID.ringRecoil), 10, 4);
    }
    if (q.has(ID.emeraldRing) && q.cnt(ID.cosmic) >= 1 && (q.cnt(ID.air) >= 3 || worn(ID.staffAir) || q.has(ID.staffAir))) {
        if (q.has(ID.staffAir) || worn(ID.staffAir)) await wear(ID.staffAir);
        await q.step('enchant ring of dueling', () => {
            const er = q.inv().find((i: any) => i.id === ID.emeraldRing);
            return er ? q.s.direct({ type: 'spellOnItem', slot: er.slot, spellComponent: componentId('magic:enchant_lvl2'), reason: 'SDK' }) : q.waitTicks(1);
        }, () => q.has(ID.ringDueling), 10, 4);
    }
    if (!q.has(ID.gamesNecklace) || !q.has(ID.ringDueling)) {
        throw new Error(`Missing enchanted jewellery: gamesNecklace=${q.has(ID.gamesNecklace)} ringDueling=${q.has(ID.ringDueling)} cosmic=${q.cnt(ID.cosmic)} water=${q.cnt(ID.water)}`);
    }

    // Back to Draynor Jail -> Leela -> Joe 3 Beers -> Tie Keli -> Free Prince Ali -> Hassan (+3 QP, Free Al Kharid Toll!)
    await q.talk('leela key', /^leela$/i, [], () => q.has(ID.princeKey) && !q.dialogOpen(), { x: 3113, z: 3263 }, 40);
    }

    const clearJailGuards = async () => {
        if (q.has(ID.silverlight)) await wear(ID.silverlight);
        for (let t = 0; t < 45; t++) {
            const g: any = (q.st()?.nearbyNpcs ?? [])
                .filter((n: any) => /^jail guard$/i.test(n.name ?? '') && n.combatLevel > 0 && (n.inCombat || (n.x >= 3120 && n.x <= 3130 && n.z >= 3240 && n.z <= 3248)) && (n.distance ?? 99) <= 5)
                .sort((a: any, b: any) => (b.inCombat ? 1 : 0) - (a.inCombat ? 1 : 0) || a.distance - b.distance)[0];
            if (!g) return;
            if (t % 3 === 0) await q.s.direct({ type: 'interactNpc', npcIndex: g.index, optionIndex: g.optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2, reason: 'SDK' });
            await waitTicks(q.s, 1);
        }
    };
    const ensureBeersForJoe = async () => {
        if (q.cnt(ID.beer) >= 3) return;
        if (x() >= 3122 && x() <= 3129 && z() >= 3240 && z() <= 3246) {
            await setPfm(true);
            await q.walk('out of jail for beer', [{ x: 3128, z: 3245, tol: 1 }]);
            await q.openDoor('jail door beer out', 3128, 3246);
            await q.walk('jail steps out beer', [{ x: 3128, z: 3248, tol: 1 }]);
        }
        await setPfm(false);
        await q.walk('to rusty anchor beer', [{ x: 3045, z: 3257, tol: 2 }]);
        for (let b = 0; b < 5 && q.cnt(ID.beer) < 3; b++) {
            const b0 = q.cnt(ID.beer);
            await q.talk(`buy sarim beer ${b}`, /^bartender$/i, [/could i buy a beer please/i], () => q.cnt(ID.beer) > b0, { x: 3045, z: 3257 }, 40);
        }
        if (q.cnt(ID.beer) < 3) throw new Error(`Failed buying 3x Beer at Port Sarim (have ${q.cnt(ID.beer)})`);
    };

    // Ensure Leela advances %princequest to >= 30 (^prince_prep_finished) after any lost-key replacement
    let joeAlreadyDrunk = false;
    if (q.has(ID.rope) && !q.sawText(/no longer a problem/i)) {
        await setPfm(false);
        await q.walk('to leela confirm prep', [{ x: 3113, z: 3263, tol: 2 }]);
        const prepDoneRe = /deal with the guard on the door|plans to stop the guard|guard is now harmless|won't stay tied up long/i;
        for (let lp = 0; lp < 3 && !q.sawText(prepDoneRe); lp++) {
            await q.talk(`leela confirm prep ${lp}`, /^leela$/i, [/haven't spoken to him yet/i], () => q.sawText(prepDoneRe) && !q.dialogOpen(), { x: 3113, z: 3263 }, 40);
        }
        if (q.sawText(/guard is now harmless|won't stay tied up long/i)) {
            joeAlreadyDrunk = true;
        }
    }

    for (let jt = 0; jt < 3 && q.has(ID.rope) && !joeAlreadyDrunk && !q.sawText(/no longer a problem|lucky i am shober/i); jt++) {
        if (q.cnt(ID.beer) < 3) await ensureBeersForJoe();
        if (!(x() >= 3122 && x() <= 3129 && z() >= 3240 && z() <= 3246)) {
            await setPfm(true);
            await q.walk('to jail door ali', [{ x: 3128, z: 3247, tol: 1 }]);
            await q.openDoor('jail door ali', 3128, 3246);
        } else {
            await setPfm(true);
        }
        await clearJailGuards();
        const joeNpc = q.npc(/^joe$/i);
        if (joeNpc && q.has(ID.beer)) {
            await q.useOnNpc(ID.beer, joeNpc);
            await q.waitUntil(() => q.dialogOpen() || q.sawText(/no longer a problem|lucky i am shober/i), 15);
            await q.converse([/i have some beer here/i], () => ((q.cnt(ID.beer) === 0 && q.sawText(/no longer a problem/i)) || q.sawText(/lucky i am shober/i)) && !q.dialogOpen(), 80);
        }
        if (q.cnt(ID.beer) === 0 && q.sawText(/no longer a problem/i)) break;
        if (q.sawText(/lucky i am shober/i)) { joeAlreadyDrunk = true; break; }
        await clearJailGuards();
        await q.talk('joe 3 beers', /^joe$/i, [/i have some beer here/i], () => ((q.cnt(ID.beer) === 0 && q.sawText(/no longer a problem/i)) || q.sawText(/lucky i am shober/i)), { x: 3124, z: 3245 }, 80).catch((err) => {
            if (jt === 2) throw err;
        });
        if (!q.has(ID.beer) && q.sawText(/no longer a problem/i)) break;
        if (q.sawText(/lucky i am shober/i)) { joeAlreadyDrunk = true; break; }
    }
    for (let i = 0; i < 6 && q.has(ID.rope); i++) {
        await q.guard('rope keli');
        await clearJailGuards();
        const k = q.npc(/^lady keli$/i);
        if (!k) { await waitTicks(q.s, 2); continue; }
        await q.useOnNpc(ID.rope, k);
        await q.waitUntil(() => q.dialogOpen() || !q.has(ID.rope), 12);
        await q.converse([], () => !q.has(ID.rope), 6);
    }
    if (q.has(ID.rope)) throw new Error('Failed tying Lady Keli with rope');
    await closeDlg();
    await q.step('cell key door', () => q.useOnLoc(ID.princeKey, { id: 2881, x: 3123, z: 3243 }), () => x() <= 3125 && z() <= 3243, 12, 4);
    await q.talk('prince ali', /^prince ali$/i, [], () => !q.has(ID.pinkSkirt) && !q.dialogOpen(), { x: 3123, z: 3242 }, 60);
    await closeDlg();
    await q.openDoor('cell door out', 3123, 3243);
    await q.walk('out of cell ali', [{ x: 3128, z: 3245, tol: 1 }]);
    await q.openDoor('jail door ali out', 3128, 3246);
    await setPfm(false);

    await crossAlKharidToll();
    await q.walk('to hassan end', [{ x: 3298, z: 3163, tol: 2 }]);
    await q.talk('hassan end', /^hassan$/i, [], () => questStateOf(q, 'Prince Ali Rescue') === 'complete', { x: 3298, z: 3163 }, 60, true);
    await closeDlg();
    }

    // =========================================================================
    // 5. [Step 4] Shantay Pass -> The Tourist Trap (1x Agility -> 68, 1x Smithing -> 87, +2 QP -> 57 QP!)
    // =========================================================================
    const foodNow = [ID.cake, ID.cake23, ID.cakeSlice, 1901, ID.bread].reduce((s, id) => s + q.cnt(id), 0);
    const hasTtWep = heldOrWorn(ID.silverlight) || heldOrWorn(ID.battlestaff);
    if (!hasTtWep || !q.has(ID.hammer) || foodNow < 4) {
        await q.walk('to al kharid bank tt', [{ x: 3269, z: 3167, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([
            ID.coins, ID.silverlight, ID.battlestaff, ID.hammer,
            ID.dShirt, ID.dRobe, ID.dBoots, ID.waterskin4, ID.shantayPass, ID.bronzeBar, ID.feather,
        ]));
        if (!q.has(ID.silverlight) && !worn(ID.silverlight)) {
            if (availBank(ID.silverlight) > 0) await withdrawIds(q, [{ id: ID.silverlight, amount: 1 }]);
            else if (!q.has(ID.battlestaff) && !worn(ID.battlestaff) && availBank(ID.battlestaff) > 0) await withdrawIds(q, [{ id: ID.battlestaff, amount: 1 }]);
        }
        if (!q.has(ID.hammer) && availBank(ID.hammer) > 0) await withdrawIds(q, [{ id: ID.hammer, amount: 1 }]);
        if (q.cnt(ID.feather) < 200 && availBank(ID.feather) > 0) await withdrawIds(q, [{ id: ID.feather, amount: Math.min(200 - q.cnt(ID.feather), availBank(ID.feather)) }]);
        await withdrawFood(4);
        await closeBankChecked(q);
    }

    const needShantay = !heldOrWorn(ID.dShirt)
        || !heldOrWorn(ID.dRobe)
        || !heldOrWorn(ID.dBoots)
        || q.cnt(ID.waterskin4) < 2
        || q.cnt(ID.shantayPass) < 2
        || q.cnt(ID.bronzeBar) < 6
        || !q.has(ID.hammer)
        || q.cnt(ID.feather) < 120;
    if (needShantay) {
        await q.walk('to shantay pass', [{ x: 3304, z: 3123, tol: 2 }]);
        await buyShopResilient(q, /^shantay$/i, [
            { id: ID.dShirt, wantTotal: 1 },
            { id: ID.dRobe, wantTotal: 1 },
            { id: ID.dBoots, wantTotal: 1 },
            { id: ID.waterskin4, wantTotal: 2 },
            { id: ID.shantayPass, wantTotal: 2 },
            { id: ID.bronzeBar, wantTotal: 6 },
            { id: ID.feather, wantTotal: 200, stackable: true },
            ...(q.has(ID.hammer) ? [] : [{ id: ID.hammer, wantTotal: 1 }]),
        ]);
    }
    if (!q.has(ID.hammer)) {
        await q.walk('to al kharid bank tt hammer', [{ x: 3269, z: 3167, tol: 2 }]);
        await openBankChecked(q);
        if (availBank(ID.hammer) > 0) await withdrawIds(q, [{ id: ID.hammer, amount: 1 }]);
        await closeBankChecked(q);
    }
    if (q.cnt(ID.feather) < 120 && q.cnt(ID.coins) >= 300) {
        await q.walk('to gerrant feathers tt', [{ x: 3013, z: 3225, tol: 2 }]);
        await buyShopResilient(q, /^gerrant$/i, [
            { nameOrRe: 'Feather', id: ID.feather, wantTotal: 200, stackable: true },
        ]);
        await q.walk('back shantay from gerrant', [{ x: 3304, z: 3123, tol: 2 }]);
    }
    if (q.cnt(ID.feather) < 120) {
        // Fallback: Lumbridge East Chickens if Shantay & Gerrant were both short
        const inPen = () => x() >= 3225 && x() <= 3236 && z() >= 3294 && z() <= 3301;
        if (!inPen()) {
            await q.walk('al kharid north gap to chicken gate', [
                { x: 3284, z: 3325, tol: 3 },
                { x: 3237, z: 3295, tol: 1 },
            ]);
            await q.openDoor('chicken gate enter tt', 3237, 3295);
            await q.walk('inside chicken pen tt', [{ x: 3232, z: 3295, tol: 2 }]);
        }
        await fastKillAndLoot(q, {
            label: 'tt-chicken-feathers',
            guard: s5Guard,
            npcFilter: n => /^chicken$/i.test(n.name ?? ''),
            lootIds: [ID.feather],
            stackableIds: new Set([ID.feather]),
            done: () => q.cnt(ID.feather) >= 120,
            recenter: { x: 3232, z: 3295, radius: 5 },
            maxLootDist: 12,
            maxTicks: 450,
        });
        await q.walk('chicken gate exit tt', [{ x: 3236, z: 3295, tol: 1 }]);
        await q.openDoor('chicken gate out tt', 3237, 3295);
        await q.walk('back shantay from chickens', [
            { x: 3284, z: 3325, tol: 3 },
            { x: 3304, z: 3123, tol: 2 },
        ]);
    }
    if (!heldOrWorn(ID.dShirt) || !heldOrWorn(ID.dRobe) || !heldOrWorn(ID.dBoots) || q.cnt(ID.waterskin4) < 2 || q.cnt(ID.shantayPass) < 2 || q.cnt(ID.bronzeBar) < 6 || !q.has(ID.hammer) || q.cnt(ID.feather) < 60) {
        throw new Error(`Missing Tourist Trap kit items: shirt=${heldOrWorn(ID.dShirt)} robe=${heldOrWorn(ID.dRobe)} boots=${heldOrWorn(ID.dBoots)} water=${q.cnt(ID.waterskin4)} pass=${q.cnt(ID.shantayPass)} bars=${q.cnt(ID.bronzeBar)} hammer=${q.has(ID.hammer)} feathers=${q.cnt(ID.feather)}`);
    }
    await q.walk('to shantay gate pre-cross', [{ x: 3304, z: 3120, tol: 2 }]);
    await wear(ID.dShirt);
    await wear(ID.dRobe);
    await wear(ID.dBoots);
    await q.step('cross shantay south', () => q.opLoc(q.findLoc(l => /shantay pass/i.test(l.name ?? '')) ?? { id: 2804, x: 3304, z: 3117 }, 1), () => z() <= 3115 || q.dialogOpen(), 12, 4);
    await q.converse([/go into the desert/i, /doesn't scare me/i], () => z() <= 3115, 30);
    await closeDlg();

    // The Tourist Trap Full!
    const TT = {
        IRENA: { x: 3303, z: 3113 },
        CAPTAIN: { x: 3270, z: 3029 },
        GATE: { id: 2673, x: 3273, z: 3029 },
        SLAVE: { x: 3302, z: 3030 },
        MINE_IN: { id: 2675, x: 3301, z: 3036 },
        MINE_OUT: { id: 2690, x: 3278, z: 9426 },
        CAVE_W: { id: 2699, x: 3281, z: 9415 },
        CAVE_E: { id: 2698, x: 3283, z: 9415 },
        SHABIM: { x: 3171, z: 3025 },
        BED_GUARD: { x: 3170, z: 3045 },
        ANVIL: { id: 2672, x: 3171, z: 3048 },
        TENT_DOOR: { id: 2700, x: 3169, z: 3046 },
        LADDER: { id: 1747, x: 3290, z: 3036 },
        LADDER_TOP: { id: 1746, x: 3290, z: 3036 },
        BOOKCASE: { id: 2678, x: 3284, z: 3032 },
        CHEST: { id: 2677, x: 3292, z: 3033 },
        LOW_CART: { id: 2684, x: 3303, z: 9417 },
        ANA_CART: { id: 2684, x: 3318, z: 9430 },
        LOW_BARREL: { id: 2681, x: 3303, z: 9418 },
        LIFT: { id: 2668, x: 3292, z: 9423 },
        WINCH: { id: 2667, x: 3279, z: 3017 },
        UP_BARREL: { id: 2680, x: 3278, z: 3017 },
        CART: { id: 2682, x: 3287, z: 3023 },
        ANA: { x: 3302, z: 9466 },
    };
    const ttLoc = (l: { id: number; x: number; z: number }) => q.locAt(l.x, l.z) ?? l;
    const locTalk = async (label: string, send: () => unknown, pats: RegExp[], ok: () => boolean, tries = 4, ticks = 40) => {
        for (let i = 0; i < tries && !ok(); i++) {
            await q.guard(label);
            await closeDlg();
            await send();
            await q.waitUntil(() => q.dialogOpen() || ok(), 15);
            let shut = 0;
            await q.converse(pats, () => { shut = q.dialogOpen() ? 0 : shut + 1; return (ok() && !q.dialogOpen()) || shut >= 3; }, ticks);
        }
        if (!ok()) throw new Error(`TT step failed: ${label}`);
    };
    const inCamp = () => x() >= 3274 && x() <= 3306 && z() >= 3011 && z() <= 3043;
    const ttGateIn = async () => {
        if (inCamp()) return;
        await q.walk('to tt gate', [{ x: 3272, z: 3029, tol: 0 }]);
        await q.step('tt gate in', () => q.opLoc(ttLoc(TT.GATE), 1), () => x() >= 3274, 12, 4);
        await waitTicks(q.s, 2);
    };
    const ttGateOut = async () => {
        for (const id of [ID.sShirt, ID.sRobe, ID.sBoots]) await remove(id);
        if (!inCamp()) return;
        await q.walk('to tt gate inside', [{ x: 3274, z: 3029, tol: 0 }]);
        await q.step('tt gate out', () => q.opLoc(ttLoc(TT.GATE), 1), () => x() <= 3273, 12, 4);
        await waitTicks(q.s, 2);
    };
    const slaveWear = async () => { for (const id of [ID.sShirt, ID.sRobe, ID.sBoots]) await wear(id); };
    const mineIn = async () => {
        await slaveWear();
        await q.walk('to mine doors', [{ x: TT.MINE_IN.x, z: TT.MINE_IN.z - 1, tol: 0 }]);
        await q.step('mine doors', () => q.opLoc(ttLoc(TT.MINE_IN), 1), () => z() > 9000, 12, 4);
        await waitTicks(q.s, 2);
        await closeDlg();
    };
    const mineOut = async () => {
        await q.step('mine exit', () => q.opLoc(ttLoc(TT.MINE_OUT), 1), () => z() < 4000, 25, 4);
        await waitTicks(q.s, 2);
    };

    await q.talk('irena 1', /^irena$/i, [/what's the matter/i, /is there a reward/i, /okay irena, calm down/i], () => q.sawText(/red silk scarf/i), TT.IRENA, 80);
    if (q.has(ID.silverlight) || worn(ID.silverlight)) await wear(ID.silverlight);
    else if (q.has(ID.battlestaff) || worn(ID.battlestaff)) await wear(ID.battlestaff);
    await q.walk('to captain', [{ x: TT.CAPTAIN.x + 2, z: TT.CAPTAIN.z, tol: 2 }]);
    await q.talk('captain', /^mercenary captain$/i, [/wow! a real captain/i, /love to work for a tough guy/i, /can't i do something for a strong captain/i, /sorry sir, i don't think/i, /funny captain who can't fight/i],
        () => q.sawText(/guards gather around to watch the fight/i), TT.CAPTAIN, 80);
    await closeDlg();
    const hp0 = q.hp();
    await q.waitUntil(() => q.hp() < hp0 || !!(q.pos() as any)?.combat?.inCombat, 12);
    await setPfm(true);
    for (let k = 0; k < 35 && !q.has(ID.metalKey); k++) {
        await q.guard('captain fight');
        if (!pfmOn() && prayerPts() > 0) await setPfm(true);
        if (q.hp() <= Math.min(35, Math.max(4, skillLvl(q, 'Hitpoints') - 3))) {
            const ed = q.inv().find((x: any) => x.id === ID.bread || x.id === 1901 || x.id === ID.cake || x.id === ID.cake23 || x.id === ID.cakeSlice);
            if (ed) { await q.s.direct({ type: 'useInventoryItem', slot: ed.slot, optionIndex: 1, reason: 'SDK' }); await waitTicks(q.s, 3); continue; }
        }
        if (q.dialogOpen()) {
            const d: any = q.s.sdk.getDialog();
            const no = (d?.options ?? []).find((o: any) => /no thanks, i've had second/i.test(o.text));
            if (no) { await q.s.sdk.sendClickDialog(no.index); await waitTicks(q.s, 4); continue; }
            await closeDlg();
        }
        const n = q.npc(/^mercenary captain$/i);
        if (!n) { await waitTicks(q.s, 2); continue; }
        const engaged = isPlayerTargetingNpc(q.st(), n.index);
        if (!engaged) await q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2, reason: 'SDK' });
        await q.waitUntil(() => q.has(ID.metalKey) || q.dialogOpen() || !q.npc(/^mercenary captain$/i), 6);
    }
    if (!q.has(ID.metalKey)) throw new Error('Mercenary Captain did not drop metal key');
    await waitTicks(q.s, 2);
    await closeDlg();
    await setPfm(false);
    await remove(ID.silverlight);
    await ttGateIn();
    await q.walk('to tt slave', [{ x: TT.SLAVE.x - 1, z: TT.SLAVE.z, tol: 1 }]);
    await q.talk('slave trade', /^male slave$/i, [/i've just arrived/i, /oh yes, that sounds interesting/i, /what's that then/i, /i can try to undo them/i, /funny you should say that/i, /let's give it a go/i, /give it another go/i, /yes, i'll trade/i],
        () => worn(ID.sShirt) && worn(ID.sRobe) && worn(ID.sBoots), TT.SLAVE, 120);
    await mineIn();
    await q.walk('to cave guard', [{ x: 3280, z: 9415, tol: 1 }]);
    await q.talk('cave guard 1', /^mercenary$/i, [/mine in a different area/i, /you're quite right sir/i, /we understand each other perfectly/i], () => q.sawText(/winks at you knowingly/i), { x: 3280, z: 9415 }, 60);
    await mineOut();
    await ttGateOut();

    await q.talk('shabim key', /^al shabim$/i, [/looking for a pineapple/i, /yes, i'm interested/i], () => q.has(ID.bedKey), TT.SHABIM, 80);
    await ttGateIn();
    await q.walk('to curtain', [{ x: 3291, z: 3030, tol: 0 }]);
    if (q.findLoc(l => l.id === 1528 && l.x === 3291 && l.z === 3031)) {
        await q.step('curtain in', () => q.opLoc(q.locAt(3291, 3031)!, 1), () => !q.findLoc(l => l.id === 1528 && l.x === 3291 && l.z === 3031), 12, 4);
    }
    await q.dash('through curtain', 3291, 3032, 0, 8);
    await q.dash('to siad ladder', TT.LADDER.x, TT.LADDER.z - 1, 1, 12);
    await q.climb('siad ladder up', () => ttLoc(TT.LADDER), /climb-up|^climb/i, () => lvl() === 1);
    await q.walk('to siad bookcase', [{ x: 3285, z: 3032, tol: 0 }]);
    await locTalk('bookcase', () => { const b = ttLoc(TT.BOOKCASE); return q.opLoc(b, q.opIndex(b, /search/i) === 1 ? 2 : q.opIndex(b, /search/i)); }, [], () => q.sawText(/subject of sailing/i));
    for (let i = 0; i < 4 && !q.has(ID.plans); i++) {
        await q.talk('siad', /^captain siad$/i, [/wanted to have a chat/i, /you seem to have a lot of books/i, /interested in sailing/i, /cut of your jib/i], () => q.sawText(/looks quite distracted/i), { x: 3291, z: 3032 }, 80);
        await locTalk('chest', () => { const c = ttLoc(TT.CHEST); return q.opLoc(c, q.opIndex(c, /open/i)); }, [], () => q.has(ID.plans) || q.sawText(/spots you before you manage/i), 2);
    }
    await q.walk('to siad ladder top', [{ x: TT.LADDER_TOP.x, z: TT.LADDER_TOP.z - 1, tol: 0 }]);
    await q.climb('siad ladder down', () => ttLoc(TT.LADDER_TOP), /climb-down|^climb/i, () => lvl() === 0);
    await q.dash('to curtain out', 3291, 3031, 0, 14);
    if (q.findLoc(l => l.id === 1528 && l.x === 3291 && l.z === 3031)) {
        await q.step('curtain out', () => q.opLoc(q.locAt(3291, 3031)!, 1), () => !q.findLoc(l => l.id === 1528 && l.x === 3291 && l.z === 3031), 12, 4);
    }
    await q.dash('out of curtain', 3291, 3029, 1, 8);
    await ttGateOut();

    await q.talk('shabim plans', /^al shabim$/i, [/yes, i'm very interested/i, /kind of curious/i], () => q.sawText(/anvil in the other tent/i), TT.SHABIM, 80);
    await q.talk('bedabin guard', /^bedabin nomad guard$/i, [], () => z() >= 3046, TT.BED_GUARD, 30);
    for (let i = 0; i < 6 && !q.has(ID.dartTip) && q.has(ID.bronzeBar); i++) {
        const msgW0 = q.msgCount(/waste the bronze bar/i);
        await closeDlg();
        await q.useOnLoc(ID.bronzeBar, ttLoc(TT.ANVIL));
        await q.waitUntil(() => q.dialogOpen() || q.has(ID.dartTip) || q.msgCount(/waste the bronze bar/i) > msgW0, 15);
        await q.converse([/yes, i'd like to try/i], () => !q.dialogOpen(), 20);
        await q.waitUntil(() => q.has(ID.dartTip) || q.msgCount(/waste the bronze bar/i) > msgW0, 16);
        await closeDlg();
    }
    for (let i = 0; i < 20 && !q.has(ID.dart) && q.cnt(ID.feather) >= 10; i++) {
        await closeDlg();
        const f0 = q.cnt(ID.feather);
        await (i % 2 === 0 ? q.useOnItem(ID.feather, ID.dartTip) : q.useOnItem(ID.dartTip, ID.feather));
        await q.waitUntil(() => q.dialogOpen() || q.has(ID.dart), 6);
        await q.converse([], () => q.has(ID.dart) || q.cnt(ID.feather) < f0 || !q.dialogOpen(), 30);
        await waitTicks(q.s, 2);
    }
    await closeDlg();
    await q.step('tent out', () => q.opLoc(ttLoc(TT.TENT_DOOR), 1), () => z() <= 3045, 10, 4);
    await q.talk('shabim dart', /^al shabim$/i, [], () => q.has(ID.pineapple), TT.SHABIM, 80);

    await ttGateIn();
    await mineIn();
    await q.walk('to cave guard 2', [{ x: 3280, z: 9415, tol: 1 }]);
    await q.talk('pineapple guard', /^mercenary$/i, [], () => !q.has(ID.pineapple) && q.sawText(/a deal's a deal/i), { x: 3280, z: 9415 }, 60);
    await q.walk('to cave w', [{ x: TT.CAVE_W.x - 1, z: TT.CAVE_W.z, tol: 0 }]);
    await q.step('cave east', () => q.opLoc(ttLoc(TT.CAVE_W), 1), () => x() >= 3285, 12, 4);
    await waitTicks(q.s, 2);

    await q.walk('to barrels', [{ x: 3302, z: 9418, tol: 1 }]);
    await locTalk('empty barrel', () => { const b = q.findLoc(l => l.id === 2681 && Math.abs(l.x - 3303) <= 3 && Math.abs(l.z - 9417) <= 3) ?? TT.LOW_BARREL; return q.opLoc(b, q.opIndex(b, /search|take/i) === 1 ? 2 : q.opIndex(b, /search|take/i)); }, [/yeah, cool/i], () => q.has(ID.barrel));
    await locTalk('low cart', () => { const c = ttLoc(TT.LOW_CART); return q.opLoc(c, q.opIndex(c, /search/i) === 1 ? 2 : q.opIndex(c, /search/i)); }, [/yes, of course/i], () => z() >= 9428 && x() >= 3310, 15);
    await q.walk('to ana', [{ x: TT.ANA.x, z: TT.ANA.z - 1, tol: 3 }]);
    await q.step('ana barrel', () => { const n = q.npc(/^ana$/i); return n ? q.useOnNpc(ID.barrel, n) : q.waitTicks(1); }, () => q.has(ID.ana), 20, 4);
    await closeDlg();
    await q.walk('to ana cart', [{ x: 3319, z: 9431, tol: 1 }]);
    await q.step('ana in cart', () => q.useOnLoc(ID.ana, ttLoc(TT.ANA_CART)), () => !q.has(ID.ana), 12, 3);
    await waitTicks(q.s, 4);
    await locTalk('cart back', () => { const c = ttLoc(TT.ANA_CART); return q.opLoc(c, q.opIndex(c, /search/i) === 1 ? 2 : q.opIndex(c, /search/i)); }, [/yes, of course/i], () => z() <= 9420, 15);
    await locTalk('ana barrel 2', () => { const b = q.findLoc(l => l.id === 2681 && Math.abs(l.x - 3303) <= 3 && Math.abs(l.z - 9417) <= 3) ?? TT.LOW_BARREL; return q.opLoc(b, q.opIndex(b, /search|take/i) === 1 ? 2 : q.opIndex(b, /search|take/i)); }, [], () => q.has(ID.ana));
    await q.walk('to lift', [{ x: TT.LIFT.x, z: TT.LIFT.z - 1, tol: 1 }]);
    await locTalk('lift', () => q.useOnLoc(ID.ana, ttLoc(TT.LIFT)), [/yes please/i, /very gregarious/i], () => !q.has(ID.ana) && q.sawText(/no one operating the lift/i));
    await q.walk('to cave e back', [{ x: TT.CAVE_E.x + 1, z: TT.CAVE_E.z, tol: 0 }]);
    await q.step('cave west', () => q.opLoc(ttLoc(TT.CAVE_E), 1), () => x() <= 3279, 12, 4);
    await waitTicks(q.s, 2);
    await mineOut();
    await q.walk('to winch', [{ x: 3280, z: 3018, tol: 0 }]);
    await locTalk('winch', () => { const w = ttLoc(TT.WINCH); return q.opLoc(w, q.opIndex(w, /operate|pull|use/i) === 1 ? 2 : q.opIndex(w, /operate|pull|use/i)); }, [], () => q.sawText(/get me out of here/i));
    await locTalk('up barrel', () => { const b = ttLoc(TT.UP_BARREL); return q.opLoc(b, q.opIndex(b, /search/i) === 1 ? 2 : q.opIndex(b, /search/i)); }, [], () => q.has(ID.ana));
    await q.walk('to upper cart', [{ x: TT.CART.x - 1, z: TT.CART.z, tol: 1 }]);
    await locTalk('ana upper cart', () => q.useOnLoc(ID.ana, ttLoc(TT.CART)), [], () => !q.has(ID.ana));
    await q.talk('driver', /^mine cart driver$/i, [/^nice cart/i, /one wagon wheel/i, /one good turn/i, /fired\.\.\. no, shot/i, /in for a penny/i, /it's like this/i, /prison riot/i, /you can't leave me here/i],
        () => q.sawText(/jump in the cart then/i), { x: 3287, z: 3022 }, 80);
    await locTalk('ride out', () => { const c = ttLoc(TT.CART); return q.opLoc(c, q.opIndex(c, /search/i) === 1 ? 2 : q.opIndex(c, /search/i)); }, [/yes, i'll get on/i], () => q.has(ID.ana) && x() < 3270);

    // Irena completion: Pick 1x Agility (-> 68 Agility) + 1x Smithing (-> 87 Smithing)!
    await q.walk('to irena end', [{ x: TT.IRENA.x, z: TT.IRENA.z - 1, tol: 2 }]);
    let pickedAgil = false;
    const rewardPicks = async () => {
        for (let t = 0; t < 160 && (questStateOf(q, 'The Tourist Trap') !== 'complete' || q.dialogOpen()); t++) {
            const d: any = q.s.sdk.getDialog();
            if (d?.isOpen && !d.isWaiting) {
                const opts: any[] = d.options ?? [];
                if (opts.length > 0) {
                    const ag = opts.find((o: any) => /^agility/i.test(o.text ?? ''));
                    const sm = opts.find((o: any) => /^smithing/i.test(o.text ?? ''));
                    if (!pickedAgil && ag) {
                        pickedAgil = true;
                        await q.s.sdk.sendClickDialog(ag.index);
                        await waitTicks(q.s, 2);
                        continue;
                    }
                    if (pickedAgil && sm) {
                        await q.s.sdk.sendClickDialog(sm.index);
                        await waitTicks(q.s, 2);
                        continue;
                    }
                    await q.s.sdk.sendClickDialog(opts[0].index ?? 0);
                } else {
                    await q.s.sdk.sendClickDialog(0);
                }
            }
            await waitTicks(q.s, 1);
        }
    };
    if (!q.dialogOpen()) {
        const irNpc = q.npc(/^irena$/i);
        if (irNpc) await q.talkTo(irNpc);
    }
    await rewardPicks();
    await closeDlg();

    // Walk north back through Shantay Pass -> Al Kharid Bank (deposit Tourist Trap gear -> clean Sweep 5 Exit Checkpoint!)
    await q.walk('to shantay north exit', [{ x: 3304, z: 3115, tol: 1 }]);
    await q.step('cross shantay north', () => q.opLoc(q.findLoc(l => /shantay pass/i.test(l.name ?? '')) ?? { id: 2804, x: 3304, z: 3117 }, 1), () => z() >= 3118, 12, 4);
    await q.walk('to al kharid bank end s5', [{ x: 3269, z: 3167, tol: 2 }]);
    await openBankChecked(q);
    await depositAllExceptIds(q, new Set([ID.coins, ...GAMES_NECKS, ...DUEL_RINGS, ID.goldRing]));
    const bkEnd: any[] = q.st()?.bank?.items ?? [];
    const endW: Array<{ id: number; amount: number }> = [];
    const heldGamesNeck = GAMES_NECKS.find(id => q.has(id));
    if (!heldGamesNeck) {
        const bankGn = GAMES_NECKS.find(id => bkEnd.some((b: any) => b.id === id && b.count >= 1));
        if (bankGn) endW.push({ id: bankGn, amount: 1 });
    }
    const heldDuelRing = DUEL_RINGS.find(id => q.has(id));
    if (!heldDuelRing) {
        const bankDr = DUEL_RINGS.find(id => bkEnd.some((b: any) => b.id === id && b.count >= 1));
        if (bankDr) endW.push({ id: bankDr, amount: 1 });
    }
    if (!q.has(ID.goldRing) && bkEnd.some((b: any) => b.id === ID.goldRing && b.count >= 1)) {
        endW.push({ id: ID.goldRing, amount: 1 });
    }
    if (endW.length > 0) await withdrawIds(q, endW);
    await closeBankChecked(q);

    logCheckpoint(q, SWEEP, tracker, {
        expectedQp: 57,
        expectedCompleted: [
            "Cook's Assistant", 'Sheep Shearer', 'The Restless Ghost',
            'Rune Mysteries Quest', 'Romeo & Juliet', 'Shield of Arrav', 'Ernest the Chicken',
            "Witch's Potion", "Doric's Quest", 'Druidic Ritual', 'Imp Catcher',
            'Hazeel Cult', 'Clock Tower', "Monk's Friend", 'Sheep Herder',
            'Plague City', 'Waterfall Quest', 'Fight Arena', 'Tree Gnome Village',
            'Demon Slayer', "Gertrude's Cat", "Pirate's Treasure", 'Goblin Diplomacy',
            "Black Knight's Fortress", "The Knight's Sword", 'Vampire Slayer',
            'Prince Ali Rescue', 'The Tourist Trap',
        ],
        expectedStarted: ['Lost City', 'Priest in Peril', 'Temple of Ikov', 'Biohazard', 'Dwarf Cannon'],
        expectedMinLevels: {
            Attack: 99, Smithing: 87, Strength: 83, Agility: 68, Mining: 65, Thieving: 64,
            Woodcutting: 56, Cooking: 54, Magic: 50, Prayer: 47, Crafting: 38,
            Herblore: 28, Ranged: 15, Fletching: 12,
        },
    });

    await safeEndQuest(q, true, `Sweep 5 complete ticks=${q.T()}`);
} catch (e) {
    if (e instanceof Error && e.stack) console.error(e.stack);
    recordDiscrepancy(SWEEP, 'Sweep 5 Execution Error', 'Clean completion', String(e), 'bug', q.T());
    await safeEscapeCombat(q.s);
    await safeFailQuest(q, String(e));
}

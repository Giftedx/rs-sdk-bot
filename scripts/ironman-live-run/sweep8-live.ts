// Strict Ironman live run, quest sweep 8 (stage module for run-module.ts): its receipt passes at 106 quest points or
// more (stage-receipt.ts).

import { componentId } from '../../packages/core/src/logout';
import { productionStopRequested } from '../../packages/core/src/production-life';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { catchScorpion, watchScorpionPoison } from '../../scripts/generated/quest-scorpion';
import type { RunnerContext, QuestCtx } from '../ironman-live-test/runner';
import {
    SHARP_SLASH_WEAPONS,
    WILDY_LUNDAIL_COIN_CAP,
    PICKAXE_IDS,
    batchProcess5PerTick,
    bestOwnedPickaxeId,
    buyAcrossShopsFallback,
    buyShopResilient,
    checkAndCurePoison,
    combatCastOrMelee,
    createOwnKillLootGuard,
    ensureBestPickaxe,
    fastKillAndLoot,
    fastMineRock,
    fastThieveKnight,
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
import {
    attachTracker,
    closeBankChecked,
    depositAllExceptIds,
    dropAllId,
    equipById,
    itemId,
    logCheckpoint,
    openBankChecked,
    questStateOf,
    recordDiscrepancy,
    skillLvl,
    withdrawIds,
} from '../ironman-live-test/audit-helpers';

const SWEEP = 8;

const ID = {
    coins: itemId('coins'),
    // Jewellery & travel
    gamesNeck: [3853, 3855, 3857, 3859, 3861, 3863, 3865, 3867],
    ringDuel: [2552, 2554, 2556, 2558, 2560, 2562, 2564, 2566],
    goldRing: itemId('gold_ring'),
    // Runes
    air: itemId('airrune'),
    water: itemId('waterrune'),
    earth: itemId('earthrune'),
    fire: itemId('firerune'),
    mind: itemId('mindrune'),
    chaos: itemId('chaosrune'),
    death: itemId('deathrune'),
    blood: itemId('bloodrune'),
    law: itemId('lawrune'),
    nature: itemId('naturerune'),
    cosmic: itemId('cosmicrune'),
    // Gear & weapons
    staffAir: itemId('staff_of_air'),
    staffFire: itemId('staff_of_fire'),
    battlestaff: 1391,
    excalibur: itemId('excalibur'),
    silverlight: itemId('silverlight'),
    dragonShield: itemId('antidragonbreathshield'),
    iceGloves: itemId('ice_gloves'),
    zamorakCape: itemId('zamorak_cape'),
    zamorakStaff: itemId('zamorak_staff'),
    blackHelm: itemId('black_full_helm'),
    blackBody: itemId('black_platebody'),
    blackLegs: itemId('black_platelegs'),
    runePlatelegs: 1079,
    runePlatebody: 1127,
    dragonLong: 1305,
    dragonDagger: 1215,
    dragonBattleaxe: 1377,
    dragonMace: 1434,
    dhideBody: 1135,
    dhideChaps: 1099,
    dhideVambs: 1065,
    monkTop: 544,
    monkBottom: 542,
    shortbow: itemId('shortbow'),
    ironArrow: 884,
    bronzeArrow: 882,
    // Tools
    bronzeAxe: itemId('bronze_axe'),
    steelAxe: itemId('steel_axe'),
    pickaxe: itemId('bronze_pickaxe'),
    knife: itemId('knife'),
    tinderbox: itemId('tinderbox'),
    hammer: itemId('hammer'),
    spade: itemId('spade'),
    chisel: itemId('chisel'),
    rod: itemId('fishing_rod'),
    flyRod: 309,
    bait: itemId('fishing_bait'),
    feather: 314,
    net: itemId('net'),
    pestle: itemId('pestle_and_mortar'),
    bucket: itemId('bucket_empty'),
    bucketWater: itemId('bucket_water'),
    vialEmpty: itemId('vial_empty'),
    vialWater: itemId('vial_water'),
    rope: itemId('rope'),
    litCandle: itemId('lit_candle'),
    bronzeWire: itemId('bronzecraftwire'),
    // Food & potions
    bread: itemId('bread'),
    trout: itemId('trout'),
    rawTrout: itemId('raw_trout'),
    rawSalmon: itemId('raw_salmon'),
    lobster: itemId('lobster'),
    swordfish: itemId('swordfish'),
    shark: 385,
    cake: 1891,
    cake23: 1893,
    cakeSlice: 1895,
    chocolateSlice: 1901,
    antipoison1: 179,
    antipoison3: 175,
    harralander: itemId('harralander'),
    harralanderUnf: 97,
    ranarr: itemId('ranarr_weed'),
    ranarrUnf: 99,
    snapeGrass: itemId('snape_grass'),
    prayerPot3: 139,
    prayerPot2: 141,
    prayerPot1: 143,
    prayerPot4: 2434,
    toadflax: itemId('toadflax'),
    toadflaxUnf: 3002,
    toadLegs: itemId('toads_legs'),
    agilityPot3: 3034,
    agilityPot2: 3036,
    agilityPot1: 3038,
    agilityPot4: 3032,
    // Skilling / metals
    ironOre: itemId('iron_ore'),
    coal: itemId('coal'),
    ironBar: itemId('iron_bar'),
    steelBar: itemId('steel_bar'),
    bronzeBar: itemId('bronze_bar'),
    clay: itemId('clay'),
    softClay: itemId('softclay'),
    logs: itemId('logs'),
    bones: itemId('bones'),
    plank: itemId('plank'),
    nails: itemId('nails'),
    seaweed: itemId('seaweed'),
    bucketSand: itemId('bucket_sand'),
    glassPipe: itemId('glassblowingpipe'),
    dustyKey: itemId('dusty_key'),
    barcrawlCard: itemId('barcrawl_card'),
    // Death Plateau
    asgarnianAle: itemId('asgarnian_ale'),
    premadeBlurberry: 2028,
    blurberry: 2064,
    iou: 3103,
    combo: 3102,
    dpMap: 3104,
    climbingBoots: 3105,
    spikedBoots: 3107,
    dpCert: 3114,
    // Merlin's & Grail
    insectRepellent: 28,
    bucketWax: 30,
    cakeTin: 1887,
    unlitBlackCandle: 38,
    litBlackCandle: 32,
    batBones: 530,
    napkin: 15,
    whistle: 16,
    bell: 17,
    grail: 19,
    // Lost City
    dramenBranch: 771,
    dramenStaff: 772,
    // Jungle Potion
    snakeWeedU: 1525, snakeWeedC: 1526,
    ardrigalU: 1527, ardrigalC: 1528,
    sitoU: 1529, sitoC: 1530,
    volenciaU: 1531, volenciaC: 1532,
    roguesU: 1533, roguesC: 1534,
    // Shilo Village
    belt: 625,
    zbones: 610,
    shard: 604,
    boneKey: 605,
    tattered: 607,
    crumpled: 608,
    pommel: 623,
    crystal: 611,
    zqNotes: 624,
    ibeads: 618,
    dbeads: 616,
    corpse: 609,
    // TBWT
    rawK: 3142,
    poorK: 3146,
    burntK: 3148,
    pPaste: 3153,
    ironSpear: 1239,
    kpSpear: 3171,
    jogreBones: 3125,
    burntJogre: 3127,
    jogrePaste: 3128,
    marinade: 3130,
    kji: 3150,
    kjiPaste: 3155,
    shrimp: 317,
    monkeyCorpse: 3166,
    monkeySkin: 3167,
    sandwich: 3168,
    banana: 1963,
    slicedBanana: 3162,
    karamjaRum: 431,
    bananaRum: 3164,
    loadedVessel: 3159,
    vessel: 3157,
    manual: 3161,
    runeSpearKp: 3175,
    // Dragon Slayer
    melzarKey: 1542,
    redKey: 1543,
    orangeKey: 1544,
    yellowKey: 1545,
    blueKey: 1546,
    magentaKey: 1547,
    greenKey: 1548,
    part1: 1535,
    part2: 1536,
    part3: 1537,
    dragonMap: 1538,
    silk: 950,
    bowlUnfired: 1791,
    lobsterPot: 301,
    mindBomb: 1907,
    // Scorpion Catcher
    cageEmpty: 456,
    cageFull: 463,
    // Hero's Quest
    slime: 1581,
    blamishOil: 1582,
    oilyRod: 1585,
    fireFeather: 1583,
    rawEel: 2148,
    eel: 2149,
    idPapers: 1584,
    miscKey: 1586,
    gripKeys: 1588,
    candlestick: 1577,
    armband: 1579,
    oakShortbow: 843,
    tuna: 361,
    uncutDiamond: 1617,
    diamond: 1601,
    diamondAmuletU: 1681,
    diamondAmulet: 1700,
    amuletPower: 1731,
    diamondRing: 1643,
    ringLife: 2570,
    amuletMould: 1595,
    ringMould: 1592,
    ballWool: 1759,
    goldBar: 2357,
};

const PRAYER_POTS = [ID.prayerPot4, ID.prayerPot3, ID.prayerPot2, ID.prayerPot1];
const ANTIPOISONS = [2448, 181, 183, 185, 2446, ID.antipoison3, 177, ID.antipoison1];
const PFMAGIC = 12;
const PFM = 14;

const ALL_BANK_SHILO_GEMS = [1617, 1619, 1621, 1623, 1625, 1627, 1629, 1601, 1603, 1605, 1607, 1609, 1611, 1613];

export async function run(ctx: RunnerContext): Promise<void> {
    const MAIN_NAME = ctx.account;
    const ALT_NAME = ctx.alt ?? 'Mightyrod';

    let qAlt: QuestCtx | undefined;
    const q = await ctx.openQuest({
        name: MAIN_NAME,
        cap: 65000,
        eatAt: 32,
        food: [ID.swordfish, ID.lobster, ID.tuna, ID.cake, ID.cake23, ID.cakeSlice, ID.chocolateSlice],
        reservedFood: {
            [ID.bread]: 11,
            [ID.trout]: 10,
            [ID.rawEel]: 2,
            [ID.eel]: 1,
            [ID.poorK]: 1,
            [ID.banana]: 1,
            [ID.shrimp]: 1,
        },
        lumbridgeOk: true,
        burst: true,
        stop: () => productionStopRequested(MAIN_NAME),
        others: () => (qAlt ? [qAlt.s] : []),
    });
    const tracker = attachTracker(q);
    let offBankCache = () => {};

    try {
        // ---- Shared Helpers ----
        const x = () => q.pos()?.worldX ?? 0;
        const z = () => q.pos()?.worldZ ?? 0;
        const lvl = () => q.lvl();
        const closeDlg = async () => { if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 12); };
        const worn = (id: number) => (q.st()?.equipment ?? []).some((e: any) => e?.id === id);
        const heldOrWorn = (id: number) => q.has(id) || worn(id);
        const findAny = (ids: readonly number[]) => ids.find(id => q.has(id));
        const wear = async (id: number) => {
            if (worn(id)) return;
            await equipById(q, id);
        };
        const unwear = async (id: number) => {
            const e = (q.st()?.equipment ?? []).find((k: any) => k?.id === id);
            if (!e) return;
            await q.step(`remove ${id}`, () => q.s.direct({ type: 'useEquipmentItem', slot: e.slot, optionIndex: 1, reason: 'SDK' }), () => !worn(id), 4, 3);
        };
        const unwearAll = async () => {
            const equipped = [...(q.st()?.equipment ?? [])];
            if (equipped.length === 0) return;
            await batchProcess5PerTick(q, equipped, (eq: any) =>
                q.s.direct({ type: 'useEquipmentItem', slot: eq.slot, optionIndex: 1, reason: 'SDK 5/t unequip' }));
        };
        const pPts = () => q.st()?.prayers?.prayerPoints ?? 0;
        const prayOn = (idx: number) => !!q.st()?.prayers?.activePrayers?.[idx];
        const setPray = async (idx: number, on: boolean) => {
            if (prayOn(idx) === on || (on && pPts() <= 0)) return;
            await q.step(`pray ${idx} ${on ? 'on' : 'off'}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: idx, reason: 'SDK' }), () => prayOn(idx) === on || (on && pPts() <= 0), 3, 3);
        };
        const setPfm = (on: boolean) => setPray(PFM, on);
        const setPfMagic = (on: boolean) => setPray(PFMAGIC, on);
        const lootGuard = createOwnKillLootGuard();
        const ground = (id: number, allowUnreachable = false): any => {
            lootGuard.observe(q.st(), q.T());
            return lootGuard.findSafeLoot(q.st(), id, q.T(), allowUnreachable ? { allowUnreachable: true } : {});
        };
        const pickup = async (label: string, id: number, ticks = 15, tries = 5, allowUnreachable = false) => {
            const c0 = q.cnt(id);
            await q.step(label, async () => {
                lootGuard.observe(q.st(), q.T());
                const g = ground(id, allowUnreachable);
                return g ? q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' }) : q.waitTicks(1);
            }, () => q.cnt(id) > c0, ticks, tries);
        };
        let cachedBankItems: any[] = [];
        const syncBankCache = () => {
            const st = q.st();
            if (st?.bank?.isOpen && Array.isArray(st.bank.items)) {
                cachedBankItems = st.bank.items.map((b: any) => ({ ...b }));
            }
        };
        offBankCache = q.s.onTick(() => {
            syncBankCache();
            void checkAndCurePoison(q);
        });
        const liveBankItems = (): any[] => {
            syncBankCache();
            const st = q.st();
            return st?.bank?.isOpen ? (st.bank.items ?? []) : cachedBankItems;
        };
        const bankTotal = (ids: number | readonly number[]): number => {
            const arr = Array.isArray(ids) ? ids : [ids];
            const bankItems = liveBankItems();
            let sum = 0;
            for (const id of arr) {
                sum += q.cnt(id) + (worn(id) ? 1 : 0);
                sum += bankItems.filter(b => b.id === id).reduce((a, b) => a + (b.count ?? 0), 0);
            }
            return sum;
        };
        const clampedRune = (id: number, want: number): Array<{ id: number; amount: number }> => {
            const amt = Math.min(want, bankTotal(id));
            return amt > 0 ? [{ id, amount: amt }] : [];
        };
        const foodPlan = (target: number, preferHigh = false): Array<{ id: number; amount: number }> => {
            const order = preferHigh ? [ID.swordfish, ID.lobster, ID.tuna, ID.cake] : [ID.cake, ID.tuna, ID.lobster, ID.swordfish];
            const out: Array<{ id: number; amount: number }> = [];
            let rem = target;
            const bankItems = liveBankItems();
            for (const id of order) {
                if (rem <= 0) break;
                const avail = Math.min(rem, bankItems.filter((b: any) => b.id === id).reduce((a: number, b: any) => a + (b.count ?? 0), 0));
                if (avail > 0) { out.push({ id, amount: avail }); rem -= avail; }
            }
            return out;
        };
        const safeWithdraw = async (items: Array<{ id: number; amount: number }>) => {
            for (const item of items) {
                const cur = q.cnt(item.id) + ((q.st()?.equipment ?? []).some((e: any) => e?.id === item.id) ? 1 : 0);
                const need = Math.max(0, item.amount - cur);
                if (need === 0) continue;
                if (need >= 2 && need <= 4) {
                    for (let k = cur + 1; k <= item.amount; k++) {
                        await withdrawIds(q, [{ id: item.id, amount: k }]);
                        await waitTicks(q.s, 1);
                    }
                } else {
                    try {
                        await withdrawIds(q, [item]);
                    } catch {
                        await closeBankChecked(q);
                        await waitTicks(q.s, 2);
                        await openBankChecked(q);
                        await withdrawIds(q, [item]);
                    }
                    await waitTicks(q.s, 2);
                }
            }
        };
        const withdrawFirstAvailable = async (ids: readonly number[], amountEach = 1): Promise<number | undefined> => {
            const held = findAny(ids);
            if (held !== undefined) return held;
            await openBankChecked(q);
            const bankItems: any[] = q.st()?.bank?.items ?? [];
            for (const id of ids) {
                const b = bankItems.find(k => k.id === id && k.count >= amountEach);
                if (b) {
                    await withdrawIds(q, [{ id, amount: amountEach }]);
                    return id;
                }
            }
            return undefined;
        };
        const tele = (label: string, comp: string, tx: number, tz: number, opts?: Parameters<typeof safeTeleWithStaff>[5]) =>
            safeTeleWithStaff(q, label, comp, tx, tz, opts);
        const rubGamesNecklaceToBurthorpe = async () => {
            const gn = findAny(ID.gamesNeck);
            if (!gn) throw new Error('Missing Games necklace');
            const op = (q.inv().find((i: any) => i.id === gn)?.optionsWithIndex ?? []).find((o: any) => /rub/i.test(o.text))?.opIndex ?? 4;
            await q.step('rub games necklace', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(gn)!, optionIndex: op, reason: 'SDK' }), () => q.near(2207, 4940, 8) || q.dialogOpen(), 10, 4);
            if (q.dialogOpen()) await q.converse([/burthorpe/i], () => q.near(2207, 4940, 8) && !q.dialogOpen(), 12);
            await q.walk('to games stairs', [{ x: 2207, z: 4936, tol: 1 }]);
            await q.climb('games stairs up', () => q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => z() < 4000);
        };
        const rubDuelToCastleWars = async () => {
            const rd = findAny(ID.ringDuel);
            if (!rd) throw new Error('Missing Ring of dueling');
            const op = (q.inv().find((i: any) => i.id === rd)?.optionsWithIndex ?? []).find((o: any) => /rub/i.test(o.text))?.opIndex ?? 4;
            await q.step('rub duel cw', async () => {
                await q.s.direct({ type: 'useInventoryItem', slot: q.slot(rd)!, optionIndex: op, reason: 'SDK' });
                await q.waitUntil(() => q.dialogOpen(), 6);
                if (q.dialogOpen()) await q.converse([/castle wars/i], () => q.near(2440, 3090, 12) && !q.dialogOpen(), 12);
            }, () => q.near(2440, 3090, 12), 12, 3);
        };
        const gangplank = () => q.findLoc(l => /gangplank/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).length > 0 && l.distance <= 8);
        const sail = async (label: string, re: RegExp, pats: RegExp[], at: { x: number; z: number }, deck: { x: number; z: number }): Promise<void> => {
            await q.talk(label, re, pats, () => q.near(deck.x, deck.z, 8), at, 60);
            await closeDlg();
            if (lvl() === 1) await q.climb(`${label} disembark`, gangplank, /cross|walk|disembark/i, () => lvl() === 0, 5);
        };
        const rechargeArdougneAltar = async () => {
            await rechargePrayerOptimal(q, { fallbackAltar: { id: 409, x: 2617, z: 3309, standX: 2617, standZ: 3308 } });
        };
        const rechargeVarrockAltar = async () => {
            await rechargePrayerOptimal(q, { fallbackAltar: { id: 409, x: 3253, z: 3486, standX: 3253, standZ: 3487 } });
        };
        const stairs = (re: RegExp, at: { x: number; z: number }, r = 8) => () =>
            q.findLoc(l => /stair|ladder|trapdoor/i.test(l.name ?? '') && Math.max(Math.abs(l.x - at.x), Math.abs(l.z - at.z)) <= r && (l.optionsWithIndex ?? []).some((o: any) => re.test(o.text)));

        const msgSince = (re: RegExp, t: number) =>
            (q.st()?.gameMessages ?? []).some((m: any) => m.type === 0 && m.tick >= t && re.test(m.text));
        const crossBridge = async (tx: number, tz: number, tol: number): Promise<boolean> => {
            const t0 = q.s.tick();
            for (let i = 0; i < 40 && !q.near(tx, tz, tol); i++) {
                await q.guard('cairn bridge');
                if (msgSince(/^you fall!/i, t0)) {
                    await q.waitUntil(() => msgSince(/nearly drowned/i, t0), 30);
                    await waitTicks(q.s, 2);
                    return false;
                }
                if (i % 5 === 0) await q.s.direct({ type: 'walkTo', x: tx, z: tz, running: true, reason: 'SDK' });
                await waitTicks(q.s, 1);
            }
            return true;
        };
        const catherbyRestockLobsters = async (needCount: number, keepIds: number[]) => {
            if (needCount <= 0) return;
            await q.walk('to catherby bank pre-lobs', [{ x: 2809, z: 3441, tol: 2 }]);
            await openBankChecked(q);
            await depositAllExceptIds(q, new Set([...keepIds, ID.lobsterPot]));
            if (!q.has(ID.lobsterPot) && bankTotal(ID.lobsterPot) > 0) await withdrawIds(q, [{ id: ID.lobsterPot, amount: 1 }]);
            await closeBankChecked(q);
            if (!q.has(ID.lobsterPot)) {
                await q.walk('to harry lobster pot', [{ x: 2834, z: 3445, tol: 2 }]);
                await buyAcrossShopsFallback(
                    q,
                    [{ npc: /^harry$/i }, { npc: /^gerrant$/i, walkTo: () => tele('fally gerrant pot', 'magic:falador_teleport', 2965, 3378).then(() => q.walk('to gerrant pot', [{ x: 3013, z: 3225, tol: 2 }])) }],
                    [{ nameOrRe: /lobster pot/i, id: ID.lobsterPot, wantTotal: 1, stackable: false }],
                );
            }
            let cookedSoFar = 0;
            const targetCook = needCount + 2;
            const rawId = itemId('raw_lobster');
            const rangeL = () => q.findLoc(l => /^(range|cooking range)$/i.test(l.name ?? '') && l.x === 2817 && l.z === 3443)
                ?? q.findLoc(l => /range|stove/i.test(l.name ?? '') && l.reachable !== false);
            while (cookedSoFar < needCount) {
                const batch = Math.min(24 - q.inv().length, Math.max(10, targetCook - cookedSoFar));
                await q.walk('to catherby lobster spot', [{ x: 2840, z: 3432, tol: 3 }]);
                let lf = -100;
                while (q.cnt(rawId) < batch && q.inv().length < 27) {
                    await q.guard('fish catherby lobster');
                    if (q.T() - lf >= 12) {
                        const sp = (q.st()?.nearbyNpcs ?? []).find((n: any) => /fishing spot/i.test(n.name ?? '') && (n.optionsWithIndex ?? []).some((o: any) => /^cage$/i.test(o.text ?? '')));
                        if (sp) {
                            lf = q.T();
                            const op = sp.optionsWithIndex?.find((o: any) => /^cage$/i.test(o.text ?? ''))?.opIndex ?? 1;
                            await q.s.direct({ type: 'interactNpc', npcIndex: sp.index, optionIndex: op, reason: 'SDK' });
                        }
                    }
                    await waitTicks(q.s, 1);
                }
                await q.walk('to catherby range lobs', [{ x: 2816, z: 3443, tol: 0 }]);
                while (q.has(rawId)) {
                    const b = q.cnt(rawId);
                    await q.step('cook lobster', () => { const r = rangeL(); return r ? q.useOnLoc(rawId, r) : q.waitTicks(1); }, () => q.cnt(rawId) < b || q.dialogOpen(), 10, 3);
                    if (q.dialogOpen()) await q.converse([/cook/i], () => !q.dialogOpen(), 8);
                }
                for (const bi of q.inv().filter((i: any) => /burnt/i.test(i.name ?? ''))) await dropAllId(q, bi.id);
                cookedSoFar += q.cnt(ID.lobster);
                await q.walk('to catherby bank post lobs', [{ x: 2809, z: 3441, tol: 2 }]);
                await openBankChecked(q);
                await depositAllExceptIds(q, new Set([...keepIds, ID.lobsterPot]));
                await closeBankChecked(q);
            }
        };
        const slashWebThrough = async (label: string, wx: number, wz: number, tx: number, tz: number, arriveCheck: () => boolean) => {
            for (let i = 0; i < 24 && !arriveCheck(); i++) {
                await q.guard(label);
                const w = q.findLoc(l => /web/i.test(l.name ?? '') && Math.abs(l.x - wx) <= 1 && Math.abs(l.z - wz) <= 1 && (l.optionsWithIndex ?? []).some((o: any) => /slash/i.test(o.text)));
                if (w) {
                    const hasSharp = SHARP_SLASH_WEAPONS.some(id => heldOrWorn(id));
                    if (hasSharp) {
                        const sharpHeld = SHARP_SLASH_WEAPONS.find(id => q.has(id) && !worn(id));
                        if (sharpHeld && !SHARP_SLASH_WEAPONS.some(id => worn(id))) await wear(sharpHeld);
                        await q.opLoc(w, 1);
                    } else {
                        await q.useOnLoc(ID.knife, w);
                    }
                    await q.waitUntil(() => !q.findLoc(l => l.id === w.id && l.x === w.x && l.z === w.z), 6);
                } else {
                    await q.s.direct({ type: 'walkTo', x: tx, z: tz, running: true, reason: 'SDK' });
                    await q.waitUntil(arriveCheck, 8);
                }
            }
            if (!arriveCheck()) throw new Error(`${label} failed at ${x()},${z()}`);
        };
        const pullArdyLever = async () => {
            await q.walk('to ardy lever', [{ x: 2561, z: 3311, tol: 1 }]);
            for (let t = 0; t < 45 && z() <= 3800; t++) {
                await q.guard('pull ardy lever');
                if (q.dialogOpen()) {
                    const d: any = q.s.sdk.getDialog();
                    if (!d.isWaiting) {
                        const yes = (d.options ?? []).find((o: any) => /yes please|yes i'm brave/i.test(o.text ?? ''));
                        await q.s.sdk.sendClickDialog(yes?.index ?? 0);
                    } else {
                        await q.s.sdk.sendClickDialog(0);
                    }
                } else if (t % 3 === 0) {
                    await q.opLoc(q.locAt(2561, 3311) ?? { id: 1814, x: 2561, z: 3311 }, 1);
                }
                await waitTicks(q.s, 1);
            }
            if (z() <= 3800) throw new Error('pull ardy lever failed');
        };
        const buyFromLundail = async () => {
            const foodTotal = () => bankTotal(ID.swordfish) + bankTotal(ID.lobster) + bankTotal(ID.tuna) + bankTotal(ID.cake);
            const hasWebTool = () => bankTotal(ID.knife) >= 1 || SHARP_SLASH_WEAPONS.some(id => bankTotal(id) > 0);
            if (bankTotal(ID.coins) < 30000 || !hasWebTool() || foodTotal() < 4) return;
            try {
                await q.walk('to ardy south bank lundail', [{ x: 2655, z: 3283, tol: 2 }]);
                await openBankChecked(q);
                await depositAllExceptIds(q, new Set());
                await closeBankChecked(q);
                await unwearAll();
                await openBankChecked(q);
                await depositAllExceptIds(q, new Set());
                if (bankTotal(ID.coins) < 30000 || !hasWebTool() || foodTotal() < 4) {
                    await closeBankChecked(q);
                    return;
                }
                const lundailStaffAir = bankTotal(ID.staffAir) > 0 || worn(ID.staffAir);
                const lundailStaffFire = bankTotal(ID.staffFire) > 0 || worn(ID.staffFire);
                const lundailStaffWater = bankTotal(1383) > 0 || worn(1383);
                const lundailTargets = [
                    { nameOrRe: /law rune/i, id: ID.law, wantTotal: Math.max(0, 120 - bankTotal(ID.law)), stackable: true },
                    { nameOrRe: /death rune/i, id: ID.death, wantTotal: Math.max(0, 180 - bankTotal(ID.death)), stackable: true },
                    { nameOrRe: /nature rune/i, id: ID.nature, wantTotal: Math.max(0, 45 - bankTotal(ID.nature)), stackable: true },
                    { nameOrRe: /fire rune/i, id: ID.fire, wantTotal: Math.max(0, (lundailStaffFire ? 150 : 800) - bankTotal(ID.fire)), stackable: true },
                    ...(lundailStaffAir ? [] : [{ nameOrRe: /air rune/i, id: ID.air, wantTotal: Math.max(0, 1000 - bankTotal(ID.air)), stackable: true }]),
                    ...(lundailStaffWater ? [] : [{ nameOrRe: /water rune/i, id: ID.water, wantTotal: Math.max(0, 80 - bankTotal(ID.water)), stackable: true }]),
                    { nameOrRe: /earth rune/i, id: ID.earth, wantTotal: Math.max(0, 50 - bankTotal(ID.earth)), stackable: true },
                    { nameOrRe: /mind rune/i, id: ID.mind, wantTotal: Math.max(0, 400 - bankTotal(ID.mind)), stackable: true },
                    { nameOrRe: /chaos rune/i, id: ID.chaos, wantTotal: Math.max(0, 150 - bankTotal(ID.chaos)), stackable: true },
                ].filter(t => t.wantTotal > 0);
                if (lundailTargets.length === 0) {
                    await closeBankChecked(q);
                    return;
                }
                const sharpBankId = SHARP_SLASH_WEAPONS.find(id => bankTotal(id) > 0);
                await safeWithdraw([
                    ...(sharpBankId ? [{ id: sharpBankId, amount: 1 }] : [{ id: ID.knife, amount: 1 }]),
                    { id: ID.coins, amount: Math.min(WILDY_LUNDAIL_COIN_CAP, bankTotal(ID.coins)) },
                    ...foodPlan(6, true),
                ]);
                await closeBankChecked(q);
                if (sharpBankId && q.has(sharpBankId)) await wear(sharpBankId);
                await rechargeArdougneAltar();
                await setPfMagic(true);
                try {
                    const L_DOWN = { id: 2871, x: 3091, z: 3957 };
                    const L_UP = { id: 2872, x: 2542, z: 4713 };
                    await pullArdyLever();
                    await q.walk('to wildy web 1 lundail', [{ x: 3158, z: 3950, tol: 1 }]);
                    await slashWebThrough('lundail web 1 in', 3158, 3951, 3158, 3952, () => z() >= 3952);
                    await q.walk('to mage bank hut lundail', [{ x: 3129, z: 3957, tol: 2 }, { x: 3111, z: 3955, tol: 2 }, { x: 3096, z: 3957, tol: 1 }]);
                    await slashWebThrough('lundail web 2 in', 3095, 3957, 3094, 3957, () => x() <= 3094);
                    await slashWebThrough('lundail web 3 in', 3093, 3957, 3092, 3957, () => x() <= 3092);
                    await q.climb('lundail ladder down', () => q.locAt(L_DOWN.x, L_DOWN.z) ?? L_DOWN, /climb-down/i, () => z() > 4600);
                    await setPfMagic(false);
                    await q.walk('to lundail cellar', [{ x: 2536, z: 4719, tol: 2 }]);
                    await buyShopResilient(q, /^lundail$/i, lundailTargets);
                    await q.walk('to lundail ladder up', [{ x: 2542, z: 4714, tol: 2 }]);
                    await setPfMagic(true);
                    await q.climb('lundail ladder up', () => q.locAt(L_UP.x, L_UP.z) ?? L_UP, /climb-up/i, () => z() < 4600);
                    await slashWebThrough('lundail web 3 out', 3093, 3957, 3094, 3957, () => x() >= 3094);
                    await slashWebThrough('lundail web 2 out', 3095, 3957, 3096, 3957, () => x() >= 3096);
                    await q.walk('to web 1 out lundail', [{ x: 3111, z: 3955, tol: 2 }, { x: 3129, z: 3957, tol: 2 }, { x: 3158, z: 3952, tol: 1 }]);
                    await slashWebThrough('lundail web 1 out', 3158, 3951, 3158, 3950, () => z() <= 3950);
                    await q.walk('to wildoutlever lundail', [{ x: 3154, z: 3924, tol: 1 }]);
                    await q.step('pull wildoutlever lundail', () => q.opLoc(q.locAt(3153, 3923) ?? { id: 1815, x: 3153, z: 3923 }, 1), () => z() < 3500, 10, 4);
                } finally {
                    await setPfMagic(false);
                }
                await q.walk('to ardy south bank post lundail', [{ x: 2655, z: 3283, tol: 2 }]);
                await openBankChecked(q);
                await depositAllExceptIds(q, new Set([ID.coins]));
                await withdrawIds(q, [
                    ...(bankTotal(ID.coins) > q.cnt(ID.coins) ? [{ id: ID.coins, amount: Math.min(60000, bankTotal(ID.coins)) }] : []),
                    ...clampedRune(ID.law, 20),
                    ...clampedRune(ID.air, 100),
                    ...clampedRune(ID.fire, 50),
                    ...clampedRune(ID.earth, 30),
                    ...clampedRune(ID.water, 30),
                ]);
                await closeBankChecked(q);
            } catch (err) {
                console.log(`WARN buyFromLundail non-fatal error (continuing Step 0): ${err instanceof Error ? err.message : String(err)}`);
            }
        };

        // =========================================================================
        // STEP 0: Entry Reconciliation (Ardougne/Brimhaven), GP/Blood/Food/Smith Prep
        // =========================================================================
        console.log(`[S8] Entry pos=${x()},${z()},${lvl()} qp=${ctx.helpers.sumQp(q).qp} coins=${q.cnt(ID.coins)}`);
        const onEntranaEntry = x() >= 2800 && x() <= 2880 && z() >= 3325 && z() <= 3395;
        const resumeOnEntrana = onEntranaEntry
            && questStateOf(q, "Merlin's Crystal") === 'complete'
            && questStateOf(q, 'Holy Grail') === 'started'
            && q.has(ID.knife) && q.cnt(ID.bucket) >= 3 && q.cnt(ID.death) >= 30;
        const resumeAtPortSarim = q.near(3045, 3245, 35)
            && questStateOf(q, "Merlin's Crystal") === 'complete'
            && questStateOf(q, 'Holy Grail') === 'started'
            && q.has(ID.knife) && q.cnt(ID.bucket) >= 3 && q.cnt(ID.death) >= 30
            && (q.st()?.equipment ?? []).length === 0;
        const resumeAtStep6 = questStateOf(q, 'Dragon Slayer') === 'complete'
            && questStateOf(q, 'Tai Bwo Wannai Trio') === 'complete'
            && questStateOf(q, 'Shilo Village') === 'complete'
            && questStateOf(q, 'Holy Grail') === 'complete'
            && questStateOf(q, 'Lost City') === 'complete';
        const resumeAtStep7 = resumeAtStep6
            && questStateOf(q, 'Scorpion Catcher') === 'complete'
            && questStateOf(q, "Hero's Quest") === 'started';
        const skipPreEntrana = resumeOnEntrana || resumeAtPortSarim || resumeAtStep6;
        if (onEntranaEntry && !resumeOnEntrana) {
            if (q.cnt(ID.law) >= 1 && q.cnt(ID.air) >= 5) {
                await tele('camelot tele leave entrana entry', 'magic:camelot_teleport', 2757, 3478);
            } else {
                await q.walk('to entrana monk leave entry', [{ x: 2835, z: 3336, tol: 3 }]);
                await sail('leave entrana entry', /^monk of entrana$/i, [/yes,? i'm ready to go/i], { x: 2835, z: 3336 }, { x: 3048, z: 3231 });
            }
        }
        const nearestPreBank = () => q.near(3185, 3436, 120)
            ? { x: 3185, z: 3436 }
            : q.near(3013, 3355, 140)
                ? { x: 3013, z: 3355 }
                    : { x: 2655, z: 3283 };
        // (moved nearestPreBank above Step 0 branch)
        let needMind = 0;
        let needAir = 0;
        if (!skipPreEntrana) {
        if (x() >= 2700 && x() <= 2860 && z() >= 3130 && z() <= 3250) {
            await q.walk('to brimhaven customs exit', [{ x: 2772, z: 3229, tol: 2 }]);
            await sail('brimhaven->ardy', /^customs officer$/i, [/can i journey/i, /search away/i, /^ok\.?$/i], { x: 2772, z: 3229 }, { x: 2683, z: 3268 });
        }
        const startedEast = x() >= 2900;
        const entryBank = q.near(2809, 3441, 60)
            ? { x: 2809, z: 3441 }
            : startedEast
                ? (q.near(3185, 3436, 120) ? { x: 3185, z: 3436 } : { x: 3013, z: 3355 })
                : { x: 2655, z: 3283 };
        await q.walk('to entry bank', [{ ...entryBank, tol: 2 }]);
        if (q.has(2875)) {
            recordDiscrepancy(SWEEP, 'Sweep 7 Exit Unbankable Bloated Toad', 'Sweep 7 exits with bankable inventory', 'sweep7.sav holds unbankable Bloated toad (2875); dropping before S8 entry banking', 'detail', q.T());
            await dropAllId(q, 2875);
        }
        await unwearAll();
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([ID.coins]));
        await withdrawIds(q, [
            ...(q.cnt(ID.coins) < 15000 && bankTotal(ID.coins) > q.cnt(ID.coins) ? [{ id: ID.coins, amount: Math.min(60000, bankTotal(ID.coins)) }] : []),
            ...clampedRune(ID.law, 20),
            ...clampedRune(ID.air, 100),
            ...clampedRune(ID.fire, 50),
            ...clampedRune(ID.earth, 30),
            ...clampedRune(ID.water, 30),
        ]);
        const needDeaths = Math.max(0, 180 - bankTotal(ID.death));
        const dpDone = questStateOf(q, 'Death Plateau') === 'complete';
        const needTrout = dpDone ? 0 : Math.max(0, 10 - bankTotal(ID.trout));
        const needIronBar = !dpDone && bankTotal(ID.ironBar) < 1;
        const needNails = bankTotal(ID.nails) < 12;
        const needWire = bankTotal(ID.bronzeWire) < 1;
        needMind = Math.max(0, 1000 - bankTotal(ID.mind));
        needAir = Math.max(0, 2000 - bankTotal(ID.air));
        const needSilk = bankTotal(ID.silk) < 1;
        const needLogs = Math.max(0, 2 - bankTotal(ID.logs));
        const needBones = Math.max(0, 3 - bankTotal(ID.bones));
        const needLobsters = Math.max(0, 60 - (bankTotal(ID.swordfish) + bankTotal(ID.lobster) + bankTotal(ID.tuna)));
        const targetCoins = needDeaths > 100 ? 110000 : 70000;
        const needBankCoins = Math.max(0, targetCoins - bankTotal(ID.coins));
        const hasGames = bankTotal(ID.gamesNeck) > 0;
        if (!hasGames) throw new Error('Sweep 8 requires Games necklace in bank/inv');
        const wantEastFirst = startedEast && needBankCoins === 0;
        await closeBankChecked(q);

        const runMagicGuildAndLundail = async (_allowCharter = false) => {
            const hasStaffAir = bankTotal(ID.staffAir) > 0 || worn(ID.staffAir);
            const hasFireStaff = bankTotal(ID.staffFire) > 0 || worn(ID.staffFire);
            const hasWaterStaff = bankTotal(1383) > 0 || worn(1383);
            const rcAttempt = {
                ...(hasStaffAir ? {} : { air: Math.max(0, 2000 - bankTotal(ID.air)) }),
                fire: Math.max(0, (hasFireStaff ? 150 : 1600) - bankTotal(ID.fire)),
                ...(hasWaterStaff ? {} : { water: Math.max(0, 80 - bankTotal(ID.water)) }),
                earth: Math.max(0, 50 - bankTotal(ID.earth)),
                mind: Math.max(0, 1000 - bankTotal(ID.mind)),
                nature: Math.max(0, 45 - bankTotal(ID.nature)),
                law: Math.max(0, 120 - bankTotal(ID.law)),
            };
            if (Object.values(rcAttempt).some(v => v > 0)) {
                await runecraftRunePack(q, rcAttempt, { reopenBank: false });
            }

            const dBloods = Math.max(0, 220 - bankTotal(ID.blood));
            const dDeaths = Math.max(0, 180 - bankTotal(ID.death));
            const dNature = Math.max(0, 45 - bankTotal(ID.nature));
            const dMind = Math.max(0, 1000 - bankTotal(ID.mind));
            const dAir = hasStaffAir ? 0 : Math.max(0, 2000 - bankTotal(ID.air));
            const dFire = Math.max(0, (hasFireStaff ? 150 : 1600) - bankTotal(ID.fire));
            const dWater = hasWaterStaff ? 0 : Math.max(0, 80 - bankTotal(ID.water));
            const dEarth = Math.max(0, 50 - bankTotal(ID.earth));
            const dLaw = Math.max(0, 120 - bankTotal(ID.law));
            if (dBloods + dDeaths + dNature + dMind + dAir + dFire + dWater + dEarth + dLaw === 0) return;

            if (dBloods > 0) {
                recordDiscrepancy(
                    SWEEP,
                    'Mage Arena Blood Rune Budget (Guide L290 & L321)',
                    'Guide L290 buys 50x Blood runes at Magic Guild in Sweep 7 and L321 casts 100 arena spells in Sweep 8',
                    `Flames of Zamorak (magic_combat_spells.dbrow:520) requires 2 Blood + 4 Fire + 1 Air per cast = 200 Blood runes for 100 casts (Lundail does not sell Blood runes); buying ${dBloods} more Blood runes at Magic Guild (2595,3087,1)`,
                    'bug',
                    q.T(),
                );
            }
            if (dDeaths > 0) {
                recordDiscrepancy(
                    SWEEP,
                    'Sweep 7 Exit Death Rune Stock',
                    'Sweep 8 combat steps require Death runes for Fire Blast',
                    `Entry bank holds only ${180 - dDeaths} Death runes; topping up ${dDeaths} Death runes at Magic Guild (2595,3087,1)`,
                    'detail',
                    q.T(),
                );
            }
            await q.walk('to yanille magic guild outside', [{ x: 2599, z: 3088, tol: 1 }]);
            for (let i = 0; i < 6 && x() >= 2597; i++) {
                const guildDoor = q.findLoc(l => (l.id === 1600 || l.id === 1601) && l.x === 2597 && (l.z === 3087 || l.z === 3088));
                if (guildDoor) await q.opLoc(guildDoor, 1);
                await q.waitUntil(() => x() < 2597 || q.dialogOpen(), 8);
                await closeDlg();
            }
            await q.walk('to yanille magic guild', [{ x: 2595, z: 3087, tol: 2 }]);
            await q.climb('magic guild stairs up', stairs(/climb-up/i, { x: 2591, z: 3092 }, 8), /climb-up/i, () => lvl() === 1);
            await buyShopResilient(q, /^magic store owner$/i, [
                ...(dBloods > 0 ? [{ nameOrRe: /blood rune/i, id: ID.blood, wantTotal: q.cnt(ID.blood) + dBloods, stackable: true }] : []),
                ...(dDeaths > 0 ? [{ nameOrRe: /death rune/i, id: ID.death, wantTotal: q.cnt(ID.death) + dDeaths, stackable: true }] : []),
                ...(dNature > 0 ? [{ nameOrRe: /nature rune/i, id: ID.nature, wantTotal: q.cnt(ID.nature) + dNature, stackable: true }] : []),
                ...(dMind > 0 ? [{ nameOrRe: /mind rune/i, id: ID.mind, wantTotal: q.cnt(ID.mind) + dMind, stackable: true }] : []),
                ...(dAir > 0 ? [{ nameOrRe: /air rune/i, id: ID.air, wantTotal: q.cnt(ID.air) + dAir, stackable: true }] : []),
                ...(dFire > 0 ? [{ nameOrRe: /fire rune/i, id: ID.fire, wantTotal: q.cnt(ID.fire) + dFire, stackable: true }] : []),
                ...(dWater > 0 ? [{ nameOrRe: /water rune/i, id: ID.water, wantTotal: q.cnt(ID.water) + dWater, stackable: true }] : []),
                ...(dEarth > 0 ? [{ nameOrRe: /earth rune/i, id: ID.earth, wantTotal: q.cnt(ID.earth) + dEarth, stackable: true }] : []),
                ...(dLaw > 0 ? [{ nameOrRe: /law rune/i, id: ID.law, wantTotal: q.cnt(ID.law) + dLaw, stackable: true }] : []),
            ]);
            await q.climb('magic guild stairs down', stairs(/climb-down/i, { x: 2591, z: 3092 }, 8), /climb-down/i, () => lvl() === 0);
            const gdOut = q.findLoc(l => /door/i.test(l.name ?? '') && l.x === 2597 && l.z === 3087);
            if (gdOut) await q.openDoor('magic guild door out', 2597, 3087);

            const needCriticalLundail =
                bankTotal(ID.law) < 50
                || bankTotal(ID.death) < 120
                || bankTotal(ID.nature) < 20
                || (!hasStaffAir && bankTotal(ID.air) < 180)
                || (!hasFireStaff && bankTotal(ID.fire) < 250);
            if (needCriticalLundail) {
                await buyFromLundail();
            }

            if (!q.near(2655, 3283, 60)) {
                await tele('ardy tele post magic guild', 'magic:ardougne_teleport', 2661, 3301);
            }
        };

        const runAemadAndBaker = async () => {
            const remVials = Math.max(0, 6 - bankTotal(ID.vialWater));
            const remTinder = bankTotal(ID.tinderbox) < 1;
            const remRope = bankTotal(ID.rope) < 1;
            const remPick = !hasAnyOwnedPickaxe(q);
            const remAxe = bankTotal(ID.logs) < 2 && bankTotal(ID.bronzeAxe) === 0 && bankTotal(ID.steelAxe) === 0 && bankTotal(itemId('iron_axe')) === 0;
            const remBread = Math.max(0, 11 - bankTotal(ID.bread));
            if (remVials > 0 || remTinder || remRope || remPick || remAxe) {
                await q.walk('to ardy aemad prep', [{ x: 2613, z: 3294, tol: 2 }]);
                await buyShopResilient(q, /^aemad$/i, [
                    ...(remVials > 0 ? [{ nameOrRe: /vial of water/i, id: ID.vialWater, wantTotal: q.cnt(ID.vialWater) + remVials, stackable: false }] : []),
                    ...(remPick ? [{ nameOrRe: /bronze pickaxe/i, id: ID.pickaxe, wantTotal: 1, stackable: false }] : []),
                    ...(remTinder ? [{ nameOrRe: /^tinderbox$/i, id: ID.tinderbox, wantTotal: 1, stackable: false }] : []),
                    ...(remRope ? [{ nameOrRe: /^rope$/i, id: ID.rope, wantTotal: 1, stackable: false }] : []),
                    ...(remAxe ? [{ nameOrRe: /iron axe/i, id: itemId('iron_axe'), wantTotal: 1, stackable: false }] : []),
                ]);
                const afterAemadVials = Math.max(0, 6 - bankTotal(ID.vialWater));
                if (afterAemadVials > 0) {
                    console.log(`WARN Aemad Vial of water stock insufficient (still need ${afterAemadVials}/6); non-fatal`);
                }
            }
            if (remBread > 0) {
                await q.walk('to ardy baker shop', [{ x: 2655, z: 3311, tol: 2 }]);
                const bakeBread = Math.min(10, remBread);
                await buyShopResilient(q, /^baker$/i, [
                    { nameOrRe: /^bread$/i, id: ID.bread, wantTotal: q.cnt(ID.bread) + bakeBread, stackable: false },
                ]);
            }
        };

        const runVialsPrep = async () => {
            const stillNeedVials = Math.max(0, 6 - bankTotal(ID.vialWater));
            if (stillNeedVials <= 0) return;
            const b = nearestPreBank();
            await q.walk('to bank pre-vials', [{ ...b, tol: 2 }]);
            await openBankChecked(q);
            await depositAllExceptIds(q, new Set([ID.coins, ID.law, ID.air, ID.fire, ID.water, ID.earth, ID.nature, ID.vialEmpty, ID.vialWater, ID.lobsterPot]));
            const takeEmpty = Math.min(stillNeedVials, bankTotal(ID.vialEmpty) - q.cnt(ID.vialEmpty));
            if (takeEmpty > 0) {
                await withdrawIds(q, [{ id: ID.vialEmpty, amount: q.cnt(ID.vialEmpty) + takeEmpty }]);
            }
            await closeBankChecked(q);
            const needBuyEmpty = Math.max(0, stillNeedVials - q.cnt(ID.vialEmpty));
            if (needBuyEmpty > 0) {
                if (!q.near(2897, 3428, 90)) await tele('fally tele jatix vials', 'magic:falador_teleport', 2965, 3378);
                await q.walk('to jatix taverley', [{ x: 2897, z: 3428, tol: 2 }]);
                await q.talk('jatix shop', /^jatix$/i, [/what are you selling/i], () => !!q.st()?.shop?.isOpen, { x: 2897, z: 3428 }, 40);
                await buyShopResilient(q, /^jatix$/i, [
                    { nameOrRe: /^vial$/i, id: ID.vialEmpty, wantTotal: stillNeedVials, stackable: false },
                ]);
            }
            if (q.has(ID.vialEmpty)) {
                const useFallyFountain = q.near(2966, 3381, 35);
                await q.walk(useFallyFountain ? 'to falador fountain' : 'to taverley fountain', [useFallyFountain ? { x: 2966, z: 3380, tol: 2 } : { x: 2892, z: 3437, tol: 2 }]);
                while (q.has(ID.vialEmpty)) {
                    const vw0 = q.cnt(ID.vialWater);
                    await q.step('fill vial at fountain', () => {
                        const f = q.findLoc(l => /fountain|sink/i.test(l.name ?? '')) ?? (useFallyFountain ? undefined : { id: 879, x: 2891, z: 3438 });
                        return f ? q.useOnLoc(ID.vialEmpty, f) : q.waitTicks(1);
                    }, () => q.cnt(ID.vialWater) > vw0, 10, 4);
                }
            } else {
                console.log(`WARN Jatix stock=0 for Vial (229); remaining vials=${Math.max(0, 6 - bankTotal(ID.vialWater))} deferred to Aemad`);
            }
        };

        const runTroutPrep = async (depositForMine: boolean) => {
            if (needTrout <= 0 || bankTotal(ID.rawTrout) + bankTotal(ID.trout) >= 10) return;
            const minFeathers = Math.max(25, needTrout * 2 + 5);
            if (!q.has(ID.flyRod) || q.cnt(ID.feather) < minFeathers) {
                const b = nearestPreBank();
                await q.walk('to bank pre-trout', [{ ...b, tol: 2 }]);
                await openBankChecked(q);
                const bankFeathers = Math.min(minFeathers, bankTotal(ID.feather));
                await withdrawIds(q, [
                    ...(!q.has(ID.flyRod) && bankTotal(ID.flyRod) >= 1 ? [{ id: ID.flyRod, amount: 1 }] : []),
                    ...(bankFeathers > q.cnt(ID.feather) ? [{ id: ID.feather, amount: bankFeathers }] : []),
                ]);
                await closeBankChecked(q);
            }
            if (!q.has(ID.flyRod) || q.cnt(ID.feather) < minFeathers) {
                if (!q.near(3013, 3225, 140)) await tele('fally tele gerrant fly', 'magic:falador_teleport', 2965, 3378);
                await q.walk('to gerrant fly', [{ x: 3013, z: 3225, tol: 2 }]);
                await buyShopResilient(q, /^gerrant$/i, [
                    ...(!q.has(ID.flyRod) ? [{ nameOrRe: /fly fishing rod/i, id: ID.flyRod, wantTotal: 1, stackable: false }] : []),
                    ...(q.cnt(ID.feather) < minFeathers ? [{ nameOrRe: /^feather$/i, id: ID.feather, wantTotal: minFeathers, stackable: true }] : []),
                ]);
                if (!q.has(ID.flyRod)) throw new Error('Failed buying Fly rod from Gerrant');
                if (q.cnt(ID.feather) < minFeathers) {
                    await q.walk('to lumbridge chickens', [{ x: 3231, z: 3295, tol: 3 }]);
                    for (let t = 0; t < 400 && q.cnt(ID.feather) < minFeathers; t++) {
                        await q.guard('lumbridge chickens feather');
                        lootGuard.observe(q.st(), q.T());
                        if (ground(ID.feather)) {
                            await pickup('pickup chicken feather', ID.feather, 10, 3);
                            continue;
                        }
                        const ch = (q.st()?.nearbyNpcs ?? [])
                            .filter((n: any) => /^chicken$/i.test(n.name ?? '') && n.reachable !== false
                                && (n.optionsWithIndex ?? []).some((o: any) => /^attack$/i.test(o.text ?? '')))
                            .sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99))[0];
                        if (ch) {
                            lootGuard.noteAttacked(q.st(), ch, q.T());
                            const op = ch.optionsWithIndex?.find((o: any) => /^attack$/i.test(o.text ?? ''))?.opIndex ?? 2;
                            await q.s.direct({ type: 'interactNpc', npcIndex: ch.index, optionIndex: op, reason: 'SDK' });
                            await q.waitUntil(() => !!ground(ID.feather), 16);
                        } else {
                            await waitTicks(q.s, 2);
                        }
                    }
                    if (q.cnt(ID.feather) < minFeathers) throw new Error(`Failed getting ${minFeathers} Feathers from Gerrant or Lumbridge Chickens (have ${q.cnt(ID.feather)})`);
                }
            }
            if (!q.near(3108, 3433, 120)) await tele('varrock tele for trout', 'magic:varrock_teleport', 3213, 3424);
            await q.walk('to barb village river', [{ x: 3108, z: 3433, tol: 2 }]);
            let lastFish = -100;
            const wantCrestSalmon = bankTotal(ID.rawSalmon) + bankTotal(329) < 2;
            while (q.cnt(ID.rawTrout) + q.cnt(ID.trout) < needTrout + 1) {
                await q.guard('fish trout');
                await closeDlg();
                if (q.inv().length >= 26 && q.cnt(ID.rawSalmon) > (wantCrestSalmon ? 2 : 0)) {
                    const extraSalm = q.inv().filter((it: any) => it.id === ID.rawSalmon).slice(wantCrestSalmon ? 2 : 0);
                    for (const it of extraSalm) await q.s.direct({ type: 'dropItem', slot: it.slot, reason: 'SDK' });
                }
                if (q.T() - lastFish >= 12) {
                    const sp = q.npc(/fishing spot/i);
                    if (sp) { lastFish = q.T(); await q.s.direct({ type: 'interactNpc', npcIndex: sp.index, optionIndex: 1, reason: 'SDK' }); }
                }
                await waitTicks(q.s, 1);
            }
            if (q.cnt(ID.rawSalmon) > (wantCrestSalmon ? 2 : 0)) {
                const extraSalm = q.inv().filter((it: any) => it.id === ID.rawSalmon).slice(wantCrestSalmon ? 2 : 0);
                await batchProcess5PerTick(q, extraSalm, (it: any) => q.s.direct({ type: 'dropItem', slot: it.slot, reason: 'SDK' }));
            }
            if (depositForMine) {
                const b = q.near(3013, 3355, 110) ? { x: 3013, z: 3355 } : { x: 3185, z: 3436 };
                await q.walk('to bank post trout', [{ ...b, tol: 2 }]);
                await openBankChecked(q);
                await depositAllExceptIds(q, new Set([ID.coins, ID.law, ID.air, ID.fire, ID.water, ID.earth, ID.nature]));
                await closeBankChecked(q);
            }
        };

        const runCatherbyCookAndLobsters = async () => {
            const needTroutCook = Math.max(0, 10 - bankTotal(ID.trout));
            const haveBankRawTrout = bankTotal(ID.rawTrout) > 0;
            const haveBankRawSalmon = bankTotal(ID.rawSalmon) > 0 && bankTotal(329) < 1;
            if (!haveBankRawTrout && !haveBankRawSalmon && !q.has(ID.rawTrout) && !q.has(ID.rawSalmon) && needTroutCook <= 0 && needLobsters <= 0) return;
            if (!q.near(2809, 3441, 140)) await tele('camelot tele catherby fish', 'magic:camelot_teleport', 2757, 3478);
            if ((needTroutCook > 0 && !q.has(ID.rawTrout)) || (haveBankRawSalmon && !q.has(ID.rawSalmon))) {
                await q.walk('to catherby bank raw trout', [{ x: 2809, z: 3441, tol: 2 }]);
                await openBankChecked(q);
                const takeRaw = Math.min(20, bankTotal(ID.rawTrout));
                if (takeRaw > 0) await withdrawIds(q, [{ id: ID.rawTrout, amount: takeRaw }]);
                const takeSalmon = Math.min(2, bankTotal(ID.rawSalmon));
                if (haveBankRawSalmon && takeSalmon > 0) await withdrawIds(q, [{ id: ID.rawSalmon, amount: takeSalmon }]);
                await closeBankChecked(q);
            }
            if (q.has(ID.rawTrout) || q.has(ID.rawSalmon)) {
                await q.walk('to catherby range trout', [{ x: 2816, z: 3443, tol: 0 }]);
                await q.waitUntil(() => !!q.findLoc(l => /^(range|cooking range)$/i.test(l.name ?? '') && l.x === 2817 && l.z === 3443), 5);
                const range = () => q.findLoc(l => /^(range|cooking range)$/i.test(l.name ?? '') && l.x === 2817 && l.z === 3443)
                    ?? q.findLoc(l => /range|stove/i.test(l.name ?? '') && l.reachable !== false);
                for (const rawFishId of [ID.rawTrout, ID.rawSalmon]) {
                    while (q.has(rawFishId)) {
                        const before = q.cnt(rawFishId);
                        await q.step(`cook ${rawFishId}`, () => { const r = range(); return r ? q.useOnLoc(rawFishId, r) : q.waitTicks(1); }, () => q.cnt(rawFishId) < before || q.dialogOpen(), 10, 3);
                        if (q.dialogOpen()) await q.converse([/cook/i], () => !q.dialogOpen(), 8);
                    }
                }
            }
            if (needLobsters > 0) {
                recordDiscrepancy(SWEEP, 'Sweep 7 Exit High Food Stock', 'Sweep 8 combat steps require Lobster/Swordfish supply', `Entry bank holds only ${60 - needLobsters} Lobster/Swordfish/Tuna; catching and cooking ${needLobsters} Lobsters at Catherby`, 'detail', q.T());
                await catherbyRestockLobsters(needLobsters, [ID.coins, ID.law, ID.air, ID.fire, ID.water, ID.earth, ID.nature, ...PICKAXE_IDS, ID.hammer, ID.bronzeBar]);
            } else {
                await q.walk('to catherby bank post trout', [{ x: 2809, z: 3441, tol: 2 }]);
                await openBankChecked(q);
                await depositAllExceptIds(q, new Set([ID.coins, ID.law, ID.air, ID.fire, ID.water, ID.earth, ID.nature]));
                await closeBankChecked(q);
            }
        };

        const runDwarvenMineAndFurnace = async () => {
            const needOreForIron = needIronBar && bankTotal(ID.ironBar) < 1;
            const needOreForSteel = needNails && bankTotal(ID.steelBar) < 6;
            if (!needOreForIron && !needOreForSteel) return;
            const ringOfForging = 2568;
            const preMineBank = q.near(3013, 3355, 140) ? { x: 3013, z: 3355 } : nearestPreBank();
            await q.walk('to bank pre-dwarven mine', [{ ...preMineBank, tol: 2 }]);
            await openBankChecked(q);
            await depositAllExceptIds(q, new Set([ID.coins, ID.law, ID.air, ID.fire, ID.water, ID.earth, ID.nature, ...PICKAXE_IDS, ID.staffFire]));
            const bestMinePick = bestOwnedPickaxeId(q);
            const needPickCoins = bestMinePick !== 1275 && bankTotal(ID.coins) >= 32_000 && q.cnt(ID.coins) < 35_000
                ? Math.min(35_000 - q.cnt(ID.coins), bankTotal(ID.coins))
                : 0;
            await withdrawIds(q, [
                ...(needPickCoins > 0 ? [{ id: ID.coins, amount: needPickCoins }] : []),
                ...(!hasAnyOwnedPickaxe(q, { includeBank: false }) && bestMinePick !== null ? [{ id: bestMinePick, amount: 1 }] : []),
                ...(!heldOrWorn(ID.staffFire) && bankTotal(ID.staffFire) >= 1 ? [{ id: ID.staffFire, amount: 1 }] : []),
                ...clampedRune(ID.nature, 25),
                ...(needIronBar && bankTotal(ringOfForging) >= 1 && !heldOrWorn(ringOfForging) ? [{ id: ringOfForging, amount: 1 }] : []),
            ]);
            await closeBankChecked(q);
            if (q.has(ID.staffFire)) await wear(ID.staffFire);
            if (q.has(ringOfForging)) await wear(ringOfForging);

            const wantIron = (needIronBar ? 1 : 0) + (needNails ? 6 : 0);
            if (!q.near(3019, 3451, 120)) await tele('fally tele for smith', 'magic:falador_teleport', 2965, 3378);
            const enterMine = async () => {
                if (z() > 9000) return;
                await q.walk('to dwarven mine ladder', [{ x: 3019, z: 3451, tol: 1 }]);
                await q.climb('mine down', stairs(/climb-down/i, { x: 3019, z: 3451 }, 6), /climb-down/i, () => z() > 9000);
            };
            if (!hasAnyOwnedPickaxe(q) || (bestOwnedPickaxeId(q) !== 1275 && q.cnt(ID.coins) >= 3_200)) {
                await enterMine();
                await ensureBestPickaxe(q, { alreadyInDwarvenMine: true, dropObsolete: true }).catch(() => {});
            }
            const mineDelta = async (rockIds: number[], item: number, delta: number, at: { x: number; z: number }) => {
                await q.walk(`to rock ${item}`, [{ ...at, tol: 3 }]);
                const goal = q.cnt(item) + delta;
                await fastMineRock(q, {
                    label: `mine ${item}`,
                    rockFilter: l => rockIds.includes(l.id) && l.reachable !== false,
                    oreId: item,
                    done: () => q.cnt(item) >= goal || q.inv().length >= 28,
                    maxTicks: 400,
                    waitTicksPerSwing: 14,
                });
            };
            const exitMine = async () => {
                if (z() < 9000) return;
                await q.walk('to dwarven ladder up', [{ x: 3019, z: 9850, tol: 2 }]);
                await q.climb('mine up', stairs(/climb-up/i, { x: 3019, z: 9850 }, 6), /climb-up/i, () => z() < 9000);
            };
            const superheat = componentId('magic:superheat_item');
            await enterMine();
            if (q.cnt(ID.nature) >= wantIron + 2 && worn(ID.staffFire)) {
                await mineDelta([2092, 2093], ID.ironOre, wantIron, { x: 3027, z: 9810 });
                for (let i = 0; i < (needNails ? 6 : 0); i++) {
                    await mineDelta([2096, 2097, 4985, 4986], ID.coal, 2, { x: 3038, z: 9801 });
                    const sb0 = q.cnt(ID.steelBar);
                    await q.step(`superheat steel ${i}`, () => q.s.direct({ type: 'spellOnItem', slot: q.slot(ID.ironOre)!, spellComponent: superheat, reason: 'SDK' }), () => q.cnt(ID.steelBar) > sb0, 8, 3);
                }
                if (needIronBar) {
                    const ib0 = q.cnt(ID.ironBar);
                    await q.step('superheat iron', () => q.s.direct({ type: 'spellOnItem', slot: q.slot(ID.ironOre)!, spellComponent: superheat, reason: 'SDK' }), () => q.cnt(ID.ironBar) > ib0, 8, 3);
                }
                await exitMine();
            } else {
                // Save Nature runes: mine ores and smelt at Falador Furnace (2975,3369)
                const freeSlots = 28 - q.inv().length;
                const wantCoal = needNails ? 12 : 0;
                const canFitBoth = freeSlots >= wantIron + wantCoal;
                const ironFirst = canFitBoth
                    ? (needNails ? 6 : 0) + (needIronBar ? Math.min(3, Math.max(1, freeSlots - wantCoal - 6)) : 0)
                    : (needNails ? 6 : Math.min(3, freeSlots));
                if (ironFirst > 0) await mineDelta([2092, 2093], ID.ironOre, ironFirst, { x: 3027, z: 9810 });
                if (wantCoal > 0) await mineDelta([2096, 2097, 4985, 4986], ID.coal, wantCoal, { x: 3038, z: 9801 });
                await exitMine();

                const smeltAtFalador = async () => {
                    await q.walk('to falador furnace', [{ x: 2975, z: 3369, tol: 2 }]);
                    const furnace = () => q.findLoc(l => /furnace/i.test(l.name ?? '') && l.reachable !== false)
                        ?? q.findLoc(l => /furnace/i.test(l.name ?? ''))
                        ?? { id: 11666, x: 2975, z: 3369 };
                    if (needNails) {
                        const SMELT_STEEL_10 = componentId('smelting:com_25');
                        const SMELT_STEEL_1 = componentId('smelting:com_27');
                        for (let attempt = 0; attempt < 15 && q.cnt(ID.steelBar) < 6 && q.has(ID.ironOre) && q.cnt(ID.coal) >= 2; attempt++) {
                            await q.guard('smelt steel falador');
                            if (!q.dialogOpen()) {
                                await q.opLoc(furnace(), 2);
                                await q.waitUntil(() => q.dialogOpen(), 8);
                            }
                            if (q.dialogOpen()) {
                                const b0 = q.cnt(ID.steelBar);
                                const needNow = 6 - b0;
                                await q.s.direct({ type: 'clickComponent', componentId: needNow > 1 ? SMELT_STEEL_10 : SMELT_STEEL_1, reason: 'SDK' });
                                await q.waitUntil(() => q.cnt(ID.steelBar) >= 6 || q.cnt(ID.coal) < 2 || q.cnt(ID.steelBar) > b0, needNow > 1 ? 35 : 8);
                            }
                        }
                    }
                    if (needIronBar && !q.has(ID.ironBar)) {
                        if (q.cnt(ID.nature) >= 2 && worn(ID.staffFire) && q.has(ID.ironOre)) {
                            const ib0 = q.cnt(ID.ironBar);
                            await q.step('superheat 1 iron', () => q.s.direct({ type: 'spellOnItem', slot: q.slot(ID.ironOre)!, spellComponent: superheat, reason: 'SDK' }), () => q.cnt(ID.ironBar) > ib0, 8, 3);
                        } else {
                            const SMELT_IRON_5 = componentId('smelting:com_18');
                            const SMELT_IRON_1 = componentId('smelting:com_19');
                            for (let round = 0; round < 5 && !q.has(ID.ironBar); round++) {
                                if (!q.has(ID.ironOre)) {
                                    await enterMine();
                                    await mineDelta([2092, 2093], ID.ironOre, Math.min(3, 28 - q.inv().length), { x: 3027, z: 9810 });
                                    await exitMine();
                                    await q.walk('to falador furnace iron', [{ x: 2975, z: 3369, tol: 2 }]);
                                }
                                for (let attempt = 0; attempt < 6 && !q.has(ID.ironBar) && q.has(ID.ironOre); attempt++) {
                                    await q.guard('smelt iron falador');
                                    if (!q.dialogOpen()) {
                                        await q.opLoc(furnace(), 2);
                                        await q.waitUntil(() => q.dialogOpen(), 8);
                                    }
                                    if (q.dialogOpen()) {
                                        await q.s.direct({ type: 'clickComponent', componentId: q.cnt(ID.ironOre) > 1 ? SMELT_IRON_5 : SMELT_IRON_1, reason: 'SDK' });
                                        await q.waitUntil(() => q.has(ID.ironBar) || !q.has(ID.ironOre), 25);
                                    }
                                }
                            }
                        }
                    }
                };
                await smeltAtFalador();
                if (q.has(ID.ironOre)) await dropAllId(q, ID.ironOre);
                if (q.has(ID.coal)) await dropAllId(q, ID.coal);
            }
        };

        const runVarrockPrep = async () => {
            const needAnvil = needNails || needWire;
            const needLowe = bankTotal(ID.oakShortbow) === 0 || bankTotal(ID.bronzeArrow) < 150 || bankTotal(ID.ironArrow) < 150;
            if (!needAnvil && !needLowe && !needSilk && needLogs <= 0 && needBones <= 0) return;

            if (!q.near(3213, 3424, 120)) await tele('varrock tele prep', 'magic:varrock_teleport', 3213, 3424);
            if (needAnvil) {
                const needHammerNow = !q.has(ID.hammer) && bankTotal(ID.hammer) > 0;
                const needBronzeNow = needWire && !q.has(ID.bronzeBar) && bankTotal(ID.bronzeBar) > 0;
                const needSteelNow = needNails && q.cnt(ID.steelBar) < 6 && bankTotal(ID.steelBar) > 0;
                if (needHammerNow || needBronzeNow || needSteelNow) {
                    await q.walk('to varrock bank pre-anvil', [{ x: 3185, z: 3436, tol: 2 }]);
                    await openBankChecked(q);
                    await withdrawIds(q, [
                        ...(needHammerNow ? [{ id: ID.hammer, amount: 1 }] : []),
                        ...(needBronzeNow ? [{ id: ID.bronzeBar, amount: 1 }] : []),
                        ...(needSteelNow ? [{ id: ID.steelBar, amount: Math.min(6, bankTotal(ID.steelBar)) }] : []),
                    ]);
                    await closeBankChecked(q);
                }
                await q.walk('to varrock west anvil', [{ x: 3188, z: 3425, tol: 1 }]);
                const anvil = () => q.findLoc(l => /anvil/i.test(l.name ?? ''));
                const smithOpen = () => !!((q.st() as any)?.interface?.isOpen);
                if (needNails) {
                    // smithing:column5 = 1123, stock4 = slot 3 (nails x2 per steel bar)
                    for (let i = 0; i < 20 && q.cnt(ID.nails) < 12 && q.has(ID.steelBar); i++) {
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
                if (needWire && q.has(ID.bronzeBar)) {
                    // smithing:column5 = 1123, stock4 = slot 3 (bronzecraftwire x1 per bronze bar)
                    for (let i = 0; i < 6 && !q.has(ID.bronzeWire) && q.has(ID.bronzeBar); i++) {
                        if (q.dialogOpen()) { await q.s.direct({ type: 'closeModal', reason: 'SDK' }); await waitTicks(q.s, 1); continue; }
                        if (!smithOpen()) {
                            await q.useOnLoc(ID.bronzeBar, anvil());
                            await q.waitUntil(smithOpen, 8);
                            continue;
                        }
                        await q.s.direct({ type: 'clickComponentWithOption', componentId: 1123, optionIndex: 1, slot: 3, reason: 'SDK' });
                        await q.waitUntil(() => q.has(ID.bronzeWire) || q.dialogOpen(), 10);
                    }
                    await q.s.direct({ type: 'closeModal', reason: 'SDK' });
                }
            }
            if (needLowe) {
                await q.walk('to lowe arrows', [{ x: 3232, z: 3424, tol: 2 }]);
                if (bankTotal(ID.oakShortbow) === 0) {
                    await buyShopResilient(q, /^lowe$/i, [
                        { nameOrRe: /^oak shortbow$/i, id: ID.oakShortbow, wantTotal: 1, stackable: false },
                    ]);
                    if (!q.has(ID.oakShortbow)) throw new Error('Failed buying Oak shortbow from Lowe');
                }
                const needArr = Math.max(0, 150 - bankTotal(ID.bronzeArrow));
                const needIronArr = Math.max(0, 150 - bankTotal(ID.ironArrow));
                if (needArr > 0 || needIronArr > 0) {
                    await buyShopResilient(q, /^lowe$/i, [
                        ...(needArr > 0 ? [{ nameOrRe: /^bronze arrow$/i, id: ID.bronzeArrow, wantTotal: q.cnt(ID.bronzeArrow) + needArr, stackable: true }] : []),
                        ...(needIronArr > 0 ? [{ nameOrRe: /^iron arrow$/i, id: ID.ironArrow, wantTotal: q.cnt(ID.ironArrow) + needIronArr, stackable: true }] : []),
                    ]);
                }
            }
            if (needSilk) {
                await q.walk('to thessalia silk', [{ x: 3206, z: 3416, tol: 2 }]);
                await buyShopResilient(q, /^thessalia$/i, [{ nameOrRe: /^silk$/i, id: ID.silk, wantTotal: 1, stackable: false }]);
                if (!q.has(ID.silk)) throw new Error('Failed buying Silk from Thessalia');
            }
            if (needLogs > 0) {
                await q.walk('to varrock bank axe', [{ x: 3185, z: 3436, tol: 2 }]);
                await openBankChecked(q);
                const axeId = [ID.bronzeAxe, ID.steelAxe, itemId('iron_axe')].find(id => bankTotal(id) > 0);
                if (axeId && !q.has(axeId)) await withdrawIds(q, [{ id: axeId, amount: 1 }]);
                await closeBankChecked(q);
                await q.walk('to varrock west trees', [{ x: 3168, z: 3425, tol: 3 }]);
                const badTrees = new Set<string>();
                while (q.cnt(ID.logs) < needLogs) {
                    await q.guard('chop logs');
                    const trees = (q.st()?.nearbyLocs ?? [])
                        .filter((l: any) => /^tree$/i.test(l.name ?? '') && l.reachable !== false
                            && (l.optionsWithIndex ?? []).some((o: any) => /chop down/i.test(o.text ?? ''))
                            && !badTrees.has(`${l.x},${l.z}`))
                        .sort((a: any, b: any) => q.cheb(a.x, a.z) - q.cheb(b.x, b.z));
                    const tree = trees[0];
                    if (tree) {
                        const c0 = q.cnt(ID.logs);
                        const op = tree.optionsWithIndex?.find((o: any) => /chop down/i.test(o.text ?? ''))?.opIndex ?? 1;
                        await q.opLoc(tree, op);
                        await q.waitUntil(() => q.cnt(ID.logs) > c0, 18);
                        if (q.cnt(ID.logs) === c0) badTrees.add(`${tree.x},${tree.z}`);
                    } else {
                        badTrees.clear();
                        await waitTicks(q.s, 1);
                    }
                }
            }
            if (needBones > 0) {
                await q.walk('to varrock woman bones', [{ x: 3223, z: 3401, tol: 4 }]);
                await fastKillAndLoot(q, {
                    label: 'bones kill',
                    guard: lootGuard,
                    npcFilter: (n: any) => /^(man|woman|chicken)$/i.test(n.name ?? '') && n.reachable !== false
                        && (n.optionsWithIndex ?? []).some((o: any) => /^attack$/i.test(o.text ?? '')),
                    lootIds: [ID.bones],
                    done: () => q.cnt(ID.bones) >= needBones,
                    recenter: { x: 3223, z: 3401 },
                    maxTicks: 600,
                });
            }
        };

        if (wantEastFirst) {
            // East-start zero-backtrack order: Trout -> Dwarven Mine + Falador Furnace -> Varrock Anvil/Lowe/Thessalia/Logs/Bones -> Jatix Vials -> Catherby Lobsters -> West/Ardy Magic Guild / Lundail
            if (questStateOf(q, "Merlin's Crystal") === 'complete' && !needNails && !needWire && !needSilk && needLogs <= 0 && needBones <= 0 && needLobsters <= 15) {
                if (bankTotal(ID.air) < 300 && !(bankTotal(ID.staffAir) > 0 || worn(ID.staffAir))) {
                    await runecraftRunePack(q, { air: 300 }, { reopenBank: false });
                }
                if (bankTotal(ID.air) < 200 || bankTotal(ID.death) < 80 || bankTotal(ID.law) < 30) {
                    await tele('ardy tele resume lundail', 'magic:ardougne_teleport', 2661, 3301);
                    await buyFromLundail();
                }
            } else {
                await runTroutPrep(needIronBar || needNails);
                await runDwarvenMineAndFurnace();
                await runVarrockPrep();
                await runVialsPrep();
                await runCatherbyCookAndLobsters();
                await tele('ardy tele east->west finish prep', 'magic:ardougne_teleport', 2661, 3301);
                await runAemadAndBaker();
                await runMagicGuildAndLundail(false);
            }
        } else {
            // Pickpocket East Ardougne Castle Knight (2582,3297) if GP < targetCoins
            if (needBankCoins > 0) {
                if (!q.near(2655, 3283, 120)) await tele('ardy tele knight gp', 'magic:ardougne_teleport', 2661, 3301);
                const knightFoodCnt = () => [ID.cake, ID.cake23, ID.cakeSlice, ID.chocolateSlice, ID.tuna, ID.lobster, ID.swordfish].reduce((a, id) => a + q.cnt(id), 0);
                const buyBakerFood = async () => {
                    await q.walk('to ardy baker knight food', [{ x: 2655, z: 3311, tol: 2 }]);
                    await buyShopResilient(q, /^baker$/i, [
                        { nameOrRe: 'Cake', id: ID.cake, wantTotal: q.cnt(ID.cake) + 3, stackable: false },
                        { nameOrRe: 'Chocolate slice', id: ID.chocolateSlice, wantTotal: q.cnt(ID.chocolateSlice) + 8, stackable: false },
                    ]);
                };
                await q.walk('to ardy south bank knight', [{ x: 2655, z: 3283, tol: 2 }]);
                await openBankChecked(q);
                const cakesAvail = Math.min(18, bankTotal(ID.cake));
                if (cakesAvail > 0) await safeWithdraw([{ id: ID.cake, amount: cakesAvail }]);
                if (knightFoodCnt() < 14) {
                    const extraFood = foodPlan(14 - knightFoodCnt(), false);
                    if (extraFood.length > 0) await safeWithdraw(extraFood);
                }
                await closeBankChecked(q);
                if (knightFoodCnt() < 10) await buyBakerFood();
                await q.walk('to castle knight', [{ x: 2582, z: 3297, tol: 2 }]);
                await fastThieveKnight(q, {
                    targetGp: targetCoins,
                    knightArea: { x: 2582, z: 3297 },
                    foodIds: [ID.cake, ID.cake23, ID.cakeSlice, ID.chocolateSlice, ID.tuna, ID.lobster, ID.swordfish],
                    eatAt: 35,
                    maxTicks: 15000,
                    onNeedFood: async () => {
                        await buyBakerFood();
                        await q.walk('to castle knight return', [{ x: 2582, z: 3297, tol: 2 }]);
                    },
                });
                if (knightFoodCnt() > 0) {
                    await q.walk('to ardy south bank post knight', [{ x: 2655, z: 3283, tol: 2 }]);
                    await openBankChecked(q);
                    await depositAllExceptIds(q, new Set([ID.coins, ID.law, ID.air, ID.fire, ID.water, ID.earth]));
                    await closeBankChecked(q);
                }
            }

            await runMagicGuildAndLundail(true);
            await runAemadAndBaker();
            await runTroutPrep(false);
            await runCatherbyCookAndLobsters();
            await runDwarvenMineAndFurnace();
            await runVarrockPrep();
            await runVialsPrep();
        }
        }

        // =========================================================================
        // STEP 1: Death Plateau + Ice Queen (Ice Gloves)
        // =========================================================================
        console.log(`[S8] Step 1: Death Plateau + Ice Queen t=${q.T()}`);
        if (questStateOf(q, 'Death Plateau') !== 'complete') {
        const step1Bank = q.near(2655, 3283, 80)
            ? { x: 2655, z: 3283 }
            : q.near(2809, 3441, 80)
                ? { x: 2809, z: 3441 }
                : q.near(3185, 3436, 150)
                    ? { x: 3185, z: 3436 }
                    : { x: 2655, z: 3283 };
        await q.walk('to nearest bank step 1', [{ ...step1Bank, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([ID.coins]));
        const gnId = await withdrawFirstAvailable(ID.gamesNeck);
        await withdrawFirstAvailable(ID.ringDuel);
        if (!gnId) throw new Error('Missing Games necklace');
        await withdrawIds(q, [
            { id: ID.ironBar, amount: 1 },
            { id: ID.bread, amount: 10 },
            { id: ID.trout, amount: 10 },
        ]);
        const blurbId = await withdrawFirstAvailable([ID.premadeBlurberry, ID.blurberry]);
        if (!blurbId) throw new Error('Missing Blurberry special for Death Plateau');
        if (bankTotal(ID.asgarnianAle) > 0) await withdrawIds(q, [{ id: ID.asgarnianAle, amount: 1 }]);
        await closeBankChecked(q);

        await rubGamesNecklaceToBurthorpe();
        if (!q.has(ID.asgarnianAle)) {
            await q.walk('to toad and chicken ale', [{ x: 2908, z: 3539, tol: 2 }]);
            await buyShopResilient(q, /^tostig$/i, [{ nameOrRe: /asgarnian ale/i, id: ID.asgarnianAle, wantTotal: 1, stackable: false }]);
            if (!q.has(ID.asgarnianAle)) throw new Error('Failed buying Asgarnian ale from Tostig');
        }

        // Death Plateau
        {
            const DENULTH = { x: 2896, z: 3528 }, EOHRIC = { x: 2902, z: 3565 }, HAROLD = { x: 2905, z: 3539 };
            const HAROLD_DOOR = { id: 3747, x: 2906, z: 3543 }, INN_STAIRS = { x: 2914, z: 3539 }, CASTLE_STAIRS = { x: 2898, z: 3566 };
            const CAVE_IN = { id: 3735, x: 2857, z: 3578 }, CAVE_OUT = { id: 3736, x: 2268, z: 4750 }, SABA = { x: 2270, z: 4759 };
            const TENZING = { x: 2820, z: 3556 }, TENZING_DOOR = { id: 3745, x: 2822, z: 3555 }, TENZING_BACK = { id: 3746, x: 2820, z: 3557 };
            const STILE = { id: 3730, x: 2817, z: 3562 }, DUNSTAN = { x: 2919, z: 3574 }, SCOUT = { x: 2864, z: 3609 };
            const BALLS = [
                { id: 3110, to: { id: 3676, x: 2894, z: 3562 } },
                { id: 3111, to: { id: 3676, x: 2895, z: 3562 } },
                { id: 3109, to: { id: 3677, x: 2894, z: 3563 } },
                { id: 3112, to: { id: 3677, x: 2895, z: 3563 } },
                { id: 3113, to: { id: 3676, x: 2895, z: 3564 } },
            ];
            const locD = (l: { id: number; x: number; z: number }) => q.locAt(l.x, l.z) ?? l;
            const toCastleUp = async () => {
                if (lvl() === 1) return;
                await q.walk('dp castle stairs', [{ x: 2898, z: 3547, tol: 2 }, { x: 2898, z: 3563, tol: 2 }, { x: CASTLE_STAIRS.x, z: CASTLE_STAIRS.z - 1, tol: 1 }]);
                await q.climb('dp castle up', stairs(/climb-up/i, CASTLE_STAIRS, 3), /climb-up/i, () => lvl() === 1);
            };
            const castleDown = async () => {
                if (lvl() === 0) return;
                await q.walk('dp castle top', [{ x: 2897, z: 3568, tol: 2 }]);
                await q.climb('dp castle down', stairs(/climb-down/i, { x: 2897, z: 3567 }, 3), /climb-down/i, () => lvl() === 0);
            };
            const inHarold = () => x() <= 2908 && z() < HAROLD_DOOR.z;
            const toHarold = async () => {
                if (lvl() !== 1) {
                    await q.walk('dp inn stairs', [{ x: INN_STAIRS.x, z: INN_STAIRS.z - 1, tol: 1 }]);
                    await q.climb('dp inn up', stairs(/climb-up/i, INN_STAIRS, 3), /climb-up/i, () => lvl() === 1);
                }
                if (!inHarold()) {
                    await q.walk('dp harold door', [{ x: 2914, z: 3543, tol: 1 }, { x: HAROLD_DOOR.x, z: HAROLD_DOOR.z, tol: 0 }]);
                    await q.step('harold door in', async () => q.dialogOpen() ? closeDlg() : q.opLoc(locD(HAROLD_DOOR), 1), () => z() < HAROLD_DOOR.z, 10, 6);
                }
            };
            const innDown = async () => {
                if (lvl() === 0) return;
                if (inHarold()) {
                    await q.walk('dp harold out walk', [{ x: HAROLD_DOOR.x, z: HAROLD_DOOR.z - 1, tol: 0 }]);
                    await q.step('harold door out', () => q.opLoc(locD(HAROLD_DOOR), 1), () => z() >= HAROLD_DOOR.z, 10, 6);
                }
                await q.walk('dp inn top', [{ x: 2914, z: 3541, tol: 1 }]);
                await q.climb('dp inn down', stairs(/climb-down/i, { x: 2914, z: 3540 }, 3), /climb-down/i, () => lvl() === 0);
            };
            const toTenzing = async () => {
                await q.walk('dp tenzing walk', [{ x: TENZING_DOOR.x + 1, z: TENZING_DOOR.z, tol: 0 }]);
                await q.step('tenzing door in', async () => q.dialogOpen() ? q.converse([/not the milkman/i], () => !q.dialogOpen(), 8) : q.opLoc(locD(TENZING_DOOR), 1), () => x() <= TENZING_DOOR.x, 10, 6);
                await closeDlg();
            };
            const outTenzing = async () => {
                await q.walk('dp tenzing out walk', [{ x: TENZING_DOOR.x, z: TENZING_DOOR.z, tol: 0 }]);
                await q.step('tenzing door out', () => q.opLoc(locD(TENZING_DOOR), 1), () => x() > TENZING_DOOR.x, 10, 6);
            };
            const toDunstan = async () => {
                if (q.near(2920, 3574, 2) && z() >= 3572) return;
                await q.walk('dp dunstan door', [{ x: 2921, z: 3570, tol: 0 }]);
                await q.openDoor('dunstan door', 2921, 3571);
                await q.walk('into smithy', [{ x: 2921, z: 3573, tol: 1 }]);
            };

            await q.talk('denulth 1', /^denulth$/i, [/any quests/i, /try and find one/i], () => q.sawText(/get on it right away/i), DENULTH, 80);
            await toCastleUp();
            await q.talk('eohric 1', /^eohric$/i, [/guard that was on last night/i], () => q.sawText(/toad and chicken/i), EOHRIC, 80);
            await castleDown();
            await toHarold();
            await q.talk('harold 1', /^harold$/i, [/guard that was on duty/i], () => q.sawText(/don't want to talk about it/i), HAROLD, 80);
            await innDown();
            await toCastleUp();
            await q.talk('eohric 2', /^eohric$/i, [], () => q.sawText(/open up after a drink/i), EOHRIC, 80);
            await castleDown();
            await toHarold();
            await q.talk('harold drinks', /^harold$/i, [/buy you a drink/i], () => !q.has(ID.premadeBlurberry) && !q.has(ID.blurberry) && (q.sawText(/now that hit the spot/i) || q.sawText(/had enough/i)), HAROLD, 120);
            const c: any = (q.s as any).client;
            for (let r = 0; r < 4 && !q.has(ID.iou); r++) {
                await q.talk(`harold dice ${r}`, /^harold$/i, [/like to gamble/i], () => !q.dialogOpen() && q.sawText(/place your betsh|how much do you want/i), HAROLD, 40);
                await q.s.direct({ type: 'submitCountDialog', value: Math.min(101, q.cnt(ID.coins)), reason: 'SDK' });
                await q.waitUntil(() => q.dialogOpen(), 4);
                await q.converse([], () => !q.dialogOpen() && q.sawText(/here goes|i'll roll first/i), 8);
                await q.waitTicks(12);
                await q.s.direct({ type: 'clickComponent', componentId: 8421, reason: 'SDK' });
                await q.waitTicks(6);
                if (c?.writeOpcode) { c.writeOpcode(166); c.out.p2(8423); }
                await q.waitTicks(1);
                await q.s.direct({ type: 'closeModal', reason: 'SDK' });
                await q.waitUntil(() => q.has(ID.iou) || q.dialogOpen(), 8);
                await q.converse([], () => q.has(ID.iou) && !q.dialogOpen(), 20);
            }
            if (!q.has(ID.iou)) throw new Error('Death Plateau missing Harold IOU');
            for (let i = 0; i < 5 && !q.has(ID.combo); i++) {
                await closeDlg();
                await q.s.direct({ type: 'closeModal', reason: 'SDK' });
                await q.waitTicks(1);
                await q.s.direct({ type: 'useInventoryItem', slot: q.slot(ID.iou)!, optionIndex: 1, reason: 'SDK' });
                await q.waitUntil(() => q.has(ID.combo) || q.dialogOpen(), 4);
                await q.converse([], () => q.has(ID.combo) && !q.dialogOpen(), 12);
            }
            await q.s.direct({ type: 'closeModal', reason: 'SDK' });
            await closeDlg();
            await innDown();

            await q.walk('dp stone balls', [{ x: 2898, z: 3547, tol: 2 }, { x: 2896, z: 3561, tol: 2 }, { x: 2893, z: 3561, tol: 1 }]);
            for (const b of BALLS) {
                await pickup(`dp ball ${b.id}`, b.id, 8, 4);
                await q.step(`place ball ${b.id}`, () => q.useOnLoc(b.id, locD(b.to)), () => !q.has(b.id), 8, 4);
            }
            const unlocked = await q.waitUntil(() => q.msgCount(/equipment room door has unlocked/i) > 0, 8);
            if (!unlocked) {
                const v314 = (q.s.sdk as any).getVarp?.(314);
                const nearGround = (q.st()?.groundItems ?? []).filter((g: any) => g.x >= 2892 && g.x <= 2897 && g.z >= 3560 && g.z <= 3566).map((g: any) => `${g.id}@${g.x},${g.z}`);
                throw new Error(`Death Plateau door not unlocked (varp314=${v314}, ground=${nearGround.join(';')})`);
            }

            await q.walk('dp to cave', [{ x: CAVE_IN.x, z: CAVE_IN.z - 1, tol: 1 }]);
            await q.step('dp cave in', () => q.opLoc(locD(CAVE_IN), 1), () => z() > 4000, 10, 4);
            await q.talk('saba', /^saba$/i, [/another way up death plateau/i], () => q.sawText(/where does this sherpa live/i), SABA, 80);
            await closeDlg();
            await q.step('dp cave out', () => q.opLoc(locD(CAVE_OUT), 1), () => z() < 4000, 10, 4);

            await toTenzing();
            await q.talk('tenzing 1', /^tenzing$/i, [/get those for you/i], () => q.has(ID.climbingBoots), TENZING, 80);
            await closeDlg();
            await outTenzing();
            await toDunstan();
            await q.talk('dunstan 1', /^dunstan$/i, [], () => q.sawText(/bring an iron bar/i), DUNSTAN, 80);
            await q.talk('denulth cert', /^denulth$/i, [], () => q.has(ID.dpCert), DENULTH, 80);
            await closeDlg();
            await toDunstan();
            await q.talk('dunstan 2', /^dunstan$/i, [], () => q.has(ID.spikedBoots), DUNSTAN, 80);
            await closeDlg();
            await toTenzing();
            await q.talk('tenzing 2', /^tenzing$/i, [], () => q.has(ID.dpMap), TENZING, 80);
            await closeDlg();
            await q.walk('dp back door', [{ x: TENZING_BACK.x, z: TENZING_BACK.z, tol: 0 }]);
            await q.step('dp back door open', () => q.opLoc(locD(TENZING_BACK), 1), () => z() > TENZING_BACK.z, 10, 5);
            await q.walk('dp stile', [{ x: STILE.x, z: STILE.z - 1, tol: 0 }]);
            await q.step('dp stile over', () => q.opLoc(locD(STILE), 1), () => z() > STILE.z, 12, 5);
            await q.walk('dp scout', [{ x: 2817, z: 3586, tol: 2 }, { x: 2830, z: 3595, tol: 2 }, { x: 2843, z: 3606, tol: 2 }, { x: SCOUT.x, z: SCOUT.z, tol: 1 }]);
            await q.waitUntil(() => q.msgCount(/no trolls on the secret path/i) > 0, 6);
            await closeDlg();
            await q.walk('dp scout back', [{ x: 2843, z: 3606, tol: 2 }, { x: 2830, z: 3594, tol: 2 }, { x: 2817, z: 3584, tol: 2 }, { x: STILE.x, z: STILE.z + 2, tol: 0 }]);
            await q.step('dp stile back', () => q.opLoc(locD(STILE), 1), () => z() < STILE.z, 12, 5);
            await q.walk('dp back door in', [{ x: TENZING_BACK.x, z: TENZING_BACK.z + 1, tol: 0 }]);
            await q.step('dp back door close', () => q.opLoc(locD(TENZING_BACK), 1), () => z() <= TENZING_BACK.z, 10, 5);
            await outTenzing();
            await q.talk('denulth end', /^denulth$/i, [], () => questStateOf(q, 'Death Plateau') === 'complete', DENULTH, 80);
            await closeDlg();
        }
        }

        // Restock between Death Plateau (26 slots of bread/trout) and Ice Queen: Castle Wars if Ring of dueling held, else walk south to Falador West Bank (2946,3368)
        if (!skipPreEntrana && bankTotal(ID.iceGloves) === 0) {
        if (findAny(ID.ringDuel)) {
            await rubDuelToCastleWars();
            await q.walk('to cw bank chest', [{ x: 2443, z: 3083, tol: 2 }]);
        } else {
            await q.walk('to falador west bank post dp', [{ x: 2946, z: 3368, tol: 2 }]);
        }
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([ID.coins]));
        if (!(await withdrawFirstAvailable(ID.gamesNeck))) throw new Error('Missing Games necklace for Ice Queen');
        const iceMeleeMode = bankTotal(ID.death) < 30;
        await safeWithdraw([
            { id: ID.staffFire, amount: 1 },
            ...(iceMeleeMode && bankTotal(ID.battlestaff) > 0 ? [{ id: ID.battlestaff, amount: 1 }] : []),
            ...clampedRune(ID.air, 400),
            ...clampedRune(ID.death, 80),
            ...clampedRune(ID.law, 12),
            ...clampedRune(ID.water, 22),
            { id: bestOwnedPickaxeId(q) ?? ID.pickaxe, amount: 1 },
            ...foodPlan(iceMeleeMode ? 16 : 14, true),
        ]);
        await closeBankChecked(q);
        await wear(ID.staffFire);
        if (pPts() < 45) {
            await rechargePrayerOptimal(q, {
                minMissing: Math.max(1, skillLvl(q, 'Prayer') - 44),
                fallbackAltar: { id: 409, x: 2617, z: 3309, standX: 2617, standZ: 3308 },
            });
        }
        await rubGamesNecklaceToBurthorpe();

        // Ice Queen (Ice Gloves)
        {
            const BLAST = componentId('magic:fire_blast');
            const ICE_ADDS = [145, 125, 111, 64];
            const QUEEN = 795;
            const QUEEN_AT = { x: 2866, z: 9952 };
            const under = () => z() > 6400;
            const ladder = async (id: number, lx: number, lz: number, stand: { x: number; z: number }, label: string) => {
                const was = under();
                await q.walk(label, [{ ...stand, tol: 0 }]);
                await q.climb(label, () => q.findLoc(l => l.id === id && l.x === lx && l.z === lz) ?? { id, x: lx, z: lz }, /climb/i, () => under() !== was);
            };
            await q.walk('to herorockslide', [{ x: 2837, z: 3517, tol: 0 }]);
            await q.step('mine herorockslide', () => q.opLoc(q.locAt(2838, 3517) ?? { id: 2634, x: 2838, z: 3517 }, 2), () => x() >= 2839, 12, 4);
            await ladder(1759, 2848, 3513, { x: 2849, z: 3513 }, 'ice ladder 1');
            await ladder(1755, 2824, 9907, { x: 2825, z: 9907 }, 'ice ladder 2');
            await ladder(1759, 2827, 3510, { x: 2828, z: 3510 }, 'ice ladder 3');
            await ladder(1755, 2857, 9917, { x: 2858, z: 9917 }, 'ice ladder 4');
            // Heal up in sealed nook and conserve full Prayer points for Ice Queen lair
            while ((q.st()?.skills?.find((k: any) => k.name === 'Hitpoints')?.level ?? 72) < 62) {
                const fId = findAny([ID.swordfish, ID.lobster, ID.tuna, ID.cake, ID.cake23, ID.cakeSlice, ID.chocolateSlice]);
                if (!fId) break;
                const f0 = q.cnt(fId);
                await q.s.bot.eatFood(/swordfish|lobster|tuna|cake|chocolate/i).catch(() => q.s.direct({ type: 'useInventoryItem', slot: q.slot(fId)!, optionIndex: 1, reason: 'SDK' }));
                await q.waitUntil(() => q.cnt(fId) < f0, 5);
            }
            await setPfm(true);
            (ctx as any).setHpFloor?.(false, q.s);
            try {
                await ladder(1759, 2859, 3519, { x: 2860, z: 3519 }, 'ice ladder 5');
                await q.dash('to ice bend', 2867, 9937, 3, 25);
                await q.dash('to ice queen', QUEEN_AT.x, QUEEN_AT.z, 3, 25);
                const gotGloves = () => !!ground(ID.iceGloves) || q.has(ID.iceGloves);
                const npcsOf = (ids: number[]) => (q.st()?.nearbyNpcs ?? []).filter((n: any) => ids.includes(n.id)).sort((a: any, b: any) => a.distance - b.distance);
                const ICE_MELEE = [ID.excalibur, ID.silverlight, itemId('battlestaff'), ID.staffFire];
                const hasIceBlast = () => q.cnt(ID.death) >= 1 && q.cnt(ID.air) >= 4 && (worn(ID.staffFire) || q.cnt(ID.fire) >= 5);
                const iceXp = () => q.xp('Magic') + q.xp('Attack') + q.xp('Strength');
                let last = -100, busy = q.msgCount(/already under attack/i), add = -1, xp0 = iceXp(), xpAt = q.T();
                for (let t = 0; t < 1100 && !gotGloves(); t++) {
                    await q.guard('ice queen');
                    lootGuard.observe(q.st(), q.T());
                    const c = q.msgCount(/already under attack/i);
                    if (c !== busy) { busy = c; add = npcsOf(ICE_ADDS).filter((n: any) => n.distance <= 8)[0]?.index ?? -1; }
                    let n = add >= 0 ? npcsOf(ICE_ADDS).find((k: any) => k.index === add) : undefined;
                    if (!n) { add = -1; n = npcsOf([QUEEN])[0]; }
                    if (iceXp() !== xp0) { xp0 = iceXp(); xpAt = q.T(); }
                    if (!n) {
                        if (!q.near(QUEEN_AT.x, QUEEN_AT.z, 5) && t % 10 === 0) await q.dash('ice queen anchor', QUEEN_AT.x, QUEEN_AT.z, 3, 20);
                        xpAt = q.T();
                        await waitTicks(q.s, 1);
                        continue;
                    }
                    if (q.T() - xpAt >= 40) {
                        await q.dash('ice queen away', 2860, 9921, 2, 25);
                        await q.dash('ice queen back', QUEEN_AT.x, QUEEN_AT.z, 3, 25);
                        xpAt = q.T(); last = -100;
                        continue;
                    }
                    lootGuard.noteAttacked(q.st(), n, q.T());
                    const act = await combatCastOrMelee(q, n, {
                        spellComp: BLAST,
                        hasRunes: hasIceBlast,
                        meleeWeapons: ICE_MELEE,
                        lastCastAt: last,
                        nowTick: q.T(),
                    });
                    if (act === 'cast' || act === 'melee') last = q.T();
                    await waitTicks(q.s, 1);
                }
                if (!q.has(ID.iceGloves)) await pickup('pickup ice gloves', ID.iceGloves);
            } finally {
                (ctx as any).setHpFloor?.(true, q.s);
                await setPfm(false);
            }
        }
        }

        // =========================================================================
        // STEP 2: Merlin's Crystal + Holy Grail Start (Arthur -> Merlin)
        // =========================================================================
        console.log(`[S8] Step 2: Merlin's Crystal + Holy Grail Start t=${q.T()}`);
        if (!skipPreEntrana && !(questStateOf(q, "Merlin's Crystal") === 'complete' && questStateOf(q, 'Holy Grail') !== 'not started')) {
        if (!q.near(2809, 3441, 80) && (q.cnt(ID.law) < 1 || q.cnt(ID.air) < 5)) {
            const b2 = nearestPreBank();
            await q.walk('to bank runes s2', [{ ...b2, tol: 2 }]);
            await openBankChecked(q);
            await withdrawIds(q, [...clampedRune(ID.law, 15), ...clampedRune(ID.air, 60)]);
            await closeBankChecked(q);
        }
        await tele('camelot tele merlin', 'magic:camelot_teleport', 2757, 3478);
        await q.walk('to catherby bank s2', [{ x: 2809, z: 3441, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([ID.coins]));
        await unwearAll();
        await depositAllExceptIds(q, new Set([ID.coins]));
        const haveBread2 = bankTotal(ID.bread) > 0;
        await withdrawIds(q, [
            ...clampedRune(ID.air, 100),
            ...clampedRune(ID.water, 20),
            ...clampedRune(ID.fire, 20),
            ...clampedRune(ID.law, 15),
            { id: ID.batBones, amount: 1 },
            ...(haveBread2 ? [{ id: ID.bread, amount: 1 }] : []),
            { id: ID.tinderbox, amount: 1 },
            { id: ID.bucket, amount: 2 },
            ...foodPlan(5, true),
        ]);
        await closeBankChecked(q);
        if (!q.has(ID.bread) || pPts() < 40) {
            await tele('ardy tele bread s2', 'magic:ardougne_teleport', 2661, 3301);
            if (pPts() < 40) await rechargeArdougneAltar();
            if (!q.has(ID.bread)) {
                await q.walk('to ardy baker s2', [{ x: 2655, z: 3311, tol: 2 }]);
                await buyShopResilient(q, /^baker$/i, [{ nameOrRe: /^bread$/i, id: ID.bread, wantTotal: 1, stackable: false }]);
                if (!q.has(ID.bread)) throw new Error('Failed buying Bread from Ardy Baker');
            }
            await tele('camelot tele post bread s2', 'magic:camelot_teleport', 2757, 3478);
        }

        // Record Candle Maker vs Beehive + Arhein Cake Tin discrepancy
        recordDiscrepancy(
            SWEEP,
            "Merlin's Crystal Candle Maker & Cake Tin (Guide L306)",
            'Guide L306 says Catherby Candle Maker (2800,3439, buy 1x Black candle + 2x Bucket of wax) + Cake tin',
            'candle_maker.rs2 does NOT sell Black candle, Bucket of wax, or Cake tin; Candle Maker exchanges 1x Bucket of wax -> 1x Unlit black candle. Obtain Insect repellent (2807,3450), gather 2x Bucket of wax from Beehive (2758,3444) using 2x Empty bucket, and buy Cake tin at Arhein (2803,3430, catherby.inv:78)',
            'bug',
            q.T(),
        );
        // Buy Cake tin (for Troll Romance) at Arhein (2803,3430)
        if (bankTotal(ID.cakeTin) === 0) {
            await q.walk('to arhein cake tin', [{ x: 2803, z: 3430, tol: 2 }]);
            await buyShopResilient(q, /^arhein$/i, [{ nameOrRe: /cake tin/i, id: ID.cakeTin, wantTotal: 1, stackable: false }]);
            if (!q.has(ID.cakeTin)) throw new Error('Failed buying Cake tin from Arhein');
        }
        // Pick up Insect repellent from Catherby house table (2807,3450) via west door (2806,3452)
        if (!q.has(ID.insectRepellent) && bankTotal(ID.insectRepellent) > 0) {
            await openBankChecked(q);
            await withdrawIds(q, [{ id: ID.insectRepellent, amount: 1 }]);
            await closeBankChecked(q);
        }
        if (!q.has(ID.insectRepellent)) {
            await q.walk('to insect repellent door', [{ x: 2805, z: 3452, tol: 0 }]);
            await q.openDoor('repellent house door', 2806, 3452).catch(() => {});
            await q.walk('to insect repellent table', [{ x: 2807, z: 3451, tol: 1 }]);
            await pickup('pickup insect repellent', ID.insectRepellent, 20, 4, true);
        }
        // Gather 2x Bucket of wax at Beehive (2758,3444)
        await q.walk('to beehive', [{ x: 2762, z: 3444, tol: 2 }]);
        for (let i = 0; i < 2; i++) {
            const hive = () => q.findLoc(l => l.id === 68) ?? { id: 68, x: 2758, z: 3444 };
            await q.step(`repellent ${i}`, () => q.useOnLoc(ID.insectRepellent, hive()), () => q.dialogOpen(), 10, 4);
            await closeDlg();
            const w0 = q.cnt(ID.bucketWax);
            await q.step(`wax ${i}`, () => q.useOnLoc(ID.bucket, hive()), () => q.cnt(ID.bucketWax) > w0 || q.dialogOpen(), 10, 4);
            await closeDlg();
        }
        // Prep Family Crest 5-fish (Shrimp/Bass/Tuna/Swordfish) at Catherby docks + Range so Sweep 9 skips acquireMissingCrestFish
        const crestMissingFish = [315, 365, 361, 373].filter(id => bankTotal(id) === 0);
        if (crestMissingFish.length > 0 && bankTotal(ID.coins) >= 100) {
            await q.walk('to catherby bank crest fish', [{ x: 2809, z: 3441, tol: 2 }]);
            await openBankChecked(q);
            await depositAllExceptIds(q, new Set([ID.coins, ID.cakeTin, ID.insectRepellent, ID.bucketWax, ID.bucket, ID.air, ID.water, ID.fire, ID.law, ID.batBones, ID.bread, ID.tinderbox, ID.swordfish]));
            for (const tid of [303, 305, 311]) {
                if (bankTotal(tid) > 0 && !q.has(tid)) await withdrawIds(q, [{ id: tid, amount: 1 }]);
            }
            await closeBankChecked(q);
            const needSmallNet = crestMissingFish.includes(315) && !q.has(303);
            const needBigNet = crestMissingFish.includes(365) && !q.has(305);
            const needHarpoon = (crestMissingFish.includes(361) || crestMissingFish.includes(373)) && !q.has(311);
            if (needSmallNet || needBigNet || needHarpoon) {
                await q.walk('to harry crest tools', [{ x: 2834, z: 3445, tol: 2 }]);
                await buyShopResilient(q, /^harry$/i, [
                    ...(needSmallNet ? [{ nameOrRe: /small fishing net/i, id: 303, wantTotal: 1, stackable: false }] : []),
                    ...(needBigNet ? [{ nameOrRe: /big fishing net/i, id: 305, wantTotal: 1, stackable: false }] : []),
                    ...(needHarpoon ? [{ nameOrRe: /harpoon/i, id: 311, wantTotal: 1, stackable: false }] : []),
                ]).catch(() => {});
            }
            const fishOne = async (rawId: number, spotOp: RegExp, pairRe: RegExp, at: { x: number; z: number }) => {
                if (q.has(rawId)) return;
                await q.walk(`to catherby crest spot ${rawId}`, [{ x: at.x, z: at.z, tol: 5 }]);
                for (let f = 0; f < 90 && !q.has(rawId) && q.inv().length < 27; f++) {
                    await q.guard(`crest fish ${rawId}`);
                    const sp = (q.st()?.nearbyNpcs ?? []).filter((n: any) =>
                        /fishing spot/i.test(n.name ?? '')
                        && (n.optionsWithIndex ?? []).some((o: any) => spotOp.test(o.text ?? ''))
                        && (n.optionsWithIndex ?? []).some((o: any) => pairRe.test(o.text ?? ''))
                    ).sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99))[0];
                    if (sp) {
                        const op = (sp.optionsWithIndex ?? []).find((o: any) => spotOp.test(o.text ?? ''))?.opIndex ?? 1;
                        await q.s.direct({ type: 'interactNpc', npcIndex: sp.index, optionIndex: op, reason: 'SDK' });
                        await q.waitUntil(() => q.has(rawId), 8);
                    } else {
                        await waitTicks(q.s, 1);
                    }
                }
            };
            if (crestMissingFish.includes(315) && q.has(303)) await fishOne(317, /^net$/i, /^bait$/i, { x: 2837, z: 3431 });
            if (crestMissingFish.includes(365) && q.has(305)) await fishOne(363, /^net$/i, /^harpoon$/i, { x: 2845, z: 3431 });
            if (crestMissingFish.includes(361) && q.has(311)) await fishOne(359, /^harpoon$/i, /^cage$/i, { x: 2845, z: 3431 });
            if (crestMissingFish.includes(373) && q.has(311)) await fishOne(371, /^harpoon$/i, /^cage$/i, { x: 2845, z: 3431 });
            const rawPairs: Array<[number, number]> = [[317, 315], [363, 365], [359, 361], [371, 373]];
            const toCook = rawPairs.filter(([r]) => q.has(r));
            if (toCook.length > 0) {
                await q.walk('to catherby range crest fish', [{ x: 2816, z: 3443, tol: 0 }]);
                const rLoc = () => q.findLoc(l => /^(range|cooking range)$/i.test(l.name ?? '') && l.x === 2817 && l.z === 3443)
                    ?? q.findLoc(l => /range|stove/i.test(l.name ?? '') && l.reachable !== false);
                for (const [rId] of toCook) {
                    const b0 = q.cnt(rId);
                    await q.step(`cook crest ${rId}`, () => { const r = rLoc(); return r ? q.useOnLoc(rId, r) : q.waitTicks(1); }, () => q.cnt(rId) < b0 || q.dialogOpen(), 10, 3);
                    if (q.dialogOpen()) await q.converse([/cook/i], () => !q.dialogOpen(), 8);
                }
            }
        }
        // Deposit 1x Bucket of wax + Cake tin + Insect repellent + Crest fish at Catherby Bank before Merlin's
        await q.walk('to catherby bank pre-merlin', [{ x: 2809, z: 3441, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([ID.coins, ID.air, ID.water, ID.fire, ID.law, ID.batBones, ID.bread, ID.tinderbox, ID.swordfish]));
        await withdrawIds(q, [{ id: ID.bucketWax, amount: 1 }]);
        await closeBankChecked(q);

        // Merlin's Crystal
        {
            const ARTHUR = { x: 2764, z: 3515 }, GAWAIN = { x: 2763, z: 3506 }, LANCELOT = { x: 2759, z: 3515 };
            const CATHERBY_CRATE = { x: 2801, z: 3442 }, KEEP_CRATE = { x: 2779, z: 3401 }, MORDRED = { x: 2769, z: 3403 };
            const CANDLE_MAKER = { x: 2800, z: 3439 }, LADY = { x: 2924, z: 3405 }, JEWELLER_DOOR = { x: 3016, z: 3246 };
            const ALTAR = { x: 3239, z: 3608 }, SYMBOL = { x: 2780, z: 3515 }, CRYSTAL = { x: 2767, z: 3493 };
            const crate = async (label: string, locId: number, at: { x: number; z: number }, arrived: () => boolean) => {
                for (let i = 0; i < 3 && !arrived(); i++) {
                    await q.guard(label);
                    const c = q.findLoc(l => l.id === locId && l.x === at.x && l.z === at.z) ?? { id: locId, x: at.x, z: at.z };
                    await q.opLoc(c, 2);
                    await q.waitUntil(() => q.dialogOpen(), 15);
                    await q.converse([/^yes\.?$/i], () => arrived() && !q.dialogOpen(), 80);
                }
                if (!arrived()) throw new Error(`${label} failed`);
            };
            await q.talk('arthur merlin', /^king arthur$/i, [/knight of the round table/i], () => q.sawText(/talk to my knights/i), ARTHUR, 40);
            await q.talk('gawain', /^sir gawain$/i, [/how merlin got trapped/i, /thank you for the information/i], () => q.sawText(/sir mordred/i), GAWAIN, 40);
            await q.walk('to camelot stairs', [{ x: 2752, z: 3510, tol: 1 }]);
            await q.climb('camelot up', stairs(/climb-up/i, { x: 2750, z: 3510 }, 3), /climb-up/i, () => lvl() === 1);
            await q.walk('to lancelot door', [{ x: 2761, z: 3504, tol: 0 }]);
            await q.openDoor('lancelot door', 2761, 3505);
            await q.dash('into lancelot', 2761, 3507, 1, 10);
            await q.talk('lancelot', /^sir lancelot$/i, [/morgan le faye's stronghold/i], () => q.sawText(/deliveries by boat|sticking out into the sea/i), LANCELOT, 60);
            await q.walk('camelot top', [{ x: 2752, z: 3511, tol: 1 }]);
            await q.climb('camelot down', stairs(/climb-down/i, { x: 2750, z: 3511 }, 3), /climb-down/i, () => lvl() === 0);

            await q.walk('to catherby crate', [{ x: CATHERBY_CRATE.x, z: CATHERBY_CRATE.z - 1, tol: 1 }]);
            await crate('catherby crate', 63, CATHERBY_CRATE, () => q.near(2778, 3401, 3) && lvl() === 0);
            await setPfm(true);
            await q.dash('to keep door', 2776, 3401, 0, 10);
            await q.openDoor('keep door', 2776, 3401);
            await q.climb('keep up 1', stairs(/climb-up/i, { x: 2778, z: 3401 }, 15), /climb-up/i, () => lvl() === 1);
            await q.climb('keep up 2', stairs(/climb-up/i, { x: 2775, z: 3403 }, 15), /climb-up/i, () => lvl() === 2);
            const mordred = () => (q.st()?.nearbyNpcs ?? []).find((n: any) => n.id === 247);
            await q.waitUntil(() => !!mordred(), 10);
            for (let t = 0; t < 200 && !q.dialogOpen(); t++) {
                await q.guard('mordred');
                const n = mordred();
                if (n && t % 4 === 0) await q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2, reason: 'SDK' });
                await waitTicks(q.s, 1);
            }
            await q.converse([/tell me how to untrap merlin/i, /ok i will go do all that/i], () => q.sawText(/morgan le faye vanishes/i) && !q.dialogOpen(), 60);
            await q.climb('keep down 1', stairs(/climb-down/i, MORDRED, 15), /climb-down/i, () => lvl() === 1);
            await q.climb('keep down 2', stairs(/climb-down/i, { x: 2769, z: 3404 }, 15), /climb-down/i, () => lvl() === 0);
            await q.dash('to keep crate', KEEP_CRATE.x - 1, KEEP_CRATE.z, 0, 25);
            await crate('keep crate', 64, KEEP_CRATE, () => q.near(2802, 3441, 3) && lvl() === 0);
            await setPfm(false);

            await q.talk('candle maker 1', /^candle maker$/i, [/any black candles/i], () => q.sawText(/supply you with a black candle/i) || q.has(ID.unlitBlackCandle), CANDLE_MAKER, 40);
            if (!q.has(ID.unlitBlackCandle)) await q.talk('candle maker 2', /^candle maker$/i, [], () => q.has(ID.unlitBlackCandle), CANDLE_MAKER, 30);
            await q.step('light black candle', () => q.useOnItem(ID.tinderbox, ID.unlitBlackCandle), () => q.has(ID.litBlackCandle), 4, 4);

            await tele('fally tele lady', 'magic:falador_teleport', 2965, 3378);
            await q.walk('to lady', [{ x: LADY.x, z: LADY.z - 1, tol: 2 }]);
            await q.talk('lady', /^(the )?lady of the lake$/i, [/seek the sword excalibur/i], () => q.sawText(/that seems easy enough/i), LADY, 40);
            await tele('fally tele jeweller', 'magic:falador_teleport', 2965, 3378);
            await q.walk('to jeweller', [{ x: JEWELLER_DOOR.x, z: JEWELLER_DOOR.z - 1, tol: 0 }]);
            const jdoor = q.findLoc(l => l.id === 59 && l.x === JEWELLER_DOOR.x && l.z === JEWELLER_DOOR.z) ?? { id: 59, x: JEWELLER_DOOR.x, z: JEWELLER_DOOR.z };
            await q.opLoc(jdoor, 1);
            await q.waitUntil(() => q.dialogOpen(), 10);
            await q.converse([/^yes,? certainly/i], () => q.has(ID.excalibur) && !q.dialogOpen(), 60);

            await tele('varrock tele chaos altar', 'magic:varrock_teleport', 3213, 3424);
            await setPfm(true);
            await q.walk('to chaos altar', [{ x: ALTAR.x, z: ALTAR.z - 2, tol: 2 }]);
            const altar = () => q.findLoc(l => l.id === 61) ?? { id: 61, x: ALTAR.x, z: ALTAR.z };
            await q.step('chaos altar', () => { const a: any = altar(); return q.opLoc(a, a.optionsWithIndex ? q.opIndex(a, /check/i) : 2); }, () => q.dialogOpen() || q.sawText(/snarthon/i), 10, 3);
            await q.converse([], () => !q.dialogOpen(), 5);
            await setPfm(false);

            await tele('camelot tele symbol', 'magic:camelot_teleport', 2757, 3478);
            await q.walk('to symbol', [{ x: SYMBOL.x, z: SYMBOL.z, tol: 0 }]);
            await q.step('drop bat bones', () => q.s.sdk.sendDropItem(q.slot(ID.batBones)!), () => q.dialogOpen() || !q.has(ID.batBones), 6, 3);
            await q.converse([/^snarthon candtrick termanto$/i], () => q.sawText(/the deed is done/i) && !q.dialogOpen(), 60);

            await q.walk('to crystal tower', [{ x: CRYSTAL.x, z: CRYSTAL.z + 3, tol: 4 }]);
            await q.dash('to tower door', 2766, 3496, 0, 15);
            await q.openDoor('tower door', 2766, 3495);
            await q.climb('tower up 1', stairs(/climb-up/i, CRYSTAL, 10), /climb-up/i, () => lvl() === 1);
            await q.climb('tower up 2', stairs(/climb-up/i, CRYSTAL, 10), /climb-up/i, () => lvl() === 2);
            const crystal = () => q.findLoc(l => l.id === 62) ?? { id: 62, x: CRYSTAL.x, z: CRYSTAL.z };
            await q.step('excalibur on crystal', () => q.useOnLoc(ID.excalibur, crystal()), () => q.sawText(/set merlin free/i) || q.msgCount(/shatters under the force/i) > 0, 10, 3);
            await closeDlg();
            await q.climb('tower down 1', stairs(/climb-down/i, CRYSTAL, 10), /climb-down/i, () => lvl() === 1);
            await q.climb('tower down 2', stairs(/climb-down/i, CRYSTAL, 10), /climb-down/i, () => lvl() === 0);
            await q.talk('arthur finish merlin', /^king arthur$/i, [], () => questStateOf(q, "Merlin's Crystal") === 'complete', ARTHUR, 40);
            await closeDlg();
        }

        // Start Holy Grail immediately in Camelot (Arthur -> Merlin on floor 1) so Entrana High Priest works in Step 3!
        await q.talk('arthur grail', /^king arthur$/i, [/tell me of this quest/i, /enjoy trying that/i], () => q.sawText(/next to the library/i), { x: 2764, z: 3515 }, 40);
        await q.walk('to camelot stairs grail', [{ x: 2752, z: 3510, tol: 1 }]);
        await q.climb('camelot up grail', stairs(/climb-up/i, { x: 2750, z: 3510 }, 3), /climb-up/i, () => lvl() === 1);
        await q.walk('to workshop door', [{ x: 2764, z: 3503, tol: 0 }]);
        const wdoor = () => q.findLoc(l => l.id === 24 && l.x === 2764 && l.z === 3503) ?? { id: 24, x: 2764, z: 3503 };
        await q.step('workshop in', () => q.opLoc(wdoor(), 1), () => x() > 2764, 6, 4);
        await q.talk('merlin grail', /^merlin$/i, [/thank you for the advice/i], () => q.sawText(/speaking to sir galahad/i), { x: 2767, z: 3500 }, 40);
        await q.dash('workshop door out walk', 2765, 3503, 0, 10);
        await q.step('workshop out', () => q.opLoc(wdoor(), 1), () => x() <= 2764, 6, 4);
        await q.walk('camelot top grail', [{ x: 2752, z: 3511, tol: 1 }]);
        await q.climb('camelot down grail', stairs(/climb-down/i, { x: 2750, z: 3511 }, 3), /climb-down/i, () => lvl() === 0);
        }

        // =========================================================================
        // STEP 3: Port Sarim Barcrawl #9 + Gerrant Oily Rod + Entrana Trip #1
        // =========================================================================
        console.log(`[S8] Step 3: Port Sarim + Entrana Trip #1 t=${q.T()}`);
        const doBarcrawlStop = async (label: string, npcRe: RegExp, at: { x: number; z: number }) => {
            const SIGN_BC = /sign(s|ing)? (your|2) (barcrawl )?cards?|scrawls his signature/i;
            const NIH_BC = /nothing interesting happens|already.*barcrawl/i;
            const BUY_BC = /^(you buy|the bartender (hands|serves|gives) you)/i;
            const bSign = q.msgCount(SIGN_BC);
            const bNih = q.msgCount(NIH_BC);
            const bBuy = q.msgCount(BUY_BC);
            let usedCardAt = -10;
            for (let t = 0; t < 70 && q.msgCount(SIGN_BC) === bSign && q.msgCount(NIH_BC) === bNih; t++) {
                await q.guard(label);
                if (q.dialogOpen()) {
                    const d: any = q.s.sdk.getDialog();
                    if (d?.isOpen && !d.isWaiting) {
                        const opts: any[] = d?.options ?? [];
                        const hit = opts.find((o: any) => /alfred grimhand/i.test(o.text ?? ''));
                        const contOnly = opts.length === 0 || opts.every((o: any) => /click here to continue/i.test(o.text ?? ''));
                        if (hit) {
                            await q.s.sdk.sendClickDialog(hit.index);
                        } else if (contOnly) {
                            await q.s.sdk.sendClickDialog(0);
                        } else {
                            await q.s.direct({ type: 'walkTo', x: x(), z: z(), running: false, reason: 'SDK dismiss barcrawl' });
                            await q.waitUntil(() => !q.dialogOpen(), 5);
                            usedCardAt = -10;
                        }
                    }
                } else if (q.msgCount(BUY_BC) === bBuy && t - usedCardAt >= 8) {
                    const n = q.npc(npcRe) ?? (q.st()?.nearbyNpcs ?? []).filter((m: any) => npcRe.test(m.name ?? '') && (m.distance ?? 99) <= 20).sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99))[0];
                    if (n && q.has(ID.barcrawlCard)) {
                        usedCardAt = t;
                        await q.useOnNpc(ID.barcrawlCard, n);
                    } else {
                        await q.walk(`${label} anchor`, [{ ...at, tol: 2 }]);
                    }
                }
                await waitTicks(q.s, 1);
            }
            if (q.msgCount(SIGN_BC) === bSign && q.msgCount(NIH_BC) === bNih) {
                await q.waitUntil(() => q.msgCount(SIGN_BC) > bSign || q.msgCount(NIH_BC) > bNih, 20);
            }
            await closeDlg();
            if (q.msgCount(SIGN_BC) === bSign && q.msgCount(NIH_BC) === bNih) {
                throw new Error(`${label}: barcrawl card not signed`);
            }
        };
        if (!resumeAtStep6) {
        if (!resumeOnEntrana) {
        if (!resumeAtPortSarim) {
        await q.walk('to catherby bank s3', [{ x: 2809, z: 3441, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([ID.coins]));
        await unwearAll();
        await depositAllExceptIds(q, new Set([ID.coins]));
        const needBuckets = Math.max(0, 4 - bankTotal(ID.bucket));
        if (needBuckets > 0) {
            await closeBankChecked(q);
            await q.walk('to arhein buckets', [{ x: 2803, z: 3430, tol: 2 }]);
            await buyShopResilient(q, /^arhein$/i, [{ nameOrRe: /^bucket$/i, id: ID.bucket, wantTotal: q.cnt(ID.bucket) + needBuckets, stackable: false }]);
            await q.walk('back to catherby bank s3', [{ x: 2809, z: 3441, tol: 2 }]);
            await openBankChecked(q);
        }
        const step3MeleeFood = (bankTotal(ID.death) < 10 || bankTotal(ID.fire) < 50) ? 14 : 9;
        const bringIceGlovesS3 = bankTotal(ID.fireFeather) === 0 && bankTotal(ID.iceGloves) > 0;
        const bringDiamondS3 = bankTotal(ID.dragonLong) === 0 && bankTotal(ID.diamond) > 0 && bankTotal(ID.coins) >= 100_000;
        await withdrawIds(q, [
            { id: ID.barcrawlCard, amount: 1 },
            { id: ID.bucket, amount: 3 },
            { id: ID.knife, amount: 1 },
            ...(bringIceGlovesS3 ? [{ id: ID.iceGloves, amount: 1 }] : []),
            ...(bringDiamondS3 ? [{ id: ID.diamond, amount: 1 }] : []),
            ...clampedRune(ID.air, 500),
            ...clampedRune(ID.fire, 600),
            ...clampedRune(ID.death, 100),
            ...clampedRune(ID.law, 10),
            ...clampedRune(ID.earth, 10),
            ...clampedRune(ID.water, 10),
            ...foodPlan(step3MeleeFood, true),
        ]);
        await closeBankChecked(q);
        if (bringIceGlovesS3 && q.has(ID.iceGloves)) await wear(ID.iceGloves);

        await tele('fally tele port sarim', 'magic:falador_teleport', 2965, 3378);
        }
        // Barcrawl #9 Rusty Anchor
        await q.walk('to rusty anchor', [{ x: 3045, z: 3257, tol: 2 }]);
        await doBarcrawlStop('barcrawl #9 rusty anchor', /^bartender$/i, { x: 3045, z: 3257 });

        // Record Gerrant Blamish Slime gating: requires Hero's Quest started (~hero_in_progress = true)
        recordDiscrepancy(
            SWEEP,
            "Gerrant Blamish Snail Slime Before Hero's Start (Guide L308)",
            'Guide L308 collects Blamish snail slime and builds Oily fishing rod in Step 3 before Entrana Trip #1',
            'gerrant.rs2:9 gates "I want to find out how to catch a lava eel." behind ~hero_in_progress = true (%heroquest > 0); deferred Gerrant -> Harralander (unf) -> Blamish oil -> Oily fishing rod to Step 6 after Achietties starts Hero\'s Quest',
            'bug',
            q.T(),
        );

        // Board Entrana ship (no weapons/armour/axes/pickaxes/staves)
        await q.walk('to entrana monks 1', [{ x: 3046, z: 3236, tol: 2 }]);
        await sail('to entrana 1', /^monk of entrana$/i, [/yes, okay, i'm ready to go/i], { x: 3046, z: 3235 }, { x: 2834, z: 3331 });
        }

        // (b) Holy Grail High Priest + Entrana Church Altar Prayer recharge
        await q.walk('to high priest', [{ x: 2851, z: 3349, tol: 2 }]);
        await q.talk('high priest', /^high priest( of entrana)?$/i, [/ok,? i will go searching/i], () => q.sawText(/good luck with that|spiritually uplifting/i), { x: 2851, z: 3349 }, 60);
        await closeDlg();
        if (pPts() < skillLvl(q, 'Prayer')) {
            await q.step('entrana altar pray', () => {
                const a = q.findLoc(l => /altar/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /pray/i.test(o.text)));
                return a ? q.opLoc(a, q.opIndex(a, /pray/i)) : q.waitTicks(1);
            }, () => pPts() >= skillLvl(q, 'Prayer'), 10, 4);
        }

        // (c) Glassblowing kit: Pipe (2822,3355 on table behind east door 2822,3354), 3x Seaweed (2805,3383), 3x Bucket of sand (sandpit near 2816,3341)
        await q.walk('to pipe door', [{ x: 2823, z: 3354, tol: 0 }]);
        await q.openDoor('entrana pipe door', 2822, 3354).catch(() => {});
        await q.walk('to pipe table', [{ x: 2821, z: 3355, tol: 0 }]);
        await pickup('pickup pipe', ID.glassPipe, 15, 4, true);
        await q.walk('to seaweed', [{ x: 2809, z: 3385, tol: 2 }]);
        for (let i = 0; i < 20 && q.cnt(ID.seaweed) < 3; i++) {
            const g = ground(ID.seaweed);
            if (g && g.reachable !== false) await pickup(`seaweed ${q.cnt(ID.seaweed) + 1}`, ID.seaweed, 8, 2);
            else await waitTicks(q.s, 4);
        }
        await q.walk('to sandpit', [{ x: 2816, z: 3341, tol: 3 }]);
        while (q.cnt(ID.bucketSand) < 3 && q.has(ID.bucket)) {
            const sp = q.findLoc(l => /sand pit|sandpit/i.test(l.name ?? ''));
            if (sp) {
                const b0 = q.cnt(ID.bucketSand);
                await q.useOnLoc(ID.bucket, sp);
                await q.waitUntil(() => q.cnt(ID.bucketSand) > b0, 10);
            } else await waitTicks(q.s, 2);
        }

        // (c2) Kill Entrana Firebird on Trip #1 with Ice gloves so Trip #2 is skipped
        if (!q.has(ID.fireFeather) && bankTotal(ID.fireFeather) === 0 && worn(ID.iceGloves) && q.cnt(ID.death) >= 1 && q.cnt(ID.air) >= 4 && q.cnt(ID.fire) >= 5) {
            await q.walk('to firebird trip 1', [{ x: 2847, z: 3386, tol: 4 }]);
            const FB_BLAST = componentId('magic:fire_blast');
            const fbXp = () => q.xp('Magic') + q.xp('Attack') + q.xp('Strength');
            let lastCast = -99, xp0 = fbXp(), xpAt = q.T();
            for (let t = 0; t < 450 && !ground(ID.fireFeather) && !q.has(ID.fireFeather); t++) {
                await q.guard('firebird trip 1');
                lootGuard.observe(q.st(), q.T());
                if (fbXp() !== xp0) { xp0 = fbXp(); xpAt = q.T(); }
                const fb = (q.st()?.nearbyNpcs ?? []).find((n: any) => n.id === 139 || /^entrana fire\s*bird$/i.test(n.name ?? ''));
                if (!fb) { if (t % 10 === 0) await q.walk('fb1 anchor', [{ x: 2847, z: 3386, tol: 3 }]); xpAt = q.T(); }
                else if (q.T() - xpAt >= 40) { await q.walk('fb1 reset', [{ x: 2834, z: 3338, tol: 2 }]); await q.walk('fb1 back', [{ x: 2847, z: 3386, tol: 3 }]); xpAt = q.T(); }
                else if (q.T() - lastCast >= 5) {
                    lootGuard.noteAttacked(q.st(), fb, q.T());
                    lastCast = q.T();
                    await q.s.direct({ type: 'spellOnNpc', npcIndex: fb.index, spellComponent: FB_BLAST, reason: 'SDK' });
                }
                await waitTicks(q.s, 1);
            }
            if (ground(ID.fireFeather)) await pickup('pickup fire feather trip 1', ID.fireFeather);
        }

        // (a) Lost City Dungeon: Cave monk -> Zombie Bronze axe -> Fire Blast Tree Spirit -> 3x Dramen branch -> Wildy exit
        await q.walk('to cave monk', [{ x: 2822, z: 3374, tol: 2 }]);
        await q.talk('cave monk', /^cave monk$/i, [/risk i will have to take/i], () => z() > 9000, { x: 2822, z: 3374 }, 60, true);
        await closeDlg();
        recordDiscrepancy(
            SWEEP,
            'Lost City Cave Monk 95% Prayer Drain (Guide L309)',
            'Guide L309 relies on Protect from Melee in Entrana Dungeon without Prayer potions',
            'cave_monk.rs2:14 executes stat_sub(prayer, 0, 95) on entering Entrana Dungeon (47 Prayer drops to 3 points); bring 9 high-healing food (5 Swordfish + 4 Lobsters) to tank Tree Spirit',
            'detail',
            q.T(),
        );

        const BLAST = componentId('magic:fire_blast');
        const hasEntranaBlast = () => q.cnt(ID.death) >= 1 && q.cnt(ID.air) >= 4 && q.cnt(ID.fire) >= 5;
        await q.walk('to entrana zombies', [{ x: 2845, z: 9761, tol: 3 }]);
        for (let t = 0; t < 1200 && !q.has(ID.bronzeAxe); t++) {
            await q.guard('entrana zombie axe');
            lootGuard.observe(q.st(), q.T());
            const g = ground(ID.bronzeAxe);
            if (g) { await pickup('bronze axe', ID.bronzeAxe, 6, 3); break; }
            const zmb = q.npc(/^zombie$/i);
            if (zmb && t % 5 === 0) {
                lootGuard.noteAttacked(q.st(), zmb, q.T());
                if (hasEntranaBlast()) await q.s.direct({ type: 'spellOnNpc', npcIndex: zmb.index, spellComponent: BLAST, reason: 'SDK' });
                else await q.attack(zmb);
            }
            await waitTicks(q.s, 1);
        }
        if (!q.has(ID.bronzeAxe)) throw new Error('Failed to loot Bronze axe from Entrana zombies');
        await wear(ID.bronzeAxe);

        const DRAMEN_TREE = { id: 1292, x: 2860, z: 9734 };
        await q.dash('to dramen tree', 2859, 9733, 1, 60);
        await setPfm(true);
        await q.step('spawn tree spirit', () => q.opLoc(DRAMEN_TREE, 1), () => !!q.npc(/^tree spirit$/i), 10, 4);
        await q.dash('tree spirit safespot', 2856, 9730, 0, 20);
        await setPfm(false);
        let spiritDead = false;
        for (let t = 0; t < 500 && !spiritDead; t++) {
            await q.guard('tree spirit');
            if (q.sawText(/tree spirit defeated/i)) { spiritDead = true; break; }
            const sp = q.npc(/^tree spirit$/i);
            const p = q.pos();
            if (sp && p && Math.max(Math.abs(sp.x - p.x), Math.abs(sp.z - p.z)) <= 1 && pPts() > 0 && !prayOn(PFM)) await setPfm(true);
            if (sp && t % 5 === 0) {
                if (hasEntranaBlast()) await q.s.direct({ type: 'spellOnNpc', npcIndex: sp.index, spellComponent: BLAST, reason: 'SDK' });
                else {
                    if (pPts() > 0 && !prayOn(PFM)) await setPfm(true);
                    await q.attack(sp);
                }
            }
            await waitTicks(q.s, 1);
        }
        await setPfm(false);
        await closeDlg();
        for (let i = 0; i < 6 && q.cnt(ID.dramenBranch) < 3; i++) {
            while (q.inv().length >= 28) {
                const fd = [ID.lobster, ID.swordfish].map(id => q.inv().find((k: any) => k.id === id)).find(Boolean);
                if (fd) await q.s.bot.dropItem(fd); else break;
            }
            const b0 = q.cnt(ID.dramenBranch);
            await q.step(`dramen branch ${i}`, () => q.opLoc(DRAMEN_TREE, 1), () => q.cnt(ID.dramenBranch) > b0, 10, 3);
        }
        await q.walk('to magic door', [
            { x: 2860, z: 9741, tol: 0 },
            { x: 2860, z: 9745, tol: 0 },
            { x: 2864, z: 9748, tol: 0 },
            { x: 2871, z: 9749, tol: 0 },
            { x: 2873, z: 9750, tol: 1 },
        ]);
        await q.step('magic door', () => q.opLoc({ id: 2407, x: 2874, z: 9750 }, 1), () => z() < 9000, 8, 4);
        await q.walk('wildy south out', [{ x: 3250, z: 3676, tol: 2 }]);
        await tele('lumby tele lost city', 'magic:lumbridge_teleport', 3221, 3218);

        // =========================================================================
        // STEP 4: Zanaris (Lost City Complete) + Holy Grail Finish
        // =========================================================================
        console.log(`[S8] Step 4: Zanaris + Holy Grail Finish t=${q.T()}`);
        await q.step('craft dramen staff', () => q.useOnItem(ID.knife, ID.dramenBranch), () => q.has(ID.dramenStaff), 5, 3);
        await wear(ID.dramenStaff);
        await q.walk('to zanaris shed', [{ x: 3201, z: 3169, tol: 0 }]);
        await q.step('enter zanaris shed', () => q.opLoc({ id: 2406, x: 3202, z: 3169 }, 1), () => questStateOf(q, 'Lost City') === 'complete', 12, 4);
        await closeDlg();

        // Camelot Tele -> Seers Bank (nearest bank west toward Galahad) -> Holy Grail finish
        await tele('camelot tele post zanaris', 'magic:camelot_teleport', 2757, 3478);
        await q.walk('to seers bank s4', [{ x: 2724, z: 3493, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([ID.coins]));
        await unwearAll();
        await depositAllExceptIds(q, new Set([ID.coins]));
        await withdrawIds(q, [
            { id: ID.excalibur, amount: 1 },
            ...clampedRune(ID.air, 60),
            ...clampedRune(ID.water, 15),
            ...clampedRune(ID.fire, 15),
            ...clampedRune(ID.law, 15),
            ...foodPlan(6, true),
        ]);
        await closeBankChecked(q);
        await wear(ID.excalibur);

        // Holy Grail Finish
        {
            const GALAHAD = { x: 2612, z: 3474 }, MANOR_DOOR = { x: 3108, z: 3353 }, WHISTLE_DOOR = { x: 3106, z: 3361 };
            const BARNABY = { x: 2679, z: 3275 }, CROSSING = { x: 2742, z: 3235 }, TITAN = { x: 2791, z: 4722 };
            const FISHERMAN = { x: 2802, z: 4706 }, BELL = { x: 2762, z: 4694 }, FISHER_KING = { x: 2762, z: 4688 };
            const SACKS = { x: 2960, z: 3507 }, ARTHUR = { x: 2764, z: 3515 };
            const inRealm = () => z() > 4600;
            const blow = async (label: string, arrived: () => boolean) => {
                await q.step(label, () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(ID.whistle)!, optionIndex: 1, reason: 'SDK' }), arrived, 6, 3);
            };
            await q.walk('to galahad', [{ x: GALAHAD.x + 1, z: GALAHAD.z, tol: 2 }]);
            await q.talk('galahad', /^galahad$/i, [/realm of the fisher king/i], () => q.has(ID.napkin), GALAHAD, 60);
            await tele('fally tele whistles', 'magic:falador_teleport', 2965, 3378);
            await q.walk('to manor gate', [{ x: MANOR_DOOR.x, z: 3326, tol: 2 }]);
            await q.dash('to manor door', MANOR_DOOR.x, MANOR_DOOR.z - 1, 0, 35);
            const fdoor = () => q.findLoc(l => l.id === 134 && l.x === MANOR_DOOR.x && l.z === MANOR_DOOR.z) ?? { id: 134, x: MANOR_DOOR.x, z: MANOR_DOOR.z };
            await q.step('manor door', () => q.opLoc(fdoor(), 1), () => z() > MANOR_DOOR.z, 6, 4);
            await q.walk('to manor stairs', [{ x: 3108, z: 3362, tol: 1 }]);
            await q.climb('manor stairs up', stairs(/walk-up|climb-up/i, { x: 3108, z: 3363 }, 3), /walk-up|climb-up/i, () => lvl() === 1);
            await q.walk('to spiral stairs', [{ x: 3104, z: 3364, tol: 2 }]);
            await q.climb('spiral stairs up', stairs(/climb-up/i, { x: 3104, z: 3362 }, 3), /climb-up/i, () => lvl() === 2);
            await q.walk('to whistle door', [{ x: WHISTLE_DOOR.x, z: WHISTLE_DOOR.z + 1, tol: 0 }]);
            const wdoor2 = () => q.findLoc(l => l.id === 22 && l.x === WHISTLE_DOOR.x && l.z === WHISTLE_DOOR.z) ?? { id: 22, x: WHISTLE_DOOR.x, z: WHISTLE_DOOR.z };
            await q.step('whistle door', () => q.opLoc(wdoor2(), 1), () => !!ground(ID.whistle, true), 6, 4);
            for (let i = 0; i < 2; i++) await pickup(`whistle ${i + 1}`, ID.whistle, 15, 5, true);

            // Ardougne Tele -> Altar recharge -> Barnaby -> Realm 1
            await tele('ardy tele grail 1', 'magic:ardougne_teleport', 2661, 3301);
            await rechargeArdougneAltar();
            await q.walk('to barnaby grail 1', [{ x: BARNABY.x, z: BARNABY.z + 1, tol: 2 }]);
            await sail('barnaby grail 1', /^captain barnaby$/i, [/^yes please/i], BARNABY, { x: 2775, z: 3234 });
            await q.walk('to crossing 1', [{ ...CROSSING, tol: 0 }]);
            await blow('whistle into realm 1', inRealm);

            await setPfm(true);
            const titan = () => (q.st()?.nearbyNpcs ?? []).find((n: any) => n.id === 221);
            const beaten = () => q.msgCount(/defeated the black knight titan/i) > 0;
            await q.walk('to titan', [{ x: TITAN.x + 2, z: TITAN.z, tol: 1 }]);
            for (let t = 0; t < 350 && !beaten(); t++) {
                await q.guard('titan');
                const n = titan();
                if (q.dialogOpen()) await q.s.sdk.sendClickDialog(0);
                else if (n && t % 4 === 0 && !isPlayerTargetingNpc(q.st(), n.index)) {
                    await q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2, reason: 'SDK' });
                }
                await waitTicks(q.s, 1);
            }
            await setPfm(false);
            await q.talk('fisherman', /^fisherman$/i, [/get into the castle/i], () => !!ground(ID.bell) || q.sawText(/always bells there/i), FISHERMAN, 40);
            await q.walk('to bell', [{ ...BELL, tol: 1 }]);
            await pickup('take bell', ID.bell);
            const maidenNear = () => (q.st()?.nearbyNpcs ?? []).some((n: any) => /grail maiden/i.test(n.name) && q.near(n.x, n.z, 3));
            for (let t = 0; t < 80 && !q.near(2761, 4692, 1); t++) {
                await q.guard('ring bell');
                if (q.dialogOpen()) await q.s.sdk.sendClickDialog(0);
                else if (maidenNear() || t % 10 === 9) await q.s.direct({ type: 'useInventoryItem', slot: q.slot(ID.bell)!, optionIndex: 1, reason: 'SDK' });
                await waitTicks(q.s, 1);
            }
            await closeDlg();
            await q.walk('to fisher castle stairs', [{ x: 2761, z: 4682, tol: 2 }]);
            await q.climb('fisher castle up', stairs(/climb-up/i, { x: 2761, z: 4680 }, 3), /climb-up/i, () => lvl() === 1);
            await q.walk('to king door 1', [{ x: 2765, z: 4684, tol: 0 }]);
            await q.openDoor('king door 1', 2766, 4684);
            await q.dash('past king door 1', 2767, 4687, 0, 10);
            await q.openDoor('king door 2', 2766, 4688);
            await q.dash('into king room', 2765, 4689, 0, 10);
            await q.talk('fisher king', /^the fisher king$/i, [/don't look too well/i], () => q.sawText(/see if i can find him/i), FISHER_KING, 60);
            await blow('whistle out 1', () => !inRealm());

            await tele('fally tele sacks', 'magic:falador_teleport', 2965, 3378);
            await q.walk('to sacks', [{ x: SACKS.x - 1, z: SACKS.z, tol: 0 }]);
            const sacks = q.findLoc(l => l.id === 23) ?? { id: 23, x: SACKS.x, z: SACKS.z };
            const w0 = q.cnt(ID.whistle);
            await q.step('open sacks', () => q.opLoc(sacks, 2), () => q.dialogOpen(), 8, 3);
            await q.converse([/your father wishes to speak to you/i], () => q.cnt(ID.whistle) < w0 && !q.dialogOpen(), 60);

            await tele('ardy tele grail 2', 'magic:ardougne_teleport', 2661, 3301);
            await q.walk('to barnaby grail 2', [{ x: BARNABY.x, z: BARNABY.z + 1, tol: 2 }]);
            await sail('barnaby grail 2', /^captain barnaby$/i, [/^yes please/i], BARNABY, { x: 2775, z: 3234 });
            await q.walk('to crossing 2', [{ ...CROSSING, tol: 0 }]);
            await blow('whistle into realm 2', inRealm);
            await q.walk('to grail stairs', [{ x: 2647, z: 4682, tol: 2 }]);
            await q.climb('grail stairs up', stairs(/climb-up/i, { x: 2648, z: 4683 }, 3), /climb-up/i, () => lvl() === 1);
            await q.climb('grail ladder up', stairs(/climb-up/i, { x: 2651, z: 4684 }, 4), /climb-up/i, () => lvl() === 2);
            await pickup('take grail', ID.grail, 15, 5, true);
            await blow('whistle out 2', () => !inRealm());

            await tele('camelot tele grail end', 'magic:camelot_teleport', 2757, 3478);
            await q.talk('arthur grail end', /^king arthur$/i, [], () => questStateOf(q, 'Holy Grail') === 'complete', ARTHUR, 40);
            await closeDlg();
        }

        // =========================================================================
        // STEP 5: Karamja Mega-Trip (Jungle Potion -> Shilo -> Gems -> TBWT + Barcrawl #10 -> Dragon Slayer)
        // =========================================================================
        console.log(`[S8] Step 5a+5b: Jungle Potion + Shilo Village t=${q.T()}`);
        await tele('ardy tele step 5', 'magic:ardougne_teleport', 2661, 3301);
        await rechargeArdougneAltar();
        await q.walk('to ardy bank s5', [{ x: 2655, z: 3283, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([ID.coins]));
        await withdrawIds(q, [
            { id: ID.excalibur, amount: 1 },
            { id: bestOwnedPickaxeId(q) ?? ID.pickaxe, amount: 1 },
            { id: ID.spade, amount: 1 },
            { id: ID.litCandle, amount: 1 },
            { id: ID.rope, amount: 1 },
            { id: ID.chisel, amount: 1 },
            { id: ID.bronzeWire, amount: 1 },
            { id: ID.bones, amount: 3 },
            { id: ID.antipoison1, amount: Math.min(1, bankTotal(ID.antipoison1)) },
            ...foodPlan(13, false),
        ]);
        await closeBankChecked(q);
        await wear(ID.excalibur);

        await q.walk('to barnaby s5', [{ x: 2679, z: 3276, tol: 2 }]);
        await sail('barnaby s5', /^captain barnaby$/i, [/^yes please/i], { x: 2679, z: 3275 }, { x: 2775, z: 3234 });

        // 5a: Jungle Potion
        {
            const TRUFITUS = { x: 2809, z: 3086 };
            const POTHOLE = { id: 2584, x: 2824, z: 3118 }, ROCKS_OUT = { id: 2585, x: 2830, z: 9522 };
            const HERBS: Array<[string, number, { x: number; z: number }, number, number]> = [
                ['snake weed', 2575, { x: 2760, z: 3014 }, ID.snakeWeedU, ID.snakeWeedC],
                ['ardrigal', 2577, { x: 2870, z: 3115 }, ID.ardrigalU, ID.ardrigalC],
                ['sito foil', 2579, { x: 2789, z: 3047 }, ID.sitoU, ID.sitoC],
                ['volencia moss', 2581, { x: 2851, z: 3035 }, ID.volenciaU, ID.volenciaC],
                ['rogues purse', 2583, { x: 2869, z: 9517 }, ID.roguesU, ID.roguesC],
            ];
            await q.walk('to trufitus jp', [{ ...TRUFITUS, tol: 3 }]);
            await q.talk('trufitus jp start', /^trufitus$/i, [/where is everyone/i, /me\? how can i help/i, /just the challenge for me/i], () => q.sawText(/snake weed/i), TRUFITUS, 120);
            for (const [label, locId, spot, unid, clean] of HERBS) {
                const cave = locId === 2583;
                if (cave) {
                    await q.walk('to jp pothole', [{ x: POTHOLE.x, z: POTHOLE.z + 2, tol: 2 }]);
                    await q.step('enter jp cave', () => q.opLoc(POTHOLE, 2), () => q.dialogOpen() || z() > 9000, 8, 4);
                    await q.converse([/yes, i'll enter the cave/i], () => z() > 9000, 20);
                }
                await q.walk(`to ${label}`, [{ ...spot, tol: 3 }]);
                await q.step(`search ${label}`, () => { const l = q.findLoc(k => k.id === locId); return l ? q.opLoc(l, 2) : q.waitTicks(1); }, () => q.has(unid), 12, 5);
                await closeDlg();
                await q.step(`id ${label}`, () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(unid)!, optionIndex: 1, reason: 'SDK' }), () => q.has(clean), 4, 4);
                if (cave) {
                    await q.walk('to jp cave exit', [{ x: ROCKS_OUT.x + 1, z: ROCKS_OUT.z, tol: 1 }]);
                    await q.step('leave jp cave', () => q.opLoc(ROCKS_OUT, 1), () => z() < 9000, 10, 4);
                }
                await q.talk(`give ${label}`, /^trufitus$/i, [/^of course/i], () => !q.has(clean), TRUFITUS, 80);
            }
            await q.talk('trufitus jp end', /^trufitus$/i, [], () => questStateOf(q, 'Jungle Potion') === 'complete', TRUFITUS, 40);
            await closeDlg();
        }

        // 5b: Shilo Village
        {
            const MOSOL = { x: 2883, z: 2951 }, TRUFITUS = { x: 2809, z: 3086 }, MOUND = { x: 2921, z: 2999 };
            const RUBBLE_UP = { x: 2887, z: 9373 }, RUBBLE_DN = { x: 2886, z: 9283 };
            const BOOK = { id: 2222, x: 2885, z: 9317 }, SACKS = { id: 2223, x: 2939, z: 9285 };
            const GALLOWS = { id: 2224, x: 2934, z: 9325 }, FALLS = { id: 2225, x: 2940, z: 9349 };
            const CLIMB = { id: 2231, x: 2794, z: 2979 }, CAIRN = { id: 2234, x: 2762, z: 2990 };
            const DOLMEN = { id: 2235, x: 2766, z: 9364 }, HOLDS = { id: 2236, x: 2765, z: 9376 };
            const SACRED = { x: 2796, z: 3088 }, TREES = { id: 2237, x: 2915, z: 3092 };
            const locZ = (l: { id: number; x: number; z: number }) => q.locAt(l.x, l.z) ?? q.findLoc((k: any) => k.id === l.id && Math.abs(k.x - l.x) <= 2 && Math.abs(k.z - l.z) <= 2) ?? l;
            const invOp = (id: number, re: RegExp) => {
                const it = q.inv().find((i: any) => i.id === id);
                const op = (it?.optionsWithIndex ?? []).find((o: any) => re.test(o.text))?.opIndex ?? 1;
                return q.s.direct({ type: 'useInventoryItem', slot: it?.slot ?? 0, optionIndex: op, reason: 'SDK' });
            };
            const clearUndead = async (label: string) => {
                for (let k = 0; k < 6; k++) {
                    const n = (q.st()?.nearbyNpcs ?? []).filter((m: any) => /^undead one$/i.test(m.name) && m.reachable !== false && m.distance <= 5 && (m.targetIndex ?? -1) >= 0).sort((a: any, b: any) => a.distance - b.distance)[0];
                    if (!n) return;
                    for (let j = 0; j < 8 && (q.st()?.nearbyNpcs ?? []).some((m: any) => m.index === n.index); j++) {
                        await q.guard(label);
                        await q.attack(n);
                        await q.waitUntil(() => !(q.st()?.nearbyNpcs ?? []).some((m: any) => m.index === n.index), 6);
                    }
                    await waitTicks(q.s, 1);
                }
            };
            const answerZq = async (pats: RegExp[], ok: () => boolean, maxTicks: number) => {
                for (let i = 0; i < maxTicks && !q.stats.died; i++) {
                    if (ok()) return true;
                    const d: any = q.s.sdk.getDialog();
                    if (d?.isOpen && !d.isWaiting) {
                        const opts: any[] = d.options ?? [];
                        let opt: any;
                        for (const re of pats) { opt = opts.find((o: any) => re.test(o.text)); if (opt) break; }
                        await q.s.sdk.sendClickDialog(opt ? opt.index : 0);
                    }
                    await waitTicks(q.s, 1);
                }
                return ok();
            };
            const act = async (label: string, send: () => unknown, pats: RegExp[], ok: () => boolean, ticks = 25, tries = 5) => {
                for (let i = 0; i < tries && !ok(); i++) {
                    await q.guard(label);
                    if (z() > 9000) await clearUndead(label);
                    await send();
                    await answerZq(pats, ok, ticks);
                }
                await answerZq([], () => !q.dialogOpen(), 8);
                if (!ok()) throw new Error(`Shilo step failed: ${label}`);
            };
            const stones = async (north: boolean) => {
                let started = false;
                const done = () => started && (north ? z() >= 2951 : z() <= 2947);
                await q.walk(`stones ${north ? 'n' : 's'}`, [{ x: 2925, z: north ? 2947 : 2951, tol: 0 }]);
                started = true;
                for (let i = 0; i < 16 && !done(); i++) {
                    await q.guard('stones');
                    if (x() !== 2925 || (north ? z() < 2947 : z() > 2951)) {
                        await waitTicks(q.s, 8);
                        if (done()) break;
                        await q.walk('stones bank', [{ x: 2925, z: north ? 2947 : 2951, tol: 0 }]);
                        continue;
                    }
                    const nz = z() + (north ? 1 : -1);
                    const st = q.findLoc(l => l.id >= 2333 && l.id <= 2335 && l.x === 2925 && l.z === nz);
                    const z0 = z();
                    if (st) await q.opLoc(st, 1);
                    else await q.s.direct({ type: 'walkTo', x: 2925, z: nz, running: false, reason: 'SDK' });
                    await q.waitUntil(() => z() !== z0 && !q.pos()?.isMoving, 8);
                    await waitTicks(q.s, 1);
                }
                if (!done()) throw new Error('Shilo stepping stones failed');
            };
            const toBervirius = async () => {
                for (let crossed = false, k = 0; !crossed; k++) {
                    if (k >= 5) throw new Error('cairn bridge falls');
                    await q.walk('to cairn rocks', [{ x: CLIMB.x + 2, z: CLIMB.z, tol: 0 }]);
                    for (let i = 0; i < 8 && x() > 2791; i++) {
                        await q.guard('cairn climb');
                        const t0 = q.s.tick();
                        const lx = x() > 2794 ? 2794 : 2792;
                        const r = q.findLoc(l => l.id === CLIMB.id && l.x === lx && l.z === z()) ?? q.findLoc(l => l.id === CLIMB.id && l.x === lx) ?? { id: CLIMB.id, x: lx, z: CLIMB.z };
                        await q.opLoc(r, 1);
                        await q.waitUntil(() => x() <= lx - 1 || msgSince(/fall and hurt/i, t0), 12);
                        await waitTicks(q.s, 1);
                    }
                    crossed = await crossBridge(2770, 2979, 1);
                }
                await q.walk('to stacked rocks', [{ x: 2762, z: 2989, tol: 1 }]);
                await act('crawl cairn', () => q.opLoc(locZ(CAIRN), 2), [/yes please/i], () => z() > 9000, 25, 6);
            };
            const fromCairn = async () => {
                await q.walk('cairn bridge back', [{ x: 2770, z: 2979, tol: 1 }]);
                if (!await crossBridge(2791, 2979, 0)) return;
                for (let i = 0; i < 6 && x() < 2795; i++) {
                    await q.guard('cairn climb back');
                    if (x() !== 2791 || z() !== 2979) await q.walk('cairn west', [{ x: 2791, z: 2979, tol: 0 }]);
                    const r = q.findLoc(l => l.id === CLIMB.id && l.x === 2792 && l.z === 2979) ?? { id: CLIMB.id, x: 2792, z: 2979 };
                    await q.opLoc(r, 1);
                    await q.waitUntil(() => x() >= 2795, 12);
                    await waitTicks(q.s, 1);
                }
            };

            await q.walk('to mosol rei', [{ x: MOSOL.x + 1, z: MOSOL.z, tol: 3 }]);
            await act('mosol', () => { const n = q.npc(/^mosol rei$/i); return n ? q.talkTo(n) : q.waitTicks(1); },
                [/yes, i.m sure/i, /go to see the shaman/i, /what can we do/i, /rashiliyia\? who is she/i, /why do i need to run/i], () => q.has(ID.belt), 120, 3);
            await q.walk('to trufitus zq', [{ x: TRUFITUS.x + 1, z: TRUFITUS.z, tol: 3 }]);
            await act('trufitus zq', () => { const n = q.npc(/^trufitus$/i); return n ? q.useOnNpc(ID.belt, n) : q.waitTicks(1); },
                [/yes, i will seriously look/i, /going to search for ah za rhoon/i, /why was it called ah za rhoon/i, /mosol rei said something about a legend/i],
                () => !q.has(ID.belt), 120, 3);

            await stones(true);
            await q.walk('to mound', [{ x: MOUND.x, z: MOUND.z - 2, tol: 2 }]);
            const mound = () => q.findLoc(l => l.id >= 2217 && l.id <= 2219 && Math.abs(l.x - MOUND.x) <= 1 && Math.abs(l.z - MOUND.z) <= 1) ?? { id: 2217, ...MOUND };
            let t0 = q.s.tick();
            await act('search mound', () => q.opLoc(mound(), 2), [], () => q.sawText(/may need some tools/i) || msgSince(/start digging/i, t0), 10, 3);
            t0 = q.s.tick();
            await act('dig mound', () => q.useOnLoc(ID.spade, mound()), [], () => msgSince(/might just be able to crawl/i, t0) || q.sawText(/already excavated/i), 15, 3);
            await act('candle mound', () => q.useOnLoc(ID.litCandle, mound()), [], () => !q.has(ID.litCandle), 15, 3);
            await act('rope mound', () => q.useOnLoc(ID.rope, mound()), [], () => !q.has(ID.rope), 15, 3);
            await act('enter fissure', () => q.opLoc(mound(), 2), [/give it a go/i], () => z() > 9000, 25, 4);
            await dropAllId(q, ID.spade);

            await q.walk('to rubble', [{ x: RUBBLE_UP.x + 2, z: RUBBLE_UP.z, tol: 0 }]);
            const rubble = () => q.findLoc(l => l.id === 2220) ?? { id: 2220, ...RUBBLE_UP };
            await act('rubble down', () => { const r = rubble(); return q.opLoc(r, q.opIndex(r, /search/i)); }, [/wriggle through/i], () => z() < 9300, 20, 4);
            await q.dash('to zq book', BOOK.x + 1, BOOK.z, 1, 45);
            await act('zq book', () => q.opLoc(locZ(BOOK), 2), [/quite sure/i], () => q.has(ID.tattered), 25, 6);
            await act('read tattered', () => invOp(ID.tattered, /read/i), [/yes please/i], () => q.sawText(/bervirius/i) && !q.dialogOpen(), 15, 3);
            await q.s.direct({ type: 'closeModal', reason: 'SDK' });
            await q.dash('to gallows', GALLOWS.x - 1, GALLOWS.z, 2, 60);
            await act('gallows', () => q.opLoc(locZ(GALLOWS), 2), [/may find something/i], () => q.has(ID.zbones), 25, 4);
            await q.dash('to zq sacks', SACKS.x - 1, SACKS.z, 2, 50);
            await act('zq sacks', () => q.opLoc(locZ(SACKS), 2), [], () => q.has(ID.crumpled), 15, 4);
            await q.s.direct({ type: 'closeModal', reason: 'SDK' });
            await act('read crumpled', () => invOp(ID.crumpled, /read/i), [/yes please/i], () => !!((q.st() as any)?.interface?.isOpen), 15, 4);
            await q.s.direct({ type: 'closeModal', reason: 'SDK' });
            await q.dash('to rubble up', RUBBLE_DN.x + 1, RUBBLE_DN.z, 2, 55);
            await act('rubble up', () => { const r = rubble(); return q.opLoc(r, q.opIndex(r, /search/i)); }, [/wriggle through/i], () => z() > 9340, 20, 4);
            await q.dash('to falls', FALLS.x - 2, FALLS.z, 2, 65);
            await act('falls', () => q.opLoc(locZ(FALLS), 2), [/follow the path/i], () => z() < 4000, 25, 4);
            if (z() > 2947) await waitTicks(q.s, 8);
            if (z() >= 2951) await stones(false);

            await toBervirius();
            await q.walk('to dolmen', [{ x: DOLMEN.x - 1, z: DOLMEN.z + 2, tol: 2 }]);
            await act('dolmen', () => q.opLoc(locZ(DOLMEN), 2), [], () => q.has(ID.pommel) && q.has(ID.zqNotes), 25, 3);
            await act('ivory beads', () => q.useOnItem(ID.chisel, ID.pommel), [], () => q.has(ID.ibeads), 10, 3);
            await act('dead beads', () => q.useOnItem(ID.bronzeWire, ID.ibeads), [], () => q.has(ID.dbeads), 10, 3);
            await dropAllId(q, ID.zqNotes);
            await q.walk('to holds', [{ x: HOLDS.x - 1, z: HOLDS.z, tol: 1 }]);
            for (let i = 0; i < 6 && z() > 9000; i++) { await q.opLoc(locZ(HOLDS), 1); await q.waitUntil(() => z() < 9000, 12); }
            await fromCairn();

            await q.walk('to sacred ground', [{ ...SACRED, tol: 1 }]);
            await act('bury zbones', () => invOp(ID.zbones, /bury|^drop/i), [], () => q.has(ID.shard), 20, 4);

            await stones(true);
            await q.walk('to hidy trees', [{ x: TREES.x + 1, z: TREES.z + 1, tol: 2 }]);
            const tdoor = () => q.findLoc(l => [2240, 2241, 2238, 2239].includes(l.id));
            await act('trees', () => q.opLoc(locZ(TREES), 2), [], () => !!tdoor(), 10, 4);
            await act('search tomb door', () => { const d = tdoor(); return d ? q.opLoc(d, 2) : q.waitTicks(1); }, [], () => q.sawText(/made out of bone/i), 12, 4);
            await act('bone key', () => q.useOnItem(ID.chisel, ID.shard), [], () => q.has(ID.boneKey), 10, 3);
            await act('key on tomb door', () => { const d = tdoor(); return d ? q.useOnLoc(ID.boneKey, d) : q.opLoc(locZ(TREES), 2); }, [], () => !!q.findLoc(l => [2238, 2239].includes(l.id)), 12, 4);
            await wear(ID.dbeads);
            await dropAllId(q, ID.chisel);
            await dropAllId(q, ID.bronzeWire);
            await act('enter rash tomb', () => { const d = q.findLoc(l => [2238, 2239].includes(l.id)); return d ? q.opLoc(d, 1) : q.waitTicks(1); }, [], () => z() > 9000, 12, 4);

            const gate = () => q.findLoc(l => (l.id === 2255 || l.id === 2256) && l.z === 9516);
            await q.walk('to tomb gate', [{ x: 2929, z: 9518, tol: 1 }]);
            await act('tomb gate', () => { const g = gate(); return g ? q.opLoc(g, 1) : q.waitTicks(1); }, [], () => z() <= 9515, 12, 4);
            await setPfm(true);
            await act('tomb rocks down', () => { const r = q.findLoc(l => l.id === 2257); return r ? q.opLoc(r, 1) : q.waitTicks(1); }, [], () => z() <= 9511, 12, 4);
            await q.walk('to bone door', [{ x: 2892, z: 9479, tol: 1 }]);
            const bdoor = () => q.findLoc(l => l.id >= 2246 && l.id <= 2250 && l.z === 9480);
            for (let i = 0; i < 8 && z() <= 9480; i++) {
                await q.guard('bone door');
                const n0 = q.cnt(ID.bones), d = bdoor();
                if (d && n0 > 0) await q.useOnLoc(ID.bones, d);
                else if (d) await q.opLoc(d, 1);
                await q.converse([], () => (n0 > 0 && q.cnt(ID.bones) < n0) || z() > 9480, 10);
                await q.converse([], () => !q.dialogOpen() || z() > 9480, 10);
            }
            const ensureTombPrayer = async () => {
                if (pPts() <= 15) {
                    const pp = findAny(PRAYER_POTS);
                    if (pp) { await q.s.direct({ type: 'useInventoryItem', slot: q.slot(pp)!, optionIndex: 1, reason: 'SDK' }); await waitTicks(q.s, 2); }
                }
                if (pPts() > 0 && !prayOn(PFM)) await setPfm(true);
            };
            await ensureTombPrayer();
            const dol = () => q.findLoc(l => l.id === 2258 && l.z === 9487) ?? { id: 2258, x: 2892, z: 9487 };
            const appeared = () => q.sawText(/something appear on the dolmen/i) || msgSince(/something appear on the dolmen/i, 0);
            const summon = () => act('summon nazastarool', () => q.opLoc(dol(), 2), [], () => !!q.npc(/^nazastarool$/i) || appeared(), 30, 4);
            await summon();
            const killNaza = async (label: string) => {
                for (let i = 0; i < 40; i++) {
                    await q.guard(label);
                    await ensureTombPrayer();
                    const n = q.npc(/^nazastarool$/i);
                    if (!n) return;
                    await q.attack(n);
                    await q.waitUntil(() => !(q.st()?.nearbyNpcs ?? []).some((m: any) => m.index === n.index) || q.dialogOpen() || appeared(), 8);
                    if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 8, false);
                }
            };
            for (let f = 1; f <= 3 && !appeared(); f++) {
                await clearUndead(`naza ${f}`);
                if (!q.npc(/^nazastarool$/i) && !appeared()) await q.converse([], () => !!q.npc(/^nazastarool$/i) || appeared(), 25, false);
                if (!q.npc(/^nazastarool$/i) && !appeared()) await summon();
                await killNaza(`naza ${f}`);
                await q.converse([], () => !!q.npc(/^nazastarool$/i) || appeared(), 25, false);
            }
            await closeDlg();
            for (let i = 0; i < 10 && !q.has(ID.corpse); i++) {
                await q.guard('corpse');
                await ensureTombPrayer();
                if (z() <= 9480) { const d = q.findLoc(l => l.id >= 2246 && l.id <= 2251 && l.z === 9480); if (d) await q.opLoc(d, 1); await q.waitUntil(() => z() > 9480, 6); continue; }
                if (q.npc(/^nazastarool$/i)) { await killNaza('naza extra'); await q.converse([], () => appeared() || !q.dialogOpen(), 15, false); continue; }
                await q.opLoc(dol(), 2);
                await q.converse([], () => q.has(ID.corpse) || !!q.npc(/^nazastarool$/i), 15);
            }
            await ensureTombPrayer();
            await q.walk('to bone door inside', [{ x: 2892, z: 9481, tol: 1 }]);
            await act('bone door out', () => { const d = q.findLoc(l => l.id >= 2246 && l.id <= 2251 && l.z === 9480); return d ? q.opLoc(d, 1) : q.waitTicks(1); }, [], () => z() <= 9480, 12, 4);
            await q.walk('to tomb rocks up', [{ x: 2928, z: 9510, tol: 1 }]);
            await act('tomb rocks up', () => { const r = q.findLoc(l => l.id === 2257); return r ? q.opLoc(r, 1) : q.waitTicks(1); }, [], () => z() >= 9515, 12, 6);
            await setPfm(false);
            await act('tomb gate out', () => { const g = gate(); return g ? q.opLoc(g, 1) : q.waitTicks(1); }, [], () => z() >= 9517, 12, 4);
            await q.walk('to tomb exit', [{ x: 2929, z: 9525, tol: 1 }]);
            await act('tomb exit', () => { const d = q.findLoc(l => l.id === 2242 || l.id === 2243); return d ? q.useOnLoc(ID.boneKey, d) : q.waitTicks(1); }, [], () => z() < 4000, 12, 4);

            await stones(false);
            await toBervirius();
            await q.walk('to dolmen 2', [{ x: DOLMEN.x - 1, z: DOLMEN.z + 2, tol: 2 }]);
            await act('corpse on dolmen', () => q.useOnLoc(ID.corpse, locZ(DOLMEN)), [], () => questStateOf(q, 'Shilo Village') === 'complete', 25, 4);
            await closeDlg();
            await q.walk('to holds 2', [{ x: HOLDS.x - 1, z: HOLDS.z, tol: 1 }]);
            for (let i = 0; i < 6 && z() > 9000; i++) { await q.opLoc(locZ(HOLDS), 1); await q.waitUntil(() => z() < 9000, 12); }
            await fromCairn();
        }

        // Enter Shilo Village + Mine Gem Rocks (2x Ruby + 5x other gems)
        console.log(`[S8] Step 5b-gems: Shilo Gem Mine t=${q.T()}`);
        const shiloMetalGate = () => q.findLoc(l => (l.id === 2259 || l.id === 2260) || (/gate/i.test(l.name ?? '') && l.x === 2875 && l.z >= 2950 && l.z <= 2955));
        const shiloWoodGate = () => q.findLoc(l => (l.id === 2261 || l.id === 2262) || (/gate/i.test(l.name ?? '') && l.x === 2867 && l.z >= 2950 && l.z <= 2955));
        const enterShiloGates = async () => {
            await q.walk('to shilo gate area', [{ x: 2880, z: 2952, tol: 2 }]);
            await q.step('open shilo cart', () => q.opLoc({ id: 2216, x: 2877, z: 2951 }, 2), () => q.dialogOpen() || x() <= 2876, 12, 4);
            if (x() > 2876) await q.converse([/yes.*nimble/i], () => x() <= 2876, 25);
            await closeDlg();
            await q.step('enter shilo metal gate', () => { const g = shiloMetalGate(); return g ? q.opLoc(g, 1) : q.waitTicks(1); }, () => x() <= 2874, 12, 5);
            await q.dash('to shilo wood gate', 2868, 2952, 1, 20);
            await q.step('enter shilo wood gate', () => { const g = shiloWoodGate(); return g ? q.opLoc(g, 1) : q.waitTicks(1); }, () => x() <= 2867, 12, 5);
        };
        const exitShiloGates = async () => {
            await q.walk('to shilo wood gate exit', [{ x: 2866, z: 2952, tol: 1 }]);
            await q.step('exit shilo wood gate', () => { const g = shiloWoodGate(); return g ? q.opLoc(g, 1) : q.waitTicks(1); }, () => x() >= 2868, 12, 5);
            await q.dash('to shilo metal gate exit', 2874, 2952, 1, 20);
            await q.step('exit shilo metal gate', () => { const g = shiloMetalGate(); return g ? q.opLoc(g, 1) : q.waitTicks(1); }, () => x() >= 2875, 12, 5);
            await q.step('exit shilo cart', () => q.opLoc({ id: 2216, x: 2877, z: 2951 }, 2), () => x() >= 2879, 12, 5);
        };
        await enterShiloGates();
        await q.walk('to shilo bank 1', [{ x: 2852, z: 2955, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([ID.coins, ...PICKAXE_IDS, ID.excalibur]));
        await closeBankChecked(q);
        await q.walk('to shilo gem rocks', [{ x: 2825, z: 2997, tol: 3 }]);
        while (q.cnt(1619) < 2 || ALL_BANK_SHILO_GEMS.reduce((s, id) => s + q.cnt(id), 0) < 7) {
            await q.guard('gem mine');
            if (q.dialogOpen()) await closeDlg();
            if (q.inv().length >= 26) {
                const junk = [1625, 1627, 1629].map(id => q.inv().find((i: any) => i.id === id)).find(Boolean)
                    ?? (q.cnt(1623) > 4 ? q.inv().find((i: any) => i.id === 1623) : undefined)
                    ?? (q.inv().length >= 27 ? [1623, 1621].map(id => q.inv().find((i: any) => i.id === id)).find(Boolean) : undefined);
                if (junk) { await q.s.bot.dropItem(junk); continue; }
            }
            const r = q.findLoc(l => l.id === 2111);
            if (r) {
                const c0 = ALL_BANK_SHILO_GEMS.reduce((s, id) => s + q.cnt(id), 0);
                await q.opLoc(r, 1);
                await q.waitUntil(() => ALL_BANK_SHILO_GEMS.reduce((s, id) => s + q.cnt(id), 0) > c0 || q.dialogOpen(), 14);
            } else await waitTicks(q.s, 2);
        }

        // 5c: Tai Bwo Wannai Trio + Barcrawl #10 (Zambo)
        console.log(`[S8] Step 5c: TBWT + Barcrawl #10 t=${q.T()}`);
        await q.walk('to shilo bank tbwt', [{ x: 2852, z: 2955, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([ID.coins]));
        const needPpot5c = bankTotal(PRAYER_POTS) === 0 ? 1 : 0;
        await withdrawIds(q, [
            { id: ID.toadflax, amount: 2 },
            { id: ID.toadLegs, amount: 2 },
            ...(needPpot5c ? [{ id: ID.ranarr, amount: Math.min(1, bankTotal(ID.ranarr)) }, { id: ID.snapeGrass, amount: Math.min(1, bankTotal(ID.snapeGrass)) }] : []),
            { id: ID.vialWater, amount: 2 + needPpot5c },
        ]);
        await closeBankChecked(q);
        // Brew 2x Agility potion(3) (Herblore 46 >= 34) + 1x Prayer potion(3) (46 >= 38)
        while (q.has(ID.toadflax) && q.has(ID.vialWater)) {
            const c0 = q.cnt(ID.toadflaxUnf);
            await q.step('toadflax unf', () => q.useOnItem(ID.toadflax, ID.vialWater), () => q.cnt(ID.toadflaxUnf) > c0, 6, 3);
        }
        while (q.has(ID.toadflaxUnf) && q.has(ID.toadLegs)) {
            const c0 = q.cnt(ID.agilityPot3);
            await q.step('agility pot', () => q.useOnItem(ID.toadLegs, ID.toadflaxUnf), () => q.cnt(ID.agilityPot3) > c0, 6, 3);
        }
        if (q.has(ID.ranarr) && q.has(ID.vialWater) && q.has(ID.snapeGrass)) {
            await q.step('ranarr unf', () => q.useOnItem(ID.ranarr, ID.vialWater), () => q.has(ID.ranarrUnf), 6, 3);
            await q.step('prayer pot', () => q.useOnItem(ID.snapeGrass, ID.ranarrUnf), () => q.has(ID.prayerPot3), 6, 3);
        }
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([ID.coins]));
        await withdrawIds(q, [
            { id: ID.staffFire, amount: 1 },
            ...(bankTotal(ID.staffAir) > 0 ? [{ id: ID.staffAir, amount: 1 }] : []),
            ...(bankTotal(ID.oakShortbow) > 0 ? [{ id: ID.oakShortbow, amount: 1 }] : []),
            ...(bankTotal(ID.ironArrow) > 0 ? [{ id: ID.ironArrow, amount: Math.min(600, bankTotal(ID.ironArrow)) }] : []),
            ...(bankTotal(ID.bronzeArrow) > 0 ? [{ id: ID.bronzeArrow, amount: Math.min(600, bankTotal(ID.bronzeArrow)) }] : []),
            { id: ID.excalibur, amount: 1 },
            ...clampedRune(ID.air, Math.max(0, Math.min(1800, bankTotal(ID.air) - 950))),
            ...clampedRune(ID.mind, 1200),
            ...clampedRune(ID.chaos, 400),
            ...clampedRune(ID.nature, 5),
            ...(bankTotal(ID.nature) < 1 && bankTotal(ID.tinderbox) > 0 ? [{ id: ID.tinderbox, amount: 1 }] : []),
            ...foodPlan(10, false),
        ]);
        await withdrawFirstAvailable(PRAYER_POTS);
        await closeBankChecked(q);

        // Exit Shilo Gates (wooden gate x=2867 -> metal gate x=2875 -> cart x=2877) -> Tai Bwo Wannai
        await exitShiloGates();
        console.log(`[5c] exited shilo t=${q.T()} pos=${x()},${z()}`);
        await wear(ID.excalibur);

        {
            const LADDER = { id: 1747, x: 2782, z: 3087 }, LADDER_TOP = { id: 1746, x: 2782, z: 3087 };
            const FIRE = { id: 2732, x: 2789, z: 3048 };
            const FIRE_STRIKE = componentId('magic:fire_strike'), SUPERHEAT = componentId('magic:superheat_item');
            const timfraku = async (label: string, pats: RegExp[], ok: () => boolean) => {
                if (lvl() !== 1) {
                    await q.walk(`${label} ladder`, [{ x: 2782, z: 3086, tol: 1 }]);
                    await q.climb(`${label} up`, () => q.locAt(LADDER.x, LADDER.z) ?? LADDER, /climb-up/i, () => lvl() === 1);
                }
                await q.talk(label, /^timfraku$/i, pats, ok, { x: 2782, z: 3086 }, 80);
            };
            const give = async (label: string, item: number, re: RegExp, at: { x: number; z: number }, pats: RegExp[], ok: () => boolean, ticks = 60) => {
                if (!q.npc(re)) await q.walk(`${label} approach`, [{ ...at, tol: 4 }]);
                for (let i = 0; i < 4 && !ok(); i++) {
                    await q.guard(label);
                    if (!q.dialogOpen() && q.has(item)) {
                        const n = q.npc(re);
                        if (n) await q.useOnNpc(item, n);
                        await q.waitUntil(() => q.dialogOpen() || ok(), 20);
                    }
                    await q.converse(pats, () => ok() && !q.dialogOpen(), ticks);
                }
                if (!ok()) throw new Error(`TBWT give ${label} failed`);
            };
            await timfraku('timfraku start', [/roving adventurer/i, /trufitus sent me/i, /your gratitude is all/i, /^yes$/i], () => q.sawText(/we shall see, bwana/i) && !q.dialogOpen());
            await q.climb('timfraku down', () => q.locAt(LADDER_TOP.x, LADDER_TOP.z) ?? LADDER_TOP, /climb-down/i, () => lvl() === 0);
            console.log(`[5c] timfraku started t=${q.T()}`);

            // Jogre Bones + Iron Spear (Pothole dungeon 1-tile alcove safespot 2841,9506 behind nastyfungus_dark 1171!)
            await q.walk('to tbwt pothole', [{ x: 2824, z: 3120, tol: 2 }]);
            await q.step('enter tbwt cave', () => q.opLoc({ id: 2584, x: 2824, z: 3118 }, 2), () => q.dialogOpen() || z() > 9000, 8, 4);
            await q.converse([/yes, i'll enter/i], () => z() > 9000, 20);
            await wear(ID.staffFire);
            const FIRE_BOLT = componentId('magic:fire_bolt'), WIND_STRIKE = componentId('magic:wind_strike');
            const pickTbwtSpell = async (reserveMind = 0): Promise<number | undefined> => {
                if (q.cnt(ID.air) >= 3 && (heldOrWorn(ID.staffFire) || q.cnt(ID.fire) >= 4) && q.has(ID.chaos)) {
                    if (heldOrWorn(ID.staffFire)) await wear(ID.staffFire);
                    return FIRE_BOLT;
                }
                if (q.cnt(ID.air) >= 2 && (heldOrWorn(ID.staffFire) || q.cnt(ID.fire) >= 3) && q.cnt(ID.mind) > reserveMind) {
                    if (heldOrWorn(ID.staffFire)) await wear(ID.staffFire);
                    return FIRE_STRIKE;
                }
                if ((heldOrWorn(ID.staffAir) || q.cnt(ID.air) >= 1) && q.cnt(ID.mind) > reserveMind) {
                    if (heldOrWorn(ID.staffAir)) await wear(ID.staffAir);
                    return WIND_STRIKE;
                }
                return undefined;
            };
            await q.walk('to jogre safespot', [{ x: 2837, z: 9506, tol: 1 }, { x: 2841, z: 9506, tol: 0 }]);
            console.log(`[5c] in pothole cave t=${q.T()} pos=${x()},${z()} air=${q.cnt(ID.air)} mind=${q.cnt(ID.mind)} chaos=${q.cnt(ID.chaos)}`);
            const skipJ = new Set<number>();
            const ensurePickupSlot = async () => {
                if (q.inv().length < 27) return;
                const ck = [ID.cakeSlice, ID.cake23, ID.cake, ID.tuna, ID.lobster, ID.swordfish]
                    .map(id => q.inv().find((i: any) => i.id === id))
                    .find(Boolean);
                if (ck) await q.s.bot.dropItem(ck);
            };
            let curJogre = -1, jCasts = 0, jXp = q.xp('Magic'), jLastCast = -100;
            for (let t = 0; t < 8000 && (!q.has(ID.jogreBones) || !q.has(ID.ironSpear)); t++) {
                await q.guard('jogres');
                lootGuard.observe(q.st(), q.T());
                const gSpear = ground(ID.ironSpear);
                if (!q.has(ID.ironSpear) && gSpear) {
                    if (pPts() > 0) await setPfm(true);
                    await ensurePickupSlot();
                    await pickup('iron spear', ID.ironSpear, 8, 4);
                    if ((!q.has(ID.jogreBones) || !q.has(ID.ironSpear)) && pPts() <= 15) {
                        await q.walk('back jogre safespot 1', [{ x: 2839, z: 9506, tol: 1 }, { x: 2841, z: 9506, tol: 0 }]);
                        await setPfm(false);
                    }
                    continue;
                }
                const gBones = ground(ID.jogreBones);
                if (!q.has(ID.jogreBones) && gBones) {
                    if (pPts() > 0) await setPfm(true);
                    await ensurePickupSlot();
                    await pickup('jogre bones', ID.jogreBones, 8, 4);
                    if ((!q.has(ID.jogreBones) || !q.has(ID.ironSpear)) && pPts() <= 15) {
                        await q.walk('back jogre safespot 2', [{ x: 2839, z: 9506, tol: 1 }, { x: 2841, z: 9506, tol: 0 }]);
                        await setPfm(false);
                    }
                    continue;
                }
                // Spend free altar Prayer first with Excalibur melee (fast kills, 0 runes/food/pots) until pPts <= 15
                if (pPts() > 15) {
                    if (!worn(ID.excalibur)) await wear(ID.excalibur);
                    if (!prayOn(PFM)) await setPfm(true);
                    const tgt = (q.st()?.nearbyNpcs ?? [])
                        .filter((n: any) => /^jogre$/i.test(n.name ?? '') && n.reachable !== false)
                        .sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99))[0];
                    if (tgt) { lootGuard.noteAttacked(q.st(), tgt, q.T()); if (q.T() - jLastCast >= 4) { jLastCast = q.T(); await q.attack(tgt); } await waitTicks(q.s, 1); }
                    else await waitTicks(q.s, 2);
                    continue;
                }
                if (prayOn(PFM)) await setPfm(false);
                const spFire = ((q.cnt(ID.air) >= 3 && q.has(ID.chaos)) || (q.cnt(ID.air) >= 2 && q.cnt(ID.mind) > 20)) ? await pickTbwtSpell(20) : undefined;
                const arrowId = heldOrWorn(ID.ironArrow) ? ID.ironArrow : heldOrWorn(ID.bronzeArrow) ? ID.bronzeArrow : undefined;
                const useRanged = !spFire && heldOrWorn(ID.oakShortbow) && arrowId !== undefined;
                const spComp = spFire ?? (!useRanged ? await pickTbwtSpell(20) : undefined);
                if (!spComp && !useRanged) {
                    const foodLeft = [ID.cake, ID.cake23, ID.cakeSlice, ID.tuna, ID.lobster, ID.swordfish].reduce((acc, id) => acc + q.cnt(id), 0);
                    if (foodLeft <= 1 && pPts() === 0 && q.hp() <= 55) {
                        await setPfm(false);
                        await closeDlg();
                        await q.walk('cave escape refood', [{ x: 2831, z: 9522, tol: 1 }]);
                        await q.step('leave cave refood', async () => { await closeDlg(); return q.opLoc({ id: 2585, x: 2830, z: 9522 }, 1); }, () => z() < 9000, 10, 4);
                        await enterShiloGates();
                        await q.walk('to shilo refood', [{ x: 2852, z: 2955, tol: 2 }]);
                        await openBankChecked(q);
                        let refood = foodPlan(10, false);
                        const refoodCnt = refood.reduce((s, r) => s + r.amount, 0);
                        if (refoodCnt < 4) {
                            await withdrawIds(q, [
                                ...(bankTotal(ID.air) >= 30 ? [{ id: ID.air, amount: Math.min(30, bankTotal(ID.air)) }] : []),
                                ...(bankTotal(ID.law) >= 10 ? [{ id: ID.law, amount: Math.min(10, bankTotal(ID.law)) }] : []),
                                ...(bankTotal(ID.water) >= 10 ? [{ id: ID.water, amount: Math.min(10, bankTotal(ID.water)) }] : []),
                            ]);
                            await closeBankChecked(q);
                            await tele('camelot tele refood lobs', 'magic:camelot_teleport', 2757, 3478);
                            await catherbyRestockLobsters(20, [ID.coins, ID.law, ID.air, ID.water]);
                            await tele('ardy tele return shilo', 'magic:ardougne_teleport', 2661, 3301);
                            await q.walk('to barnaby refood', [{ x: 2679, z: 3276, tol: 2 }]);
                            await sail('barnaby refood', /^captain barnaby$/i, [/^yes please/i], { x: 2679, z: 3275 }, { x: 2775, z: 3234 });
                            await enterShiloGates();
                            await q.walk('to shilo refood post lobs', [{ x: 2852, z: 2955, tol: 2 }]);
                            await openBankChecked(q);
                            refood = foodPlan(10, false);
                        }
                        await withdrawIds(q, refood);
                        await closeBankChecked(q);
                        await exitShiloGates();
                        await q.walk('reenter tbwt pothole', [{ x: 2824, z: 3120, tol: 2 }]);
                        await q.step('reenter tbwt cave', () => q.opLoc({ id: 2584, x: 2824, z: 3118 }, 2), () => q.dialogOpen() || z() > 9000, 8, 4);
                        await q.converse([/yes, i'll enter/i], () => z() > 9000, 20);
                        continue;
                    }
                    // Melee fallback if all Magic runes + arrows exhausted: Excalibur + Protect from Melee
                    await wear(ID.excalibur);
                    if (pPts() < 12) {
                        const pp = findAny(PRAYER_POTS);
                        if (pp) { const p0 = pPts(); await q.step('jogre ppot', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(pp)!, optionIndex: 1, reason: 'SDK' }), () => pPts() > p0, 3, 2); }
                    }
                    if (pPts() > 0) await setPfm(true);
                    const tgt = (q.st()?.nearbyNpcs ?? []).filter((n: any) => /^jogre$/i.test(n.name ?? '')).sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99))[0];
                    if (tgt) { lootGuard.noteAttacked(q.st(), tgt, q.T()); if (q.T() - jLastCast >= 4) { jLastCast = q.T(); await q.attack(tgt); } await waitTicks(q.s, 1); }
                    else await waitTicks(q.s, 2);
                    continue;
                }
                if (useRanged && arrowId !== undefined) {
                    if (!worn(ID.oakShortbow)) await wear(ID.oakShortbow);
                    if (!worn(arrowId) && q.has(arrowId)) await wear(arrowId);
                }
                if (x() !== 2841 || z() !== 9506) {
                    await q.walk('return jogre safespot', [{ x: 2839, z: 9506, tol: 1 }, { x: 2841, z: 9506, tol: 0 }]);
                    continue;
                }
                const allJ = (q.st()?.nearbyNpcs ?? []).filter((n: any) => /^jogre$/i.test(n.name ?? '') && (n.distance ?? 99) <= 15 && n.x <= 2839);
                const inRange = (n: any) => useRanged ? (n.x >= 2834 && n.z >= 9499 && n.z <= 9513) : (n.x >= 2831 && n.z >= 9496 && n.z <= 9515);
                let j = allJ.find((n: any) => n.index === curJogre && inRange(n));
                if (!j) {
                    j = allJ.filter((n: any) => !skipJ.has(n.index) && inRange(n)).sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99))[0];
                    if (j) { curJogre = j.index; jCasts = 0; jXp = useRanged ? q.xp('Ranged') : q.xp('Magic'); }
                }
                const curXp = useRanged ? q.xp('Ranged') : q.xp('Magic');
                if (j && jCasts >= 2 && curXp === jXp) {
                    skipJ.add(j.index);
                    curJogre = -1;
                    j = undefined;
                }
                if (t % 40 === 0) console.log(`[5c] jogres t=${t} pos=${x()},${z()} allJ=${allJ.length} j=${j ? `${j.index}@${j.x},${j.z}` : 'none'} casts=${jCasts} mxp=${q.xp('Magic')} rxp=${q.xp('Ranged')} air=${q.cnt(ID.air)} mind=${q.cnt(ID.mind)}`);
                if (!j) {
                    const lure = allJ.sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99))[0];
                    if (lure) {
                        lootGuard.noteAttacked(q.st(), lure, q.T());
                        await q.walk('lure jogre out', [{ x: 2837, z: 9506, tol: 0 }]);
                        const m0 = useRanged ? q.xp('Ranged') : q.xp('Magic');
                        if (useRanged) await q.attack(lure);
                        else await q.s.direct({ type: 'spellOnNpc', npcIndex: lure.index, spellComponent: spComp!, reason: 'SDK' });
                        await q.waitUntil(() => (useRanged ? q.xp('Ranged') : q.xp('Magic')) > m0, 12);
                        await q.walk('back jogre safespot lure', [{ x: 2839, z: 9506, tol: 1 }, { x: 2841, z: 9506, tol: 0 }]);
                        curJogre = lure.index; jCasts = 0; jXp = useRanged ? q.xp('Ranged') : q.xp('Magic'); skipJ.clear();
                    } else {
                        skipJ.clear();
                        await waitTicks(q.s, 2);
                    }
                    continue;
                }
                if (q.T() - jLastCast >= (useRanged ? 3 : 5)) {
                    lootGuard.noteAttacked(q.st(), j, q.T());
                    jLastCast = q.T();
                    jCasts++;
                    if (useRanged) await q.attack(j);
                    else await q.s.direct({ type: 'spellOnNpc', npcIndex: j.index, spellComponent: spComp!, reason: 'SDK' });
                }
                await waitTicks(q.s, 1);
            }
            await setPfm(false);
            if (!q.has(ID.jogreBones) || !q.has(ID.ironSpear)) throw new Error('Missing Jogre bones or Iron spear');
            await q.dash('to tbwt cave out', 2831, 9522, 1, 35);
            await q.step('leave tbwt cave', () => q.opLoc({ id: 2585, x: 2830, z: 9522 }, 1), () => z() < 9000, 10, 4);
            await wear(ID.staffFire);
            if (q.cnt(ID.nature) >= 1 && (worn(ID.staffFire) || q.cnt(ID.fire) >= 4)) {
                await q.step('superheat jogre bones', () => q.s.direct({ type: 'spellOnItem', slot: q.slot(ID.jogreBones)!, spellComponent: SUPERHEAT, reason: 'SDK' }), () => q.has(ID.burntJogre), 6, 4);
            } else {
                // Zero-Nature fallback: burn Jogre bones with Tinderbox (firemaking.rs2:18-19 -> tbwt_jogre_bones.rs2:25-80)
                for (let attempt = 0; attempt < 6 && !q.has(ID.burntJogre); attempt++) {
                    await q.guard('tinderbox jogre bones');
                    lootGuard.observe(q.st(), q.T());
                    if (ground(ID.burntJogre)) {
                        await pickup('pickup burnt jogre', ID.burntJogre, 10, 3);
                        break;
                    }
                    if (!q.has(ID.jogreBones) && ground(ID.jogreBones)) {
                        await pickup('pickup jogre bones retry', ID.jogreBones, 8, 3);
                    }
                    if (q.has(ID.jogreBones) && q.has(ID.tinderbox)) {
                        const cantLight0 = q.msgCount(/can't light a fire here/i);
                        const bx = x(), bz = z(), bl = lvl();
                        lootGuard.recordSelfTile(bx, bz, bl, q.T(), ID.jogreBones);
                        lootGuard.recordSelfTile(bx, bz, bl, q.T(), ID.burntJogre);
                        await q.useOnItem(ID.tinderbox, ID.jogreBones);
                        await q.waitUntil(() => q.msgCount(/can't light a fire here/i) > cantLight0 || q.msgCount(/fire catches and the bones begin to burn/i) > 0 || !!ground(ID.burntJogre), 24);
                        if (q.msgCount(/can't light a fire here/i) > cantLight0) {
                            await q.dash('step tile jogre fire', bx + 1, bz, 0, 6);
                            continue;
                        }
                        await q.waitUntil(() => !!ground(ID.burntJogre), 70);
                        if (ground(ID.burntJogre)) await pickup('pickup burnt jogre', ID.burntJogre, 10, 3);
                    } else {
                        await waitTicks(q.s, 4);
                    }
                }
                if (!q.has(ID.burntJogre)) throw new Error('Missing Burnt jogre bones after Tinderbox fallback');
            }
            await waitTicks(q.s, 2);

            // Monkey corpse (Magic primary, melee fallback if runes exhausted)
            await q.walk('to monkeys', [{ x: 2833, z: 3030, tol: 4 }]);
            const skipM = new Set<number>();
            const tbXp = () => q.xp('Magic') + q.xp('Attack') + q.xp('Strength');
            const TB_MELEE = [ID.excalibur, itemId('battlestaff'), ID.staffFire];
            let mTgt = -1, mCasts = 0, mXp = tbXp(), mLast = -100;
            for (let t = 0; t < 300 && !q.has(ID.monkeyCorpse); t++) {
                await q.guard('monkey corpse');
                lootGuard.observe(q.st(), q.T());
                const g = ground(ID.monkeyCorpse);
                if (g) {
                    if (q.inv().length >= 28) {
                        const ck = [ID.cakeSlice, ID.cake23, ID.cake].map(id => q.inv().find((i: any) => i.id === id)).find(Boolean);
                        if (ck) await q.s.bot.dropItem(ck);
                    }
                    await pickup('monkey corpse', ID.monkeyCorpse, 10, 3); break;
                }
                const all = (q.st()?.nearbyNpcs ?? []).filter((n: any) => n.id === 132);
                let n = all.find((k: any) => k.index === mTgt);
                if (!n && mTgt >= 0) { mTgt = -1; await waitTicks(q.s, 1); continue; }
                if (!n) { n = all.filter((k: any) => k.distance <= 10 && !skipM.has(k.index)).sort((a: any, b: any) => a.distance - b.distance)[0]; if (n) { mTgt = n.index; mCasts = 0; mXp = tbXp(); } }
                if (!n) { if (skipM.size) skipM.clear(); await waitTicks(q.s, 1); continue; }
                if (mCasts >= 3 && tbXp() === mXp) { skipM.add(mTgt); mTgt = -1; continue; }
                if (q.T() - mLast >= 5) {
                    lootGuard.noteAttacked(q.st(), n, q.T());
                    const mSp = await pickTbwtSpell();
                    const act = await combatCastOrMelee(q, n, {
                        spellComp: mSp,
                        hasRunes: () => !!mSp,
                        meleeWeapons: TB_MELEE,
                        lastCastAt: mLast,
                        nowTick: q.T(),
                    });
                    if (act === 'cast' || act === 'melee') { mLast = q.T(); mCasts++; }
                }
                await waitTicks(q.s, 1);
            }
            if (!q.has(ID.monkeyCorpse)) throw new Error('Missing Monkey corpse');
            await wear(ID.excalibur);

            // Bank gear at Shilo so >=22 inventory slots are open for 22x unstackable Raw karambwanji
            await enterShiloGates();
            await q.walk('to shilo bank pre-kji', [{ x: 2852, z: 2955, tol: 2 }]);
            await openBankChecked(q);
            await depositAllExceptIds(q, new Set([ID.coins, ID.burntJogre]));
            await withdrawIds(q, [
                { id: ID.net, amount: 1 },
                { id: ID.pestle, amount: 1 },
                { id: ID.knife, amount: 1 },
                { id: ID.barcrawlCard, amount: 1 },
            ]);
            await closeBankChecked(q);
            await exitShiloGates();

            // Fish 22x Raw karambwanji (1 for burnt jogre bones, 20 for Lubufu, 1 to load vessel!)
            await q.walk('to holy lake', [{ x: 2797, z: 3012, tol: 3 }]);
            let lastFish = -100, lastCnt = 0, lastGain = q.T();
            while (q.cnt(ID.kji) < 21 + (q.has(ID.jogrePaste) ? 0 : 1)) {
                await q.guard('karambwanji');
                if (q.has(ID.shrimp)) await dropAllId(q, ID.shrimp);
                if (q.has(ID.kji) && !q.has(ID.jogrePaste)) {
                    if (!q.has(ID.kjiPaste)) await q.step('kji paste', () => q.useOnItem(ID.kji, ID.pestle), () => q.has(ID.kjiPaste), 6, 3);
                    await q.step('paste on jogre', () => q.useOnItem(ID.kjiPaste, ID.burntJogre), () => q.has(ID.jogrePaste), 6, 3);
                    lastFish = -100;
                    continue;
                }
                if (q.cnt(ID.kji) > lastCnt) { lastCnt = q.cnt(ID.kji); lastGain = q.T(); }
                if (q.T() - lastFish >= 30 || (q.T() - lastGain >= 8 && q.T() - lastFish >= 8)) {
                    const sp = (q.st()?.nearbyNpcs ?? []).filter((n: any) => n.id === 1174 && n.distance <= 14).sort((a: any, b: any) => a.distance - b.distance)[0];
                    if (sp) { lastFish = q.T(); await q.s.direct({ type: 'interactNpc', npcIndex: sp.index, optionIndex: 1, reason: 'SDK' }); }
                }
                await waitTicks(q.s, 1);
            }
            await dropAllId(q, ID.shrimp);

            // Marinate jogre bones on village fire
            await q.walk('to tbwt fire marinate', [{ x: 2789, z: 3047, tol: 2 }]);
            await q.step('marinate jogre', () => q.useOnLoc(ID.jogrePaste, q.locAt(FIRE.x, FIRE.z) ?? FIRE), () => q.has(ID.marinade), 12, 4);
            await closeDlg();

            // Lubufu (20x karambwanji -> Karambwan vessel -> load with 21st karambwanji!)
            await q.walk('to lubufu', [{ x: 2770, z: 3170, tol: 3 }]);
            await q.talk('lubufu 1', /^lubufu$/i, [/wasn't going anywhere/i], () => q.sawText(/go away from here|now leave/i) && !q.dialogOpen(), { x: 2770, z: 3170 }, 40);
            await q.talk('lubufu 2', /^lubufu$/i, [/^talk about him/i, /^how old are you/i, /help collect the bait/i, /could do with the help/i], () => q.sawText(/20 karambwanji/i) && !q.dialogOpen(), { x: 2770, z: 3170 }, 80);
            const k0 = q.cnt(ID.kji);
            await q.talk('lubufu give 20', /^lubufu$/i, [], () => q.cnt(ID.kji) <= k0 - 20 && !q.dialogOpen(), { x: 2770, z: 3170 }, 60);
            for (let n = 0; n < 3 && !q.has(ID.vessel); n++) {
                await q.talk(`lubufu q${n}`, /^lubufu$/i, [/what do you use to catch karambwan/i, /^yes!?$/i], () => (n < 2 ? q.sawText(/octopus/i) : q.has(ID.vessel)) && !q.dialogOpen(), { x: 2770, z: 3170 }, 80);
            }
            await q.step('load vessel', () => q.useOnItem(ID.kji, ID.vessel), () => q.has(ID.loadedVessel), 6, 3);

            // Restock Lobsters & Swordfish at Alfonse (2793,3188) so food > 0 across Karamja + bonus for Elvarg/Kolodion
            await q.walk('to alfonse', [{ x: 2793, z: 3188, tol: 2 }]);
            await q.talk('alfonse shop', /^alfonse the waiter$/i, [/^yes please/i], () => !!q.st()?.shop?.isOpen, { x: 2793, z: 3188 }, 35);
            await q.s.bot.buyFromShop(/^lobster$/i, 3);
            await q.s.bot.buyFromShop(/^swordfish$/i, 2);
            await q.s.bot.buyFromShop(/^tuna$/i, 5);
            await q.s.bot.closeShop();

            // Zambo: Karamjan rum + Barcrawl #10/10 (Karamja Spirits Bar — verify vs Brimhaven Dead Man's Chest in S7!)
            await q.walk('to zambo', [{ x: 2914, z: 3152, tol: 3 }, { x: 2925, z: 3145, tol: 0 }]);
            try {
                await buyShopResilient(q, /^zambo$/i, [{ nameOrRe: /karamjan? rum/i, id: ID.karamjaRum, wantTotal: 1, stackable: false }]);
            } catch {
                await closeDlg();
                await q.talk('zambo shop', /^zambo$/i, [/^yes please/i], () => !!q.st()?.shop?.isOpen, { x: 2925, z: 3145 }, 35);
                await q.s.bot.buyFromShop(/karamjan? rum/i, 1);
                await q.s.bot.closeShop();
            }
            await doBarcrawlStop('barcrawl #10 zambo', /^zambo$/i, { x: 2925, z: 3145 });
            recordDiscrepancy(
                SWEEP,
                'Barcrawl #10 Bar Name Verification (Prompt check)',
                'Step 5 prompt asks to verify Barcrawl #10 vs Brimhaven Dead Man Chest in S7',
                'Verified against quest_barcrawl.constant & zambo.rs2:36: Brimhaven (Dead Man Chest, bit 5) is stamped in S7, and Karamja Musa Point (Zambo, Karamja Spirits Bar, bit 10) is stamped in S8 as Barcrawl #10/10',
                'detail',
                q.T(),
            );
            // Pick Banana & slice -> Banana rum
            await q.walk('to banana tree', [{ x: 2918, z: 3161, tol: 4 }]);
            await q.step('pick banana', () => { const t = q.findLoc(l => /banana tree/i.test(l.name ?? '')); return t ? q.opLoc(t, 1) : q.waitTicks(1); }, () => q.has(ID.banana), 10, 4);
            await q.step('slice banana', () => q.useOnItem(ID.knife, ID.banana), () => q.has(ID.slicedBanana), 5, 3);
            await q.step('banana rum', () => q.useOnItem(ID.karamjaRum, ID.slicedBanana), () => q.has(ID.bananaRum), 5, 3);

            const stonesTBWT = async (north: boolean) => {
                const startZ = north ? 2947 : 2951;
                const done = () => (north ? z() >= 2951 : z() <= 2947);
                await q.walk(`to stones tbwt ${north ? 'n' : 's'}`, [{ x: 2925, z: startZ, tol: 0 }]);
                for (let i = 0; i < 16 && !done(); i++) {
                    if (x() !== 2925 || (north ? z() < 2947 : z() > 2951)) {
                        await waitTicks(q.s, 8);
                        if (done()) break;
                        await q.walk('stones bank', [{ x: 2925, z: startZ, tol: 0 }]);
                        continue;
                    }
                    const nz = z() + (north ? 1 : -1);
                    const st = q.findLoc(l => l.id >= 2333 && l.id <= 2335 && l.x === 2925 && l.z === nz);
                    if (st) await q.opLoc(st, 1);
                    await q.waitUntil(() => (north ? z() >= nz : z() <= nz), 8);
                }
            };
            // Tiadeche (across stepping stones north -> hand loaded vessel -> answer YES for Raw karambwan -> cross back -> reclaim 2nd vessel from Lubufu!)
            await stonesTBWT(true);
            await q.walk('to tiadeche 1', [{ x: 2905, z: 3115, tol: 3 }]);
            await q.talk('tiadeche 1', /^tiadeche$/i, [/what is a karambwan/i], () => q.sawText(/caught a karambwan/i) && !q.dialogOpen(), { x: 2905, z: 3115 }, 40);
            await give('tiadeche loaded vessel', ID.loadedVessel, /^tiadeche$/i, { x: 2905, z: 3115 }, [/^yes$/i], () => q.has(ID.rawK) && q.sawText(/never mind/i) && !q.dialogOpen(), 80);
            recordDiscrepancy(
                SWEEP,
                'TBWT Second Karambwan Vessel Reclaim (Guide L316)',
                'Guide L316 assumes one Karambwan vessel suffices for Tiadeche and Tinsay',
                'tbwt_tiadeche.rs2:67 consumes the loaded vessel and tells the player to get another; reclaim a 2nd vessel from Lubufu (2770,3170) via "lost my Karambwan vessel" (tbwt_lubufu.rs2:390-422) before visiting Tinsay',
                'detail',
                q.T(),
            );
            await stonesTBWT(false);
            await q.walk('to lubufu vessel 2', [{ x: 2789, z: 3047, tol: 4 }, { x: 2770, z: 3170, tol: 3 }]);
            await q.talk('lubufu reclaim vessel', /^lubufu$/i, [/lost my karambwan vessel/i, /shark ate it/i], () => q.has(ID.vessel) && !q.dialogOpen(), { x: 2770, z: 3170 }, 60);

            // Re-gear at Shilo Bank with Agil pots, Iron spear, Monkey corpse, Seaweed, Vessel, Excalibur & food
            await q.walk('to shilo south tbwt', [{ x: 2789, z: 3047, tol: 4 }, { x: 2882, z: 2951, tol: 3 }]);
            await enterShiloGates();
            await q.walk('to shilo bank post-rum', [{ x: 2852, z: 2955, tol: 2 }]);
            await openBankChecked(q);
            await depositAllExceptIds(q, new Set([ID.coins, ID.knife, ID.pestle, ID.marinade, ID.rawK, ID.bananaRum, ID.vessel]));
            await withdrawIds(q, [
                { id: ID.agilityPot3, amount: 2 },
                { id: ID.ironSpear, amount: 1 },
                { id: ID.monkeyCorpse, amount: 1 },
                { id: ID.seaweed, amount: Math.min(1, bankTotal(ID.seaweed)) },
                { id: ID.excalibur, amount: 1 },
                { id: ID.air, amount: Math.min(15, bankTotal(ID.air)) },
                { id: ID.fire, amount: Math.min(5, bankTotal(ID.fire)) },
                { id: ID.law, amount: Math.min(2, bankTotal(ID.law)) },
                ...foodPlan(4, false),
            ]);
            await closeBankChecked(q);
            await exitShiloGates();
            await wear(ID.excalibur);

            // Cook Raw karambwan on village fire -> Poorly cooked -> Paste -> Iron spear(kp) (with Lubufu spot burn recovery!)
            for (let tryK = 0; tryK < 5 && !q.has(ID.poorK); tryK++) {
                if (!q.has(ID.rawK)) {
                    if (q.has(ID.burntK)) await dropAllId(q, ID.burntK);
                    if (!q.has(ID.net)) {
                        await enterShiloGates();
                        await q.walk('to shilo bank net', [{ x: 2852, z: 2955, tol: 2 }]);
                        await openBankChecked(q);
                        await withdrawIds(q, [{ id: ID.net, amount: 1 }]);
                        await closeBankChecked(q);
                        await exitShiloGates();
                    }
                    await q.walk('to holy lake extra', [{ x: 2797, z: 3012, tol: 3 }]);
                    let lf = -100, lc = 0, lg = q.T();
                    while (q.cnt(ID.kji) < 4) {
                        await q.guard('extra kji');
                        if (q.has(ID.shrimp)) await dropAllId(q, ID.shrimp);
                        if (q.cnt(ID.kji) > lc) { lc = q.cnt(ID.kji); lg = q.T(); }
                        if (q.T() - lf >= 30 || (q.T() - lg >= 8 && q.T() - lf >= 8)) {
                            const sp = (q.st()?.nearbyNpcs ?? []).filter((n: any) => n.id === 1174 && n.distance <= 14).sort((a: any, b: any) => a.distance - b.distance)[0];
                            if (sp) { lf = q.T(); await q.s.direct({ type: 'interactNpc', npcIndex: sp.index, optionIndex: 1, reason: 'SDK' }); }
                        }
                        await waitTicks(q.s, 1);
                    }
                    await q.walk('to lubufu fish bwan', [{ x: 2770, z: 3170, tol: 3 }]);
                    for (let f = 0; f < 25 && (q.has(ID.kji) || q.has(ID.loadedVessel)) && q.cnt(ID.rawK) < 2; f++) {
                        await q.guard('fish bwan');
                        if (!q.has(ID.loadedVessel) && q.has(ID.kji)) {
                            await q.step('reload vessel', () => q.useOnItem(ID.kji, ID.vessel), () => q.has(ID.loadedVessel), 6, 3);
                        }
                        const r0 = q.cnt(ID.rawK);
                        const spot = (q.st()?.nearbyNpcs ?? []).filter((n: any) => n.id === 1178).sort((a: any, b: any) => a.distance - b.distance)[0];
                        if (spot) {
                            await q.s.direct({ type: 'interactNpc', npcIndex: spot.index, optionIndex: 1, reason: 'SDK' });
                            await q.waitUntil(() => q.cnt(ID.rawK) > r0 || !q.has(ID.loadedVessel), 12);
                        } else await waitTicks(q.s, 1);
                    }
                    await dropAllId(q, ID.kji);
                }
                if (!q.has(ID.rawK)) continue;
                await q.walk('to tbwt fire cook bwan', [{ x: 2789, z: 3047, tol: 2 }]);
                while (q.has(ID.rawK) && !q.has(ID.poorK)) {
                    const rk0 = q.cnt(ID.rawK);
                    await q.step('cook raw karambwan', () => q.useOnLoc(ID.rawK, q.locAt(FIRE.x, FIRE.z) ?? FIRE), () => q.cnt(ID.rawK) < rk0 || q.has(ID.poorK), 12, 4);
                    await closeDlg();
                }
            }
            if (q.has(ID.net)) await dropAllId(q, ID.net);
            if (q.has(ID.burntK)) await dropAllId(q, ID.burntK);
            if (!q.has(ID.poorK)) {
                throw new Error('Failed to get Poorly cooked karambwan at 63 Cooking');
            }
            await q.step('poison paste', () => q.useOnItem(ID.poorK, ID.pestle), () => q.has(ID.pPaste), 6, 3);
            await q.step('kp spear', () => q.useOnItem(ID.pPaste, ID.ironSpear), () => q.has(ID.kpSpear), 6, 3);

            // Tamayu: vow -> watched hunt -> 4 doses Agility pot -> Iron spear(kp) -> killing hunt -> skin Monkey corpse -> Seaweed sandwich
            await q.walk('to tamayu', [{ x: 2844, z: 3042, tol: 3 }]);
            await q.talk('tamayu 1', /^tamayu$/i, [], () => q.sawText(/pitiful whining|tell me more of the shaikahan/i) && !q.dialogOpen(), { x: 2844, z: 3042 }, 40);
            let away = false;
            await q.talk('tamayu 2', /^tamayu$/i, [/when will you succeed/i, /^yes$/i], () => { if (z() > 4000) away = true; return away && z() < 4000 && !q.dialogOpen(); }, { x: 2844, z: 3042 }, 120);
            await give('tamayu agil pot 1', ID.agilityPot3, /^tamayu$/i, { x: 2844, z: 3042 }, [], () => !q.has(ID.agilityPot3), 40);
            // If Tamayu requires 4 doses total (tbwt_tamayu.rs2:89), hand 2nd Agility potion(3)
            if (q.has(ID.agilityPot3) && !q.sawText(/agile enough to finally match/i)) {
                await give('tamayu agil pot 2', ID.agilityPot3, /^tamayu$/i, { x: 2844, z: 3042 }, [], () => q.sawText(/agile enough|match/i), 40);
            }
            await give('tamayu kp spear', ID.kpSpear, /^tamayu$/i, { x: 2844, z: 3042 }, [], () => !q.has(ID.kpSpear), 30);
            away = false;
            await q.talk('tamayu 3 kill', /^tamayu$/i, [/take me on your next hunt/i], () => { if (z() > 4000) away = true; return away && z() < 4000 && !q.dialogOpen(); }, { x: 2844, z: 3042 }, 120);
            await give('tamayu skin', ID.monkeyCorpse, /^tamayu$/i, { x: 2844, z: 3042 }, [], () => q.has(ID.monkeySkin), 30);
            await q.step('sandwich', () => q.useOnItem(ID.monkeySkin, ID.seaweed), () => q.has(ID.sandwich), 6, 3);

            // Tinsay on Cairn Isle
            let cairn = false;
            const CLIMB = { id: 2231, x: 2794, z: 2979 };
            q.s.onTick(() => { if ((q.st()?.gameMessages ?? []).some((m: any) => m.tick === q.s.tick() && /you fall|fall and hurt/i.test(m.text))) cairn = false; });
            for (let k = 0; k < 5 && !q.near(2765, 2977, 2); k++) {
                if (!cairn) {
                    await q.walk('to cairn tinsay', [{ x: CLIMB.x + 2, z: CLIMB.z, tol: 0 }]);
                    for (let i = 0; i < 8 && x() > 2791; i++) {
                        const lx = x() > 2794 ? 2794 : 2792;
                        const r = q.findLoc(l => l.id === CLIMB.id && l.x === lx) ?? { id: CLIMB.id, x: lx, z: CLIMB.z };
                        await q.opLoc(r, 1);
                        await q.waitUntil(() => x() <= lx - 1, 12);
                    }
                    cairn = true;
                }
                if (await crossBridge(2770, 2979, 1)) {
                    await q.walk('cairn to tinsay', [{ x: 2765, z: 2977, tol: 2 }]);
                } else {
                    cairn = false;
                }
            }
            await q.talk('tinsay intro', /^tinsay$/i, [], () => q.sawText(/banana in karamjan rum/i) && !q.dialogOpen(), { x: 2765, z: 2977 }, 60);
            await give('tinsay rum', ID.bananaRum, /^tinsay$/i, { x: 2765, z: 2977 }, [], () => !q.has(ID.bananaRum), 60);
            await give('tinsay sandwich', ID.sandwich, /^tinsay$/i, { x: 2765, z: 2977 }, [], () => !q.has(ID.sandwich), 80);
            await give('tinsay bones', ID.marinade, /^tinsay$/i, { x: 2765, z: 2977 }, [], () => !q.has(ID.marinade) && q.sawText(/meet you in the village/i) && !q.dialogOpen(), 80);
            await give('tinsay manual', ID.vessel, /^tinsay$/i, { x: 2765, z: 2977 }, [], () => q.has(ID.manual) && !q.dialogOpen(), 60);
            if (cairn) {
                await q.walk('cairn bridge back tinsay', [{ x: 2770, z: 2979, tol: 1 }]);
                if (await crossBridge(2791, 2979, 0)) {
                    for (let i = 0; i < 6 && x() < 2795; i++) {
                        const r = q.findLoc(l => l.id === CLIMB.id && l.x === 2792 && l.z === 2979) ?? { id: CLIMB.id, x: 2792, z: 2979 };
                        await q.opLoc(r, 1);
                        await q.waitUntil(() => x() >= 2795, 12);
                    }
                }
            }

            // Tiadeche manual -> Timfraku complete -> speak to all 3 brothers in village (2781..2800,3057) for XP!
            await stonesTBWT(true);
            await give('tiadeche manual', ID.manual, /^tiadeche$/i, { x: 2905, z: 3115 }, [], () => !q.has(ID.manual) && q.sawText(/helped my brothers/i) && !q.dialogOpen(), 60);
            await stonesTBWT(false);
            await timfraku('timfraku end', [/nothing really/i], () => questStateOf(q, 'Tai Bwo Wannai Trio') === 'complete');
            await q.climb('timfraku down 2', () => q.locAt(LADDER_TOP.x, LADDER_TOP.z) ?? LADDER_TOP, /climb-down/i, () => lvl() === 0);
            await closeDlg();

            // Speak to Tiadeche, Tinsay, Tamayu in Tai Bwo Wannai village huts (doors on EAST wall) for XP + Rune spear(kp)!
            const skillXp = (name: string) => q.st()?.skills?.find((k: any) => k.name === name)?.experience ?? 0;
            const openHut = async (dx: number, dz: number) => {
                for (let i = 0; i < 4; i++) {
                    const d = q.findLoc(l => l.id === 779 && l.x === dx && l.z === dz);
                    if (!d) return;
                    await q.opLoc(d, 1);
                    await q.waitUntil(() => !q.findLoc(l => l.id === 779 && l.x === dx && l.z === dz), 5);
                }
            };
            const fishXp0 = skillXp('Fishing');
            await q.walk('to tiadeche final', [{ x: 2783, z: 3057, tol: 1 }]);
            await openHut(2782, 3057);
            await q.walk('in tiadeche final', [{ x: 2781, z: 3057, tol: 1 }]);
            await q.talk('tiadeche final xp', /^tiadeche$/i, [/^no\.?$/i], () => (skillXp('Fishing') > fishXp0 || q.sawText(/trains you in fishing/i)) && !q.dialogOpen(), { x: 2781, z: 3057 }, 60);
            await openHut(2782, 3057);
            await q.walk('out tiadeche final', [{ x: 2783, z: 3057, tol: 1 }]);

            const cookXp0 = skillXp('Cooking');
            await q.walk('to tinsay final', [{ x: 2793, z: 3054, tol: 1 }]);
            await openHut(2792, 3054);
            await q.walk('in tinsay final', [{ x: 2790, z: 3054, tol: 1 }]);
            await q.talk('tinsay final xp', /^tinsay$/i, [], () => (skillXp('Cooking') > cookXp0 || q.sawText(/trains you in cooking/i)) && !q.dialogOpen(), { x: 2790, z: 3054 }, 60);
            await openHut(2792, 3054);
            await q.walk('out tinsay final', [{ x: 2793, z: 3054, tol: 1 }]);

            await q.walk('to tamayu final', [{ x: 2803, z: 3058, tol: 1 }]);
            await openHut(2802, 3058);
            await q.walk('in tamayu final', [{ x: 2800, z: 3057, tol: 1 }]);
            await q.talk('tamayu final xp', /^tamayu$/i, [/^no\.?$/i], () => q.has(ID.runeSpearKp) && !q.dialogOpen(), { x: 2800, z: 3057 }, 60);
        }

        // 5d: Dragon Slayer (Telegrab Wormbrain mappart2!)
        console.log(`[S8] Step 5d: Dragon Slayer t=${q.T()}`);
        await tele('varrock tele ds', 'magic:varrock_teleport', 3213, 3424);
        await rechargeVarrockAltar();
        await q.walk('to varrock west bank ds', [{ x: 3185, z: 3436, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([ID.coins]));
        if (bankTotal(ID.plank) < 3) {
            const needPlanks = 3 - bankTotal(ID.plank);
            recordDiscrepancy(
                SWEEP,
                'Dragon Slayer 3x Plank Budget After Observatory (Guide L224/L283/L317)',
                'Guide L224 gathers 4x Plank in Sweep 4, L283 uses 3x Plank in Observatory (Sweep 7), and L317 expects 3x Plank for Klarense ship repair in Sweep 8',
                `Only ${bankTotal(ID.plank)}x Plank (id=960) remains in Sweep 7 exit bank; gathering ${needPlanks}x more Plank at Barbarian Outpost (2553,3575 & 2556,3573) via Camelot Teleport`,
                'bug',
                q.T(),
            );
            await withdrawIds(q, [
                ...clampedRune(ID.air, 8),
                ...clampedRune(ID.fire, 1),
                ...clampedRune(ID.law, 2),
            ]);
            await closeBankChecked(q);
            await tele('camelot tele planks', 'magic:camelot_teleport', 2757, 3478);
            await q.walk('to barb planks', [{ x: 2554, z: 3575, tol: 2 }]);
            for (let i = 0; i < 60 && q.cnt(ID.plank) < needPlanks; i++) {
                await q.guard('pick planks');
                const picked = await pickupSafeGroundItem(q, lootGuard, [ID.plank], {
                    maxDistance: 12,
                    timeoutTicks: 8,
                });
                if (!picked) {
                    await waitTicks(q.s, 4);
                }
            }
            await tele('varrock tele post planks', 'magic:varrock_teleport', 3213, 3424);
            await q.walk('to varrock west bank post planks', [{ x: 3185, z: 3436, tol: 2 }]);
            await openBankChecked(q);
            await depositAllExceptIds(q, new Set([ID.coins]));
        }
        const dsBestPick = bestOwnedPickaxeId(q) ?? ID.pickaxe;
        const needDsClay = bankTotal(ID.bowlUnfired) === 0 && bankTotal(ID.clay) === 0 && !q.has(ID.bowlUnfired) && !q.has(ID.softClay) && !q.has(ID.clay);
        const needDsRunePickCoins = dsBestPick !== 1275 && bankTotal(ID.coins) >= 32_000 && q.cnt(ID.coins) < 35_000
            ? Math.min(35_000 - q.cnt(ID.coins), bankTotal(ID.coins))
            : 0;
        await withdrawIds(q, [
            ...(needDsRunePickCoins > 0 ? [{ id: ID.coins, amount: needDsRunePickCoins }] : []),
            { id: ID.excalibur, amount: 1 },
            { id: ID.plank, amount: 3 },
            { id: ID.nails, amount: 12 },
            { id: ID.hammer, amount: 1 },
            { id: ID.silk, amount: 1 },
            ...clampedRune(ID.air, 150),
            ...clampedRune(ID.fire, 150),
            ...clampedRune(ID.death, 30),
            ...clampedRune(ID.law, 15),
            ...clampedRune(ID.water, 15),
            ...clampedRune(ID.earth, 15),
            ...(needDsClay ? [{ id: dsBestPick, amount: 1 }] : []),
            { id: ID.bucketWater, amount: Math.min(1, bankTotal(ID.bucketWater)) },
            ...foodPlan(9, true),
        ]);
        if (bankTotal(ID.bowlUnfired) > 0) await withdrawIds(q, [{ id: ID.bowlUnfired, amount: 1 }]);
        else if (bankTotal(ID.clay) > 0) await withdrawIds(q, [{ id: ID.clay, amount: 1 }]);
        if (!q.has(ID.bucketWater) && bankTotal(ID.bucket) > 0) await withdrawIds(q, [{ id: ID.bucket, amount: 1 }]);
        await closeBankChecked(q);
        await wear(ID.excalibur);

        {
            const GUILDMASTER = { x: 3191, z: 3362 }, ORACLE = { x: 3014, z: 3501 };
            const MINE_LADDER = { x: 3019, z: 3450 }, MAGIC_DOOR = { x: 3051, z: 9840 }, ORACLE_CHEST = { x: 3057, z: 9841 };
            const MAZE_DOOR = { x: 2941, z: 3248 }, WORMBRAIN = { x: 3015, z: 3195 }, KLARENSE = { x: 3044, z: 3203 };
            const NED = { x: 3098, z: 3257 }, DUKE = { x: 3210, z: 3220 };
            const CRANDOR_HOLE = { x: 2833, z: 3255 }, ELVARG_GATE = { x: 2847, z: 9636 };
            const npcId = (id: number): any => (q.st()?.nearbyNpcs ?? []).filter((n: any) => n.id === id).sort((a: any, b: any) => a.distance - b.distance)[0];
            const killDs = async (label: string, id: number, drop?: number, ticks = 250) => {
                if (drop && q.has(drop)) return;
                await q.waitUntil(() => !!npcId(id), 20);
                const n0 = npcId(id);
                for (let t = 0; t < ticks; t++) {
                    await q.guard(label);
                    lootGuard.observe(q.st(), q.T());
                    if (drop && ground(drop)) break;
                    const n = (q.st()?.nearbyNpcs ?? []).find((k: any) => k.index === n0.index);
                    if (!n) break;
                    lootGuard.noteAttacked(q.st(), n, q.T());
                    if (t % 4 === 0 && !isPlayerTargetingNpc(q.st(), n.index)) await q.attack(n);
                    await waitTicks(q.s, 1);
                }
                if (drop) {
                    await q.waitUntil(() => !!ground(drop), 6);
                    await pickup(`${label} drop`, drop);
                }
            };
            const searchChest = async (label: string, at: { x: number; z: number }, item: number) => {
                const chest = () => q.findLoc(l => /chest/i.test(l.name ?? '') && l.x === at.x && l.z === at.z);
                const isOpen = () => (chest()?.optionsWithIndex ?? []).some((o: any) => /search/i.test(o.text));
                for (let i = 0; i < 4 && !q.has(item); i++) {
                    if (!isOpen()) await q.step(`${label} open`, () => { const c = chest(); return c ? q.opLoc(c, q.opIndex(c, /open/i)) : q.waitTicks(1); }, isOpen, 8, 3);
                    const c = chest();
                    if (c) await q.opLoc(c, q.opIndex(c, /search/i));
                    await q.waitUntil(() => q.has(item) || q.dialogOpen(), 8);
                    await q.converse([], () => q.has(item) && !q.dialogOpen(), 6);
                }
            };
            const doorAt = (dx: number, dz: number) => () => q.findLoc(l => l.x === dx && l.z === dz && /door/i.test(l.name ?? ''));
            const keyDoor = async (label: string, key: number, dx: number, dz: number, from: { x: number; z: number }, through: () => boolean) => {
                await q.dash(`${label} approach`, from.x, from.z, 0, 25);
                await q.step(label, () => { const d = doorAt(dx, dz)(); return d ? q.useOnLoc(key, d) : q.waitTicks(1); }, through, 8, 4);
            };

            // Guildmaster -> Oziach -> Barbarian Village Clay/Bowl -> Rising Sun Mind bomb -> Oracle -> Magic Door
            await q.walk('to guildmaster', [{ x: 3191, z: 3367, tol: 1 }]);
            await q.openDoor('champions guild door', 3191, 3363);
            await q.talk('guildmaster', /^guild ?master$/i, [/rune plate mail body/i], () => q.sawText(/oziach lives in a hut/i), GUILDMASTER, 40);
            await q.openDoor('champions guild out', 3191, 3363);

            // Mine Clay at Varrock SW Mine (3181,3374) -> Oziach (3070,3514) -> Edgeville Well (3084,3502) -> Oracle (3014,3501) -> Barbarian Potter's Wheel (3086,3409)
            if (!q.has(ID.bowlUnfired) && !q.has(ID.softClay) && !q.has(ID.clay)) {
                await q.walk('to varrock sw clay', [{ x: 3181, z: 3374, tol: 2 }]);
                await q.step('mine clay ds', () => {
                    const r = q.findLoc(l => l.id === 2108 || l.id === 2109);
                    return r ? q.opLoc(r, 1) : q.waitTicks(1);
                }, () => q.has(ID.clay), 10, 4);
                // Only drop Bronze pickaxe to save a slot; keep Iron-Rune pickaxe upgrades safely
                if (q.has(1265)) await dropAllId(q, 1265);
            }

            await q.walk('to oziach', [{ x: 3070, z: 3514, tol: 0 }]);
            {
                const picker = (prio: RegExp[]): RegExp => {
                    const asked = new Set<number>();
                    let lastSig = '', lastPick = -1;
                    return { test(t: string): boolean {
                        const opts: string[] = (q.s.sdk.getDialog()?.options ?? []).map((o: any) => o.text);
                        const sig = opts.join('|');
                        if (sig !== lastSig && !opts.some(o => /click here to continue/i.test(o))) {
                            let best = prio.findIndex((re, i) => !asked.has(i) && opts.some(o => re.test(o)));
                            if (best < 0) { asked.clear(); best = prio.findIndex(re => opts.some(o => re.test(o))); }
                            if (best >= 0) asked.add(best);
                            lastSig = sig;
                            lastPick = best;
                        }
                        return lastPick >= 0 && prio[lastPick]!.test(t);
                    } } as unknown as RegExp;
                };
                const ozPick = picker([
                    /sell me some rune plate/i, /guildmaster of the champions/i, /how am i meant to prove/i,
                    /dragon, that sounds like fun/i, /antidragon shield/i, /where can i find this dragon/i,
                    /first piece/i, /second piece/i, /third piece/i, /try and get everything together/i,
                ]);
                const ozDone = () => q.has(ID.melzarKey) && q.sawText(/oracle on the ice mountain/i) && q.sawText(/goblin village/i) && q.sawText(/fare ye well/i);
                const openLeaf = () => q.findLoc(l => /door/i.test(l.name ?? '') && Math.max(Math.abs(l.x - 3070), Math.abs(l.z - 3515)) <= 1 && (l.optionsWithIndex ?? []).some((o: any) => /^close$/i.test(o.text)));
                for (let i = 0; i < 6 && !ozDone(); i++) {
                    await q.guard('oziach');
                    const n = q.npc(/^oziach$/i);
                    const inside = ((n?.tileZ ?? n?.z) ?? 3517) >= 3515;
                    if (inside) await q.openDoor('oziach door', 3070, 3515);
                    else if (openLeaf()) await q.step('close oziach door', () => { const d = openLeaf(); return d ? q.opLoc(d, q.opIndex(d, /^close$/i)) : undefined; }, () => !openLeaf(), 6, 2);
                    const m = q.npc(/^oziach$/i);
                    if (m) await q.talkTo(m);
                    await q.waitUntil(() => q.dialogOpen(), 8);
                    if (q.dialogOpen()) { let shut = 0; await q.converse([ozPick], () => { shut = q.dialogOpen() ? 0 : shut + 1; return (ozDone() && !q.dialogOpen()) || shut >= 3; }, 120); }
                }
                if (!ozDone()) throw new Error('oziach failed');
            }

            if (!q.has(ID.bowlUnfired) && !q.has(ID.softClay)) {
                if (!q.has(ID.bucketWater)) {
                    await q.walk('to edgeville well ds', [{ x: 3084, z: 3500, tol: 1 }]);
                    await q.step('fill bucket ds', () => {
                        const well = q.findLoc(l => l.id === 884 || /well|fountain|sink|pump/i.test(l.name ?? ''));
                        return well ? q.useOnLoc(ID.bucket, well) : q.waitTicks(1);
                    }, () => q.has(ID.bucketWater), 8, 3);
                }
                await q.step('soft clay', () => q.useOnItem(ID.bucketWater, ID.clay), () => q.has(ID.softClay), 5, 3);
                await dropAllId(q, ID.bucket);
            }

            await q.walk('to oracle', [{ x: ORACLE.x, z: ORACLE.z - 1, tol: 2 }]);
            await q.talk('oracle', /^oracle$/i, [/seek a piece of the map/i], () => q.sawText(/bowl that's not seen heat/i), ORACLE, 40);

            if (!q.has(ID.bowlUnfired)) {
                await q.walk('to potter wheel', [{ x: 3086, z: 3409, tol: 1 }]);
                const makeBowl = componentId('skill_multi3:make1_c');
                await q.step('shape bowl', async () => {
                    const wheel = q.findLoc(l => l.id === 2642 || /potter/i.test(l.name ?? ''));
                    if (wheel) await q.useOnLoc(ID.softClay, wheel);
                    await q.waitUntil(() => q.dialogOpen(), 6);
                    if (q.dialogOpen()) await q.s.direct({ type: 'clickComponent', componentId: makeBowl, reason: 'SDK' });
                }, () => q.has(ID.bowlUnfired), 10, 4);
                await closeDlg();
            }

            // Grab Wizard's mind bomb (Falador Rising Sun Inn) + Gerrant Lobster pot before Dwarven Mine!
            await tele('fally tele ds supplies', 'magic:falador_teleport', 2965, 3378);
            await q.walk('to rising sun ds', [{ x: 2957, z: 3370, tol: 2 }]);
            await q.talk('mind bomb', /^barmaid$/i, [/mind bomb/i], () => q.has(ID.mindBomb), { x: 2957, z: 3370 }, 40);
            await q.walk('to gerrant lobster pot', [{ x: 3013, z: 3225, tol: 2 }]);
            await buyShopResilient(q, /^gerrant$/i, [{ nameOrRe: /lobster pot/i, id: ID.lobsterPot, wantTotal: 1, stackable: false }]);

            // Dwarven Mine Magic Door -> Part 3 (upgrade to Rune pickaxe at Nurmof along the way when funded)
            await tele('fally tele mine', 'magic:falador_teleport', 2965, 3378);
            await q.walk('to mine ladder ds', [{ x: MINE_LADDER.x, z: MINE_LADDER.z + 1, tol: 1 }]);
            await q.climb('mine down ds', stairs(/climb-down|open/i, MINE_LADDER, 3), /climb-down|open/i, () => z() > 9000);
            if (bestOwnedPickaxeId(q, { includeBank: false }) !== 1275 && q.cnt(ID.coins) >= 32_000) {
                await ensureBestPickaxe(q, { alreadyInDwarvenMine: true, dropObsolete: true }).catch(() => {});
            }
            await q.walk('to magic door ds', [{ x: MAGIC_DOOR.x - 1, z: MAGIC_DOOR.z, tol: 0 }]);
            const mdoor = () => q.findLoc(l => l.id === 2586 || (/door/i.test(l.name ?? '') && l.x === MAGIC_DOOR.x && l.z === MAGIC_DOOR.z));
            await q.step('magic door ds', () => { const d = mdoor(); return d ? q.opLoc(d, 1) : q.waitTicks(1); }, () => !q.has(ID.silk) && x() >= MAGIC_DOOR.x, 10, 4);
            await searchChest('oracle chest', ORACLE_CHEST, ID.part3);

            // Melzar's Maze -> Part 1
            await tele('fally tele maze', 'magic:falador_teleport', 2965, 3378);
            await q.walk('to maze', [{ x: MAZE_DOOR.x + 1, z: MAZE_DOOR.z, tol: 0 }]);
            await keyDoor('maze door', ID.melzarKey, MAZE_DOOR.x, MAZE_DOOR.z, { x: MAZE_DOOR.x + 1, z: MAZE_DOOR.z }, () => x() <= MAZE_DOOR.x - 1);
            await killDs('maze rat', 748, ID.redKey);
            await keyDoor('red door', ID.redKey, 2926, 3253, { x: 2927, z: 3253 }, () => x() <= 2925);
            await q.dash('rat ladder', 2928, 3255, 1, 25);
            await q.climb('rat up', stairs(/climb-up/i, { x: 2928, z: 3256 }, 3), /climb-up/i, () => lvl() === 1);
            await killDs('maze ghost', 749, ID.orangeKey);
            await keyDoor('orange door', ID.orangeKey, 2931, 3253, { x: 2930, z: 3253 }, () => x() >= 2931);
            await q.climb('ghost up', stairs(/climb-up/i, { x: 2934, z: 3254 }, 3), /climb-up/i, () => lvl() === 2);
            await killDs('maze skeleton', 750, ID.yellowKey);
            await keyDoor('yellow door', ID.yellowKey, 2924, 3249, { x: 2924, z: 3250 }, () => z() <= 3249);
            await q.dash('maze ladders', 2939, 3240, 1, 40);
            await q.climb('maze down 2', stairs(/climb-down/i, { x: 2940, z: 3240 }, 3), /climb-down/i, () => lvl() === 1);
            await q.climb('maze down 1', stairs(/climb-down/i, { x: 2937, z: 3240 }, 3), /climb-down/i, () => lvl() === 0);
            await q.climb('maze basement', stairs(/climb-down/i, { x: 2932, z: 3240 }, 5), /climb-down/i, () => z() > 9000);
            await setPfm(true);
            await killDs('maze zombie', 751, ID.blueKey);
            await keyDoor('blue door', ID.blueKey, 2931, 9643, { x: 2931, z: 9643 }, () => x() <= 2930);
            await killDs('melzar', 753, ID.magentaKey);
            await keyDoor('magenta door', ID.magentaKey, 2929, 9652, { x: 2929, z: 9651 }, () => z() >= 9652);
            await killDs('lesser demon', 752, ID.greenKey);
            await keyDoor('green door', ID.greenKey, 2936, 9655, { x: 2936, z: 9655 }, () => z() >= 9656);
            await searchChest('maze chest', { x: 2935, z: 9657 }, ID.part1);
            await setPfm(false);

            // Duke Horacio -> Dragonfire shield
            await tele('lumby tele duke', 'magic:lumbridge_teleport', 3221, 3218);
            await q.walk('to duke stairs', [{ x: 3206, z: 3210, tol: 1 }]);
            await q.climb('duke up', stairs(/climb-up/i, { x: 3205, z: 3209 }, 3), /climb-up/i, () => lvl() === 1);
            await q.dash('duke door', 3207, 3222, 0, 15);
            await q.openDoor('duke door', 3207, 3222);
            await q.dash('to duke', 3209, 3221, 1, 15);
            await q.talk('duke dfs', /^duke horacio$/i, [/seek a shield/i], () => q.has(ID.dragonShield), DUKE, 40);
            await wear(ID.dragonShield);
            await q.climb('duke down', stairs(/climb-down/i, { x: 3205, z: 3209 }, 3), /climb-down/i, () => lvl() === 0);

            // Recharge full Prayer at optimal altar after Melzar's Maze drain
            if (pPts() < skillLvl(q, 'Prayer')) {
                await rechargePrayerOptimal(q, {
                    minMissing: 1,
                    fallbackAltar: { id: 409, x: 3243, z: 3205, standX: 3243, standZ: 3206 },
                });
            }

            // Klarense -> repair Lady Lumbridge
            await q.walk('to klarense', [{ ...KLARENSE, tol: 2 }]);
            const c0 = q.cnt(ID.coins);
            console.log(`[5d] pre-klarense coins=${c0}`);
            await q.talk('klarense', /^klarense$/i, [/could buy it/i, /yep, sounds good/i], () => q.cnt(ID.coins) <= c0 - 2000, KLARENSE, 40);
            await closeDlg();
            await q.walk('board ship walk', [{ x: 3047, z: 3204, tol: 1 }]);
            await q.step('board ship', () => q.opLoc({ id: 2593, x: 3047, z: 3205 }, 1), () => lvl() >= 1, 6, 4);
            await q.climb('ship ladder down', stairs(/climb-down/i, { x: 3049, z: 3208 }, 6), /climb-down/i, () => z() > 9000);
            for (let i = 0; i < 6 && q.has(ID.plank) && lvl() !== 2; i++) {
                const n0 = q.cnt(ID.plank);
                await q.step(`ds plank ${i}`, () => { const h = q.findLoc(l => /hole/i.test(l.name ?? '') && l.distance <= 6); return h ? q.useOnLoc(ID.plank, h) : q.waitTicks(1); }, () => q.cnt(ID.plank) < n0, 6, 3);
                await closeDlg();
            }
            await q.waitUntil(() => lvl() === 2, 4);
            await q.climb('ship ladder up', () => q.findLoc(l => /ladder/i.test(l.name ?? '') && l.distance <= 6 && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => z() < 9000);
            await q.climb('disembark ds', gangplank, /cross|walk|disembark/i, () => lvl() === 0, 4);

            // Wormbrain: kill with Fire Blast + Telekinetic Grab mappart2 (saves 10,000 gp!), or pay 10,000 gp if short on runes
            await q.walk('to jail wormbrain', [{ x: 3011, z: 3197, tol: 0 }]);
            await q.openDoor('jail door ds', 3011, 3197);
            await q.dash('jail corridor ds', 3011, 3192, 1, 20);
            const canTelegrabWb = () => q.cnt(ID.law) >= 1 && (worn(ID.staffAir) || q.cnt(ID.air) >= 1) && q.cnt(ID.death) >= 2 && (worn(ID.staffFire) || q.cnt(ID.fire) >= 10);
            if (canTelegrabWb()) {
                const BLAST = componentId('magic:fire_blast');
                const TELEGRAB = componentId('magic:telekinetic_grab');
                for (let t = 0; t < 60 && !ground(ID.part2, true); t++) {
                    if (q.cnt(ID.death) < 1 || (!worn(ID.staffAir) && q.cnt(ID.air) < 4) || (!worn(ID.staffFire) && q.cnt(ID.fire) < 5)) break;
                    lootGuard.observe(q.st(), q.T());
                    const wb = q.npc(/^wormbrain$/i);
                    if (wb && t % 5 === 0) {
                        lootGuard.noteAttacked(q.st(), wb, q.T());
                        await q.s.direct({ type: 'spellOnNpc', npcIndex: wb.index, spellComponent: BLAST, reason: 'SDK' });
                    }
                    await waitTicks(q.s, 1);
                }
                if (ground(ID.part2, true) && q.cnt(ID.law) >= 1 && (worn(ID.staffAir) || q.cnt(ID.air) >= 1)) {
                    await q.step('telegrab mappart2', () => {
                        const g = ground(ID.part2, true);
                        return g ? q.s.direct({ type: 'spellOnGroundItem', x: g.x, z: g.z, itemId: g.id, spellComponent: TELEGRAB, reason: 'SDK' }) : q.waitTicks(1);
                    }, () => q.has(ID.part2), 10, 4);
                }
            }
            if (!q.has(ID.part2)) {
                await q.talk('wormbrain pay', /^wormbrain$/i, [/piece of map/i, /pay you for the map/i, /10,000 it is/i], () => q.has(ID.part2), WORMBRAIN, 60);
                await closeDlg();
            }
            if (!q.has(ID.part2)) throw new Error('Failed obtaining Wormbrain mappart2 via Telegrab or 10k payment');
            await q.step('join crandor map', () => q.useOnItem(ID.part1, ID.part2), () => q.has(ID.dragonMap), 4, 4);
            await closeDlg();

            // Ned -> Sail -> Elvarg
            await q.walk('to ned ds', [{ x: 3102, z: 3258, tol: 0 }]);
            await q.openDoor('ned door ds', 3101, 3258);
            await q.dash('into ned ds', 3100, 3258, 1, 10);
            await q.talk('ned hire', /^ned$/i, [/island of crandor/i, /take me to crandor/i], () => q.sawText(/just show me the map/i) || !q.has(ID.dragonMap), NED, 40);
            await q.step('map to ned', async () => { const n = q.npc(/^ned$/i); if (n) await q.useOnNpc(ID.dragonMap, n); }, () => !q.has(ID.dragonMap), 15, 3);
            await closeDlg();

            const curFoodDs = [ID.swordfish, ID.lobster, ID.tuna, ID.cake, ID.cake23, ID.cakeSlice].reduce((a, id) => a + q.cnt(id), 0);
            if (curFoodDs < 12) {
                await q.walk('to draynor bank ds', [{ x: 3092, z: 3243, tol: 1 }]);
                await openBankChecked(q);
                const topUp = foodPlan(14 - curFoodDs, true);
                if (topUp.length) await withdrawIds(q, topUp);
                await closeBankChecked(q);
            }

            await q.walk('board ship 2 walk', [{ x: 3047, z: 3204, tol: 1 }]);
            await q.step('board ship 2', () => q.opLoc({ id: 2593, x: 3047, z: 3205 }, 1), () => lvl() >= 1, 6, 4);
            await q.climb('ship ladder down 2', stairs(/climb-down/i, { x: 3049, z: 3208 }, 6), /climb-down/i, () => z() > 9000);
            await q.talk('ned sail', /^ned$/i, [/yep lets go/i], () => q.near(2851, 3235, 8), { x: 3047, z: 9640 }, 60);
            await q.converse([], () => q.sawText(/gee\.* you think/i) && !q.dialogOpen(), 30);

            await wear(ID.dragonShield);
            await setPfm(true);
            await q.walk('to crandor hole', [{ x: CRANDOR_HOLE.x + 1, z: CRANDOR_HOLE.z, tol: 1 }]);
            await q.climb('crandor hole', () => q.findLoc(l => l.id === 2609 || (/opening|hole|rock/i.test(l.name ?? '') && l.x === CRANDOR_HOLE.x && l.z === CRANDOR_HOLE.z)), /enter|climb|go/i, () => z() > 9000);
            await q.walk('to elvarg gate', [{ x: ELVARG_GATE.x - 1, z: ELVARG_GATE.z, tol: 0 }]);
            await q.step('elvarg gate', () => {
                const g = q.findLoc(l => /gate/i.test(l.name ?? '') && l.x === ELVARG_GATE.x && Math.abs(l.z - ELVARG_GATE.z) <= 1);
                return g ? q.opLoc(g, q.opIndex(g, /open/i)) : q.waitTicks(1);
            }, () => x() >= ELVARG_GATE.x, 8, 4);
            await killDs('elvarg', 742, undefined, 400);
            for (let t = 0; t < 30 && questStateOf(q, 'Dragon Slayer') !== 'complete'; t++) {
                if (q.dialogOpen()) await q.s.sdk.sendClickDialog(0);
                await waitTicks(q.s, 1);
            }
            await setPfm(false);
        }
        }

        // =========================================================================
        // STEP 6: Hero's Start + Scorpion Catcher + Barcrawl Turn-in + Lava Eel
        // =========================================================================
        if (!resumeAtStep7) {
        console.log(`[S8] Step 6: Hero's Start + Scorpion Catcher + Barcrawl + Lava Eel t=${q.T()}`);
        if (!q.near(2724, 3493, 35)) await tele('camelot tele step 6', 'magic:camelot_teleport', 2757, 3478);
        await q.walk('to seers bank s6', [{ x: 2724, z: 3493, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([ID.coins]));
        await unwearAll();
        await depositAllExceptIds(q, new Set([ID.coins]));
        if (!(await withdrawFirstAvailable(ID.gamesNeck))) throw new Error('Missing Games necklace for Step 6');
        const haveOily = bankTotal(ID.oilyRod) > 0;
        const haveCage = bankTotal(ID.cageEmpty) > 0;
        if (haveOily) {
            await withdrawIds(q, [{ id: ID.oilyRod, amount: 1 }]);
        } else {
            await withdrawIds(q, [
                { id: ID.rod, amount: 1 },
                { id: ID.harralander, amount: 1 },
                ...(bankTotal(ID.vialWater) > 0
                    ? [{ id: ID.vialWater, amount: 1 }]
                    : bankTotal(ID.vialEmpty) > 0
                        ? [{ id: ID.vialEmpty, amount: 1 }]
                        : []),
            ]);
        }
        await withdrawIds(q, [
            ...(bankTotal(ID.barcrawlCard) > 0 ? [{ id: ID.barcrawlCard, amount: 1 }] : []),
            ...(haveCage ? [{ id: ID.cageEmpty, amount: 1 }] : []),
            { id: ID.dustyKey, amount: 1 },
            ...(bankTotal(ID.bait) > 0 ? [{ id: ID.bait, amount: Math.min(20, bankTotal(ID.bait)) }] : []),
            { id: ID.logs, amount: 2 },
            { id: ID.tinderbox, amount: 1 },
            { id: ID.staffFire, amount: 1 },
            { id: ID.dragonShield, amount: 1 },
            { id: ID.air, amount: Math.min(200, bankTotal(ID.air)) },
            { id: ID.death, amount: Math.min(40, bankTotal(ID.death)) },
            { id: ID.law, amount: Math.min(20, bankTotal(ID.law)) },
            { id: ID.water, amount: Math.min(20, bankTotal(ID.water)) },
            ...foodPlan(haveCage ? 7 : 8, false),
        ]);
        const antiId = await withdrawFirstAvailable(ANTIPOISONS);
        await closeBankChecked(q);
        await wear(ID.staffFire);
        await wear(ID.dragonShield);

        // Verify all 10 Barcrawl stamps via Barcrawl card scroll (scroll:com_4..13 = 1141..1150) & auto-recover any unstamped bar
        if (q.has(ID.barcrawlCard)) {
            const c = q.s.client as any;
            const drunk0 = q.msgCount(/too drunk to be able to read/i);
            const cardSlot = q.slot(ID.barcrawlCard);
            if (cardSlot !== undefined) {
                await q.s.direct({ type: 'useInventoryItem', slot: cardSlot, optionIndex: 1, reason: 'SDK read barcrawl card' });
                await q.waitUntil(() => q.msgCount(/too drunk to be able to read/i) > drunk0 || c?.mainModalId === 1136, 10);
            }
            if (c?.mainModalId === 1136) {
                const lines = Array.from({ length: 10 }, (_, idx) => String(c.ifType?.(1141 + idx)?.text ?? ''));
                console.log(`BARCRAWL_CARD_CHECK ${JSON.stringify(lines)}`);
                await q.s.direct({ type: 'closeModal', reason: 'SDK' });
                await q.waitUntil(() => c?.mainModalId === -1, 5);
                const missing = lines.map((txt, idx) => ({ idx, txt })).filter(r => /not completed/i.test(r.txt));
                for (const m of missing) {
                    if (m.idx === 0) {
                        await tele('varrock tele bc2', 'magic:varrock_teleport', 3213, 3424);
                        await q.walk('to bluemoon bc2', [{ x: 3226, z: 3399, tol: 2 }]);
                        await doBarcrawlStop('barcrawl #2 bluemoon', /^bartender$/i, { x: 3226, z: 3399 });
                    } else if (m.idx === 1) {
                        if (!q.near(2724, 3493, 90)) await tele('camelot tele bc6', 'magic:camelot_teleport', 2757, 3478);
                        if (z() < 3385 || x() >= 2500) {
                            await q.walk('to gnome gate bc6', [{ x: 2461, z: 3380, tol: 2 }]);
                            for (let gi = 0; gi < 4 && z() < 3385; gi++) {
                                await q.guard('gnome gate bc6');
                                const g = q.findLoc(l => l.id === 190 || (/gate/i.test(l.name ?? '') && Math.abs(l.x - 2459) <= 3 && Math.abs(l.z - 3383) <= 1));
                                if (!g) { await waitTicks(q.s, 1); continue; }
                                await q.opLoc(g, 1);
                                await q.waitUntil(() => z() >= 3385 || q.dialogOpen(), 10);
                                if (q.dialogOpen()) await q.converse([/a bit busy/i], () => !q.dialogOpen(), 20);
                            }
                        }
                        await q.walk('to tree door bc6', [{ x: 2465, z: 3490, tol: 1 }]);
                        await q.step('tree door bc6', () => {
                            const td = q.findLoc(l => /tree door/i.test(l.name ?? '') && Math.abs(l.z - 3492) <= 1);
                            return td ? q.opLoc(td, q.opIndex(td, /open/i)) : q.waitTicks(1);
                        }, () => false, 4, 1).catch(() => {});
                        await q.walk('to gt ladder bc6', [{ x: 2467, z: 3495, tol: 1 }]);
                        await q.climb('gt ladder up bc6', () => q.findLoc(l => /ladder/i.test(l.name ?? '') && Math.abs(l.x - 2466) <= 1 && Math.abs(l.z - 3495) <= 1 && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => lvl() === 1);
                        await q.walk('to blurberry bc6', [{ x: 2480, z: 3490, tol: 2 }]);
                        await doBarcrawlStop('barcrawl #6 blurberry', /^blurberry$/i, { x: 2480, z: 3490 });
                    } else if (m.idx === 2) {
                        await tele('ardy tele bc8', 'magic:ardougne_teleport', 2661, 3301);
                        await q.walk('to barnaby bc8', [{ x: 2679, z: 3275, tol: 2 }]);
                        await sail('ardy->brimhaven bc8', /^captain barnaby$/i, [/^yes please/i], { x: 2679, z: 3275 }, { x: 2775, z: 3234 });
                        await q.walk('to deadmans bc8', [{ x: 2797, z: 3155, tol: 2 }]);
                        await doBarcrawlStop('barcrawl #8 dead mans', /^bartender$/i, { x: 2797, z: 3155 });
                    } else if (m.idx === 3) {
                        await tele('ardy tele bc7', 'magic:ardougne_teleport', 2661, 3301);
                        await q.walk('to dragon inn bc7', [{ x: 2556, z: 3078, tol: 2 }]);
                        await doBarcrawlStop('barcrawl #7 dragon inn', /^bartender$/i, { x: 2556, z: 3078 });
                    } else if (m.idx === 4) {
                        await tele('ardy tele bc1', 'magic:ardougne_teleport', 2661, 3301);
                        await q.walk('to flying horse bc1', [{ x: 2577, z: 3320, tol: 2 }]);
                        await doBarcrawlStop('barcrawl #1 flying horse', /^bartender$/i, { x: 2577, z: 3320 });
                    } else if (m.idx === 5) {
                        if (!q.near(2724, 3493, 45)) await tele('camelot tele bc5', 'magic:camelot_teleport', 2757, 3478);
                        await q.walk('to foresters bc5', [{ x: 2690, z: 3493, tol: 2 }]);
                        await doBarcrawlStop('barcrawl #5 foresters', /^bartender$/i, { x: 2690, z: 3493 });
                    } else if (m.idx === 6) {
                        await tele('varrock tele bc3', 'magic:varrock_teleport', 3213, 3424);
                        await q.walk('to jollyboar bc3', [{ x: 3277, z: 3488, tol: 2 }]);
                        await doBarcrawlStop('barcrawl #3 jollyboar', /^bartender$/i, { x: 3277, z: 3488 });
                    } else if (m.idx === 7) {
                        await tele('fally tele bc10', 'magic:falador_teleport', 2965, 3378);
                        await q.walk('to sarim dock bc10', [{ x: 3029, z: 3217, tol: 2 }]);
                        await sail('sarim->musa bc10', /^seaman (lorris|thresher)|^captain tobias$/i, [/^yes please/i], { x: 3029, z: 3217 }, { x: 2956, z: 3143 });
                        await q.walk('to zambo bc10', [{ x: 2925, z: 3145, tol: 1 }]);
                        await doBarcrawlStop('barcrawl #10 zambo', /^zambo$/i, { x: 2925, z: 3145 });
                    } else if (m.idx === 8) {
                        await tele('fally tele bc4', 'magic:falador_teleport', 2965, 3378);
                        await q.walk('to risingsun bc4', [{ x: 2957, z: 3370, tol: 2 }]);
                        await doBarcrawlStop('barcrawl #4 risingsun', /^barmaid$/i, { x: 2957, z: 3370 });
                    } else if (m.idx === 9) {
                        await tele('fally tele bc9', 'magic:falador_teleport', 2965, 3378);
                        await q.walk('to rusty anchor bc9', [{ x: 3045, z: 3257, tol: 2 }]);
                        await doBarcrawlStop('barcrawl #9 rusty anchor', /^bartender$/i, { x: 3045, z: 3257 });
                    }
                }
            }
        }

        if (!antiId) {
            await tele('ardy tele antipoison s6', 'magic:ardougne_teleport', 2661, 3301);
            await q.walk('to obs antipoison s6', [{ x: 2467, z: 3177, tol: 2 }]);
            for (let i = 0; i < 40 && !q.has(ID.antipoison1); i++) {
                await q.guard('pickup antipoison s6');
                if (await pickupSafeGroundItem(q, lootGuard, ID.antipoison1, { maxDistance: 12, timeoutTicks: 8, allowUnreachable: true })) break;
                await waitTicks(q.s, 4);
            }
            if (!findAny(ANTIPOISONS)) throw new Error('Missing antipoison for Scorpion Catcher');
        }

        // Hero's Quest Start (Achietties)
        if (questStateOf(q, "Hero's Quest") === 'not started') {
            await rubGamesNecklaceToBurthorpe();
            await q.walk('to achietties start', [{ x: 2904, z: 3510, tol: 2 }]);
            await q.talk('achietties start', /^achietties$/i, [/i'm a hero, may i apply/i, /start looking for all those/i], () => q.sawText(/good luck with that/i) && !q.dialogOpen(), { x: 2903, z: 3510 }, 60);
        }

        if (!q.has(ID.oilyRod) && !q.has(ID.vialWater)) {
            if (!q.has(ID.vialEmpty)) {
                await q.walk('to jatix vials s6', [{ x: 2897, z: 3428, tol: 2 }]);
                await q.talk('jatix shop s6', /^jatix$/i, [/what are you selling/i], () => !!q.st()?.shop?.isOpen, { x: 2897, z: 3428 }, 40);
                await buyShopResilient(q, /^jatix$/i, [{ nameOrRe: /^vial$/i, id: ID.vialEmpty, wantTotal: 1, stackable: false }]);
            }
            if (q.has(ID.vialEmpty)) {
                await q.walk('to taverley fountain s6', [{ x: 2892, z: 3437, tol: 2 }]);
                await q.step('fill vial s6', () => {
                    const f = q.findLoc(l => /fountain|sink/i.test(l.name ?? '')) ?? { id: 879, x: 2891, z: 3438 };
                    return q.useOnLoc(ID.vialEmpty, f);
                }, () => q.has(ID.vialWater), 10, 4);
            }
            if (!q.has(ID.vialWater)) {
                await tele('ardy tele vial s6', 'magic:ardougne_teleport', 2661, 3301);
                await q.walk('to aemad vial s6', [{ x: 2614, z: 3294, tol: 2 }]);
                await buyShopResilient(q, /^aemad$/i, [{ nameOrRe: /vial of water/i, id: ID.vialWater, wantTotal: 1, stackable: false }]);
            }
            if (!q.has(ID.vialWater)) throw new Error('Failed acquiring Vial of water for Step 6');
        }

        // Gerrant -> Blamish snail slime -> Harralander (unf) -> Blamish oil -> Oily fishing rod (now that Hero's is started)
        if (!q.has(ID.oilyRod) || q.cnt(ID.bait) < 3) {
            await tele('fally tele gerrant oil', 'magic:falador_teleport', 2965, 3378);
            await q.walk('to gerrant oil', [{ x: 3013, z: 3225, tol: 2 }]);
            if (!q.has(ID.oilyRod)) {
                await q.talk('gerrant', /^gerrant$/i, [/how to catch a lava eel/i], () => q.has(ID.slime) && !q.dialogOpen(), { x: 3013, z: 3225 }, 60);
                await q.step('harra unf', () => q.useOnItem(ID.harralander, ID.vialWater), () => q.has(ID.harralanderUnf), 6, 3);
                await q.step('blamish oil', () => q.useOnItem(ID.slime, ID.harralanderUnf), () => q.has(ID.blamishOil), 6, 3);
                await q.step('oily rod', () => q.useOnItem(ID.blamishOil, ID.rod), () => q.has(ID.oilyRod), 6, 3);
            }
            if (q.cnt(ID.bait) < 3) {
                await buyShopResilient(q, /^gerrant$/i, [{ nameOrRe: /fishing bait/i, id: ID.bait, wantTotal: q.cnt(ID.bait) + 15, stackable: true }]);
            }
            if (!(worn(ID.staffAir) || q.has(ID.staffAir)) && q.cnt(ID.air) < 250) {
                await runecraftRunePack(q, { air: 350 }, { reopenBank: false });
            }
        }
        if (q.cnt(ID.bait) < 3) {
            await tele('camelot tele harry bait', 'magic:camelot_teleport', 2757, 3478);
            await q.walk('to harry bait', [{ x: 2834, z: 3445, tol: 2 }]);
            await buyShopResilient(q, /^harry$/i, [{ nameOrRe: /fishing bait/i, id: ID.bait, wantTotal: q.cnt(ID.bait) + 15, stackable: true }]);
            if (q.cnt(ID.bait) < 3) throw new Error('Missing Fishing bait after Gerrant and Harry');
        }

        // Scorpion Catcher + Barcrawl Turn-in + Lava Eel
        if (!q.near(2724, 3493, 45)) await tele('camelot tele scorp', 'magic:camelot_teleport', 2757, 3478);
        {
            const TOWER = [{ x: 2701, z: 3408 }, { x: 2704, z: 3403 }, { x: 2699, z: 3405 }];
            const SEER = { x: 2702, z: 3475 }, GUARD = { x: 2544, z: 3569 }, SCORP_B = { x: 2552, z: 3570 };
            const TAV_LADDER = { x: 2884, z: 3397 }, GATE = { id: 2623, x: 2924, z: 9803 };
            const WALL = { id: 2117, x: 2875, z: 9799 }, SCORP_A = { x: 2877, z: 9796 };
            const MON_LADDER = { x: 3057, z: 3483 }, SCORP_C = { x: 3058, z: 3488 };

            if (questStateOf(q, 'Scorpion Catcher') === 'not started' && !q.has(ID.cageEmpty)) {
                await q.walk('to thormac tower', [{ x: TOWER[0]!.x, z: TOWER[0]!.z - 1, tol: 1 }]);
                for (let lv = 0; lv <= 2; lv++) {
                    const at = TOWER[lv]!;
                    if (lv > 0) await q.walk(`tower ${lv}`, [{ ...at, tol: 1 }]);
                    await q.climb(`tower up ${lv}`, stairs(/climb-up/i, at, 2), /climb-up/i, () => lvl() === lv + 1);
                }
                await q.talk('thormac 1', /^thormac$/i, [/what do you need assistance/i, /what's in it for me/i, /ok, i will do it/i], () => q.has(ID.cageEmpty), { x: 2702, z: 3405 }, 40);
                for (let lv = 3; lv >= 1; lv--) await q.climb(`tower down ${lv}`, stairs(/climb-down/i, TOWER[lv - 1]!, 2), /climb-down/i, () => lvl() === lv - 1);
            }

            await q.walk('to seer scorp', [{ x: SEER.x, z: SEER.z - 2, tol: 4 }]);
            const seers = () => (q.st()?.nearbyNpcs ?? []).filter((n: any) => /^seer$/i.test(n.name)).sort((a: any, b: any) => a.distance - b.distance);
            for (let i = 0; i < 3 && !q.sawText(/information on the others/i); i++) {
                let n = seers().find((k: any) => k.reachable !== false);
                if (!n && seers()[0]) { await q.walk('to seer house', [{ x: seers()[0].x, z: seers()[0].z, tol: 1 }]); n = seers()[0]; }
                if (n) await q.talkTo(n);
                await q.waitUntil(() => q.dialogOpen(), 25);
                await q.converse([/locate some scorpions|where did you say that scorpion/i], () => q.sawText(/information on the others/i) && !q.dialogOpen(), 60);
            }

            // Barbarian Outpost: Turn in Barcrawl Card -> Gate -> Scorpion B
            await q.walk('to barb outpost', [{ ...GUARD, tol: 1 }]);
            if (q.has(ID.barcrawlCard)) {
                await q.step('barcrawl complete', async () => {
                    const guardNpc = (q.st()?.nearbyNpcs ?? []).filter((n: any) =>
                        /^barbarian guard$/i.test(n.name) && (n.optionsWithIndex ?? []).some((o: any) => /talk/i.test(o.text))
                    ).sort((a: any, b: any) => a.distance - b.distance)[0];
                    if (!guardNpc) return q.waitTicks(1);
                    await q.talkTo(guardNpc);
                    await q.waitUntil(() => q.dialogOpen(), 20);
                    await q.converse([], () => q.sawText(/you can come in now/i) && !q.has(ID.barcrawlCard) && !q.dialogOpen(), 40);
                }, () => q.sawText(/you can come in now/i) && !q.has(ID.barcrawlCard), 45, 3);
                await closeDlg();
            }
            const inOutpost = () => x() >= 2546 && x() <= 2552;
            await q.step('outpost gate in', () => {
                const g = q.findLoc(l => /gate/i.test(l.name ?? '') && l.x === 2545 && (l.z === 3569 || l.z === 3570));
                return g ? q.opLoc(g, 1) : q.waitTicks(1);
            }, inOutpost, 8, 4);
            await q.openDoor('hut door 1', 2551, 3570);
            await q.openDoor('hut door 2', 2551, 3569);
            await q.dash('to scorp b', SCORP_B.x, SCORP_B.z, 3, 12);
            await catchScorpion(q, 'b', SCORP_B);
            await q.openDoor('hut door out', 2551, 3570);
            await q.dash('outpost gate inside', 2546, 3569, 1, 12);
            await q.step('outpost gate out', () => {
                const g = q.findLoc(l => /gate/i.test(l.name ?? '') && l.x === 2545 && (l.z === 3569 || l.z === 3570));
                return g ? q.opLoc(g, 1) : q.waitTicks(1);
            }, () => !inOutpost(), 8, 4);

            // Taverley Dungeon: Scorpion A + Lava Eel!
            const poison = watchScorpionPoison({
                onTick: cb => q.s.onTick(cb),
                poisoned: () => q.msgCount(/you have been poisoned/i),
                inventory: () => q.st()?.inventory ?? [],
                use: slot => q.s.direct({ type: 'useInventoryItem', slot, optionIndex: 1, reason: 'SDK' }),
                wait: (ok, ticks) => waitUntil(q.s, ok, { timeoutTicks: ticks }),
                log: row => console.log(`SCORP_ANTIPOISON ${JSON.stringify(row)}`),
            });
            await tele('fally tele taverley', 'magic:falador_teleport', 2965, 3378);
            await q.walk('to taverley ladder', [{ x: TAV_LADDER.x, z: TAV_LADDER.z + 1, tol: 1 }]);
            await poison.protect();
            await q.climb('taverley ladder down', stairs(/climb-down/i, TAV_LADDER, 2), /climb-down/i, () => z() > 9000);
            q.blockDoor(0, GATE.x, GATE.z);
            await setPfm(true);
            await q.walk('to dusty gate', [{ x: GATE.x + 1, z: GATE.z, tol: 1 }]);
            await q.step('dusty gate', () => q.useOnLoc(ID.dustyKey, GATE), () => x() < GATE.x && Math.abs(z() - GATE.z) < 30, 15, 4);
            await q.dash('to south cave 1', 2914, 9808, 2, 20);
            await q.dash('to south cave 2', 2895, 9803, 2, 25);
            await q.dash('to south cave 3', 2895, 9792, 2, 20);
            await q.dash('to south cave scorp', 2893, 9777, 2, 25);
            await q.dash('to wall corridor scorp', 2877, 9788, 2, 34);
            await q.dash('to secret wall', WALL.x, WALL.z, 1, 24);
            await q.step('secret wall', () => q.opLoc(WALL, 1), () => z() < WALL.z, 10, 4);
            await catchScorpion(q, 'a', SCORP_A);

            // Walk to Lava spot (2890,9767) -> clear Baby Blue Dragons (52) -> fish Raw lava eel!
            await q.step('secret wall back', () => q.opLoc(WALL, 1), () => z() >= WALL.z, 10, 4);
            await q.dash('to wall corridor eel', 2877, 9788, 2, 24);
            await q.dash('to lava mid', 2885, 9769, 2, 24);
            await q.dash('to lava spot', 2890, 9767, 1, 20);
            const BLAST = componentId('magic:fire_blast');
            const DRAGON_MELEE = [ID.excalibur, ID.silverlight, itemId('battlestaff'), ID.staffFire];
            const hasDragonBlast = () => q.cnt(ID.death) >= 1 && q.cnt(ID.air) >= 24 && (worn(ID.staffFire) || q.cnt(ID.fire) >= 5);
            let lastFish = -100;
            while (!q.has(ID.rawEel)) {
                await q.guard('lava eel');
                const babies = (q.st()?.nearbyNpcs ?? []).filter((n: any) => n.id === 52 && n.distance <= 3);
                if (babies.length > 0) {
                    const b = babies[0];
                    await combatCastOrMelee(q, b, {
                        spellComp: BLAST,
                        hasRunes: hasDragonBlast,
                        meleeWeapons: DRAGON_MELEE,
                        nowTick: q.T(),
                    });
                    await waitTicks(q.s, 4);
                    continue;
                }
                if (q.T() - lastFish >= 8) {
                    const spot = (q.st()?.nearbyNpcs ?? []).find((n: any) => n.id === 800);
                    if (spot) { lastFish = q.T(); await q.s.direct({ type: 'interactNpc', npcIndex: spot.index, optionIndex: 1, reason: 'SDK' }); }
                }
                await waitTicks(q.s, 1);
            }
            await setPfm(false);
            await poison.stop();

            // Falador Tele -> cook Lava eel -> Monastery Scorpion C + Altar -> Camelot Tele Thormac
            await tele('fally tele cook eel', 'magic:falador_teleport', 2965, 3378);
            const fire = () => q.findLoc(l => /^fire$/i.test(l.name ?? '') && l.distance <= 2);
            for (let k = 0; k < 4 && !q.has(ID.eel); k++) {
                if (!fire()) {
                    const l0 = q.cnt(ID.logs);
                    await q.useOnItem(ID.tinderbox, ID.logs);
                    await q.waitUntil(() => q.cnt(ID.logs) < l0 && !!fire(), 20);
                }
                if (!fire()) { await q.dash('fire step', x() + 1, z(), 0, 6); continue; }
                await q.step('cook eel', () => q.useOnLoc(ID.rawEel, fire()), () => q.has(ID.eel) || q.dialogOpen(), 10, 3);
                if (q.dialogOpen()) await q.converse([/cook/i], () => q.has(ID.eel) && !q.dialogOpen(), 12);
            }

            await q.walk('to monastery scorp c', [{ x: MON_LADDER.x, z: MON_LADDER.z + 1, tol: 1 }]);
            for (let i = 0; i < 3 && lvl() !== 1; i++) {
                const l = stairs(/climb-up/i, MON_LADDER, 2)();
                if (l) await q.opLoc(l, q.opIndex(l, /climb-up/i));
                await q.waitUntil(() => q.dialogOpen() || lvl() === 1, 12);
                await q.converse([/join your order/i], () => lvl() === 1 || !q.dialogOpen(), 30);
            }
            await q.openDoor('monastery bedroom', 3058, 3485);
            await catchScorpion(q, 'c', SCORP_C);
            // Zero-backtrack BiS Prayer robes (+11 Pray) spawned on exact Monastery room tiles (3059,3487-3488,1)
            if (q.inv().length < 27) {
                await pickupSafeGroundItem(q, lootGuard, ID.monkTop, { allowUnreachable: true }).catch(() => {});
                await pickupSafeGroundItem(q, lootGuard, ID.monkBottom, { allowUnreachable: true }).catch(() => {});
            }

            await tele('camelot tele thormac', 'magic:camelot_teleport', 2757, 3478);
            await q.walk('to thormac end', [{ x: TOWER[0]!.x, z: TOWER[0]!.z - 1, tol: 1 }]);
            for (let lv = 0; lv <= 2; lv++) {
                const at = TOWER[lv]!;
                if (lv > 0) await q.walk(`tower2 ${lv}`, [{ ...at, tol: 1 }]);
                await q.climb(`tower2 up ${lv}`, stairs(/climb-up/i, at, 2), /climb-up/i, () => lvl() === lv + 1);
            }
            await q.talk('thormac end', /^thormac$/i, [], () => questStateOf(q, 'Scorpion Catcher') === 'complete', { x: 2702, z: 3405 }, 40);
            await closeDlg();
        }
        }

        // =========================================================================
        // STEP 7: Mage Arena Miniquest (Kolodion + Zamorak Cape/Staff + 100 Casts)
        // =========================================================================
        if (q.near(2724, 3493, 55)) {
            await q.walk('to seers bank s7chk', [{ x: 2724, z: 3493, tol: 2 }]);
        } else {
            if (!q.near(2655, 3283, 60)) await tele('ardy tele mage arena', 'magic:ardougne_teleport', 2661, 3301);
            await q.walk('to ardy bank ma', [{ x: 2655, z: 3283, tol: 2 }]);
        }
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set());
        await closeBankChecked(q);
        await unwearAll();
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set());
        if (bankTotal(ID.fireFeather) > 0) {
            console.log(`[S8] Step 7: Skipping Mage Arena check on Step 8 resume (Fire feather already banked) t=${q.T()}`);
            await closeBankChecked(q);
        } else {
        console.log(`[S8] Step 7: Mage Arena t=${q.T()}`);
        if (!q.near(2655, 3283, 60)) {
            await closeBankChecked(q);
            await tele('ardy tele mage arena', 'magic:ardougne_teleport', 2661, 3301);
            await rechargeArdougneAltar();
            await q.walk('to ardy bank ma', [{ x: 2655, z: 3283, tol: 2 }]);
            await openBankChecked(q);
        } else {
            await closeBankChecked(q);
            await rechargeArdougneAltar();
            await q.walk('to ardy bank ma', [{ x: 2655, z: 3283, tol: 2 }]);
            await openBankChecked(q);
        }
        // Ensure >= 9 Prayer potion doses (3x Prayer pot(3)) by brewing available Ranarrs
        const bankPpotDoses = () =>
            bankTotal(ID.prayerPot4) * 4 + bankTotal(ID.prayerPot3) * 3 + bankTotal(ID.prayerPot2) * 2 + bankTotal(ID.prayerPot1);
        while (bankPpotDoses() < 9 && bankTotal(ID.ranarr) > 0 && bankTotal(ID.vialWater) > 0) {
            const needBrew = Math.min(bankTotal(ID.ranarr), bankTotal(ID.vialWater), Math.ceil((9 - bankPpotDoses()) / 3));
            if (needBrew <= 0) break;
            if (bankTotal(ID.snapeGrass) < needBrew) {
                const needSnape = needBrew - bankTotal(ID.snapeGrass);
                await safeWithdraw([...clampedRune(ID.air, 15), ...clampedRune(ID.water, 10), ...clampedRune(ID.law, 4), ...foodPlan(2, false)]);
                await closeBankChecked(q);
                await tele('fally tele snape', 'magic:falador_teleport', 2965, 3378);
                await setPfm(true);
                await q.walk('to hobgoblin snape', [{ x: 2906, z: 3297, tol: 3 }]);
                for (let sg = 0; sg < needSnape; sg++) await pickup('snape grass', ID.snapeGrass, 20, 5);
                await setPfm(false);
                await tele('ardy tele post snape', 'magic:ardougne_teleport', 2661, 3301);
                await rechargeArdougneAltar();
                await q.walk('to ardy bank post snape', [{ x: 2655, z: 3283, tol: 2 }]);
                await openBankChecked(q);
                await depositAllExceptIds(q, new Set([ID.coins, ID.snapeGrass]));
            }
            const brewNow = Math.min(needBrew, bankTotal(ID.snapeGrass));
            if (brewNow <= 0) break;
            await safeWithdraw([{ id: ID.ranarr, amount: brewNow }, { id: ID.vialWater, amount: brewNow }, { id: ID.snapeGrass, amount: brewNow }]);
            await closeBankChecked(q);
            while (q.has(ID.ranarr) && q.has(ID.vialWater)) {
                const c0 = q.cnt(ID.ranarrUnf);
                await q.step('ranarr unf ma', () => q.useOnItem(ID.ranarr, ID.vialWater), () => q.cnt(ID.ranarrUnf) > c0, 5, 3);
            }
            while (q.has(ID.ranarrUnf) && q.has(ID.snapeGrass)) {
                const c0 = q.cnt(ID.prayerPot3);
                await q.step('prayer pot ma', () => q.useOnItem(ID.snapeGrass, ID.ranarrUnf), () => q.cnt(ID.prayerPot3) > c0, 5, 3);
            }
            await openBankChecked(q);
            await depositAllExceptIds(q, new Set());
        }
        let skipMageArena = false;
        if (bankTotal(ID.blood) < 200) {
            await safeWithdraw([{ id: ID.coins, amount: Math.min(40000, bankTotal(ID.coins)) }]);
            await closeBankChecked(q);
            await q.walk('to yanille magic guild blood recheck outside', [{ x: 2599, z: 3088, tol: 1 }]);
            for (let i = 0; i < 6 && x() >= 2597; i++) {
                const gdMa = q.findLoc(l => (l.id === 1600 || l.id === 1601) && l.x === 2597 && (l.z === 3087 || l.z === 3088));
                if (gdMa) await q.opLoc(gdMa, 1);
                await q.waitUntil(() => x() < 2597 || q.dialogOpen(), 8);
                await closeDlg();
            }
            await q.walk('to yanille magic guild blood recheck', [{ x: 2595, z: 3087, tol: 2 }]);
            await q.climb('magic guild stairs up ma', stairs(/climb-up/i, { x: 2591, z: 3092 }, 8), /climb-up/i, () => lvl() === 1);
            await buyShopResilient(q, /^magic store owner$/i, [
                { nameOrRe: /blood rune/i, id: ID.blood, wantTotal: Math.max(0, 220 - bankTotal(ID.blood)), stackable: true },
            ]);
            await q.climb('magic guild stairs down ma', stairs(/climb-down/i, { x: 2591, z: 3092 }, 8), /climb-down/i, () => lvl() === 0);
            const gdMaOut = q.findLoc(l => /door/i.test(l.name ?? '') && l.x === 2597 && l.z === 3087);
            if (gdMaOut) await q.openDoor('magic guild door ma out', 2597, 3087);
            await tele('ardy tele ma blood recheck', 'magic:ardougne_teleport', 2661, 3301);
            await q.walk('to ardy bank post blood recheck', [{ x: 2655, z: 3283, tol: 2 }]);
            await openBankChecked(q);
            await depositAllExceptIds(q, new Set());
            const haveBlood = bankTotal(ID.blood);
            if (haveBlood < 200) {
                recordDiscrepancy(
                    SWEEP,
                    'Mage Arena Deferred (Insufficient Blood Runes)',
                    'Mage Arena requires >= 200 Blood runes for 100 Flames of Zamorak casts',
                    `Magic Guild Blood rune stock insufficient after recheck (have ${haveBlood}/200); deferring Mage Arena cleanly to Sweep 14`,
                    'detail',
                    q.T(),
                );
                console.log(`[DISCREPANCY][S${SWEEP}][deferred][t=${q.T()}] Mage Arena Deferred: have=${haveBlood}/200`);
                console.log(`DEFERRED_MAGE_ARENA blood=${haveBlood}/200`);
                await closeBankChecked(q);
                skipMageArena = true;
            }
        }
        if (!skipMageArena) {
            const maFood = foodPlan(15, true);
            console.log(`[S7] bank inv=${q.inv().length} food=${JSON.stringify(maFood)}`);
            await safeWithdraw([
                { id: ID.knife, amount: 1 },
                ...clampedRune(ID.blood, 220),
                ...clampedRune(ID.fire, 1000),
                ...clampedRune(ID.air, 700),
                ...clampedRune(ID.death, 100),
                ...clampedRune(ID.law, 5),
                ...clampedRune(ID.water, 5),
                ...maFood,
            ]);
            const invPotCnt = () => PRAYER_POTS.reduce((s, p) => s + q.cnt(p), 0);
            for (const id of PRAYER_POTS) {
                while (invPotCnt() < 3) {
                    const bankEntry = (q.st()?.bank?.items ?? []).find((b: any) => b.id === id && b.count > 0);
                    if (!bankEntry) break;
                    await safeWithdraw([{ id, amount: q.cnt(id) + 1 }]);
                }
                if (invPotCnt() >= 3) break;
            }
            if (invPotCnt() === 0) throw new Error('Missing Prayer potion for Mage Arena');
            await closeBankChecked(q);

            const PORTAL = { id: 2880, x: 3105, z: 3953 };
            const LADDER_DOWN = { id: 2871, x: 3091, z: 3957 }, LADDER_UP = { id: 2872, x: 2542, z: 4713 };
            const POOL_CELLAR = { id: 2878, x: 2541, z: 4719 }, POOL_CHAMBER = { id: 2879, x: 2508, z: 4686 };
            const ZAMO_STATUE = { id: 2874, x: 2516, z: 4721 };
            const ZONE: Array<[number, number, number, number]> = [[3084, 3919, 3126, 3944], [3088, 3944, 3123, 3948], [3093, 3949, 3118, 3953], [3089, 3914, 3121, 3918]];
            const inArena = () => ZONE.some(([x0, z0, x1, z1]) => x() >= x0 && x() <= x1 && z() >= z0 && z() <= z1);
            const inCellar = () => z() > 4600;
            const keepMaPrayer = async () => {
                if (pPts() <= 10) {
                    const pot = findAny(PRAYER_POTS);
                    if (pot) { const p0 = pPts(); await q.step('ma ppot', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(pot)!, optionIndex: 1, reason: 'SDK' }), () => pPts() > p0, 3, 2); }
                }
                if (!prayOn(PFMAGIC) && pPts() > 0) await setPfMagic(true);
            };
            const maFight = async (label: string, pick: (busy: Set<number>) => any, spell: number, done: () => boolean, maxT: number, center?: { x: number; z: number }) => {
                let lastCast = -99;
                let lastNpcIdx = -1;
                let busy0 = q.msgCount(/already under attack/i);
                let xp0 = q.xp('Magic') + q.xp('Attack') + q.xp('Strength');
                let xpAt = q.T();
                const busy = new Set<number>();
                const runeMsgs0 = q.msgCount(/do not have enough/i);
                let outOfRunes = false;
                for (let t = 0; t < maxT && !done(); t++) {
                    await q.guard(label);
                    if (q.msgCount(/do not have enough/i) > runeMsgs0) outOfRunes = true;
                    if (q.dialogOpen()) await q.s.sdk.sendClickDialog(0);
                    await keepMaPrayer();
                    const curXp = q.xp('Magic') + q.xp('Attack') + q.xp('Strength');
                    if (curXp !== xp0) { xp0 = curXp; xpAt = q.T(); }
                    const bNow = q.msgCount(/already under attack/i);
                    if (bNow > busy0) {
                        busy0 = bNow;
                        if (lastNpcIdx >= 0) busy.add(lastNpcIdx);
                        xpAt = q.T();
                    } else if (q.T() - xpAt >= 12) {
                        if (lastNpcIdx >= 0) busy.add(lastNpcIdx);
                        if (center && !q.near(center.x, center.z, 6)) await q.dash(`${label} center`, center.x, center.z, 2, 20);
                        xpAt = q.T();
                    }
                    let n = pick(busy);
                    if (!n && busy.size > 0) { busy.clear(); n = pick(busy); }
                    if (n && !q.dialogOpen()) {
                        const isFlames = spell === componentId('magic:flames_of_zamorak');
                        const hasMaRunes = () => !outOfRunes && (isFlames
                            ? worn(ID.zamorakStaff) && q.cnt(ID.blood) >= 2 && (worn(ID.staffAir) || q.cnt(ID.air) >= 1) && (worn(ID.staffFire) || q.cnt(ID.fire) >= 4)
                            : q.cnt(ID.death) >= 1 && (worn(ID.staffAir) || q.cnt(ID.air) >= 4) && (worn(ID.staffFire) || q.cnt(ID.fire) >= 5));
                        const act = await combatCastOrMelee(q, n, {
                            spellComp: hasMaRunes() ? spell : undefined,
                            hasRunes: hasMaRunes,
                            meleeWeapons: [ID.zamorakStaff, ID.staffFire, ID.staffAir],
                            lastCastAt: lastCast,
                            nowTick: q.T(),
                        });
                        if (act === 'cast' || act === 'melee') {
                            lastCast = q.T();
                            lastNpcIdx = n.index;
                        }
                    }
                    await waitTicks(q.s, 1);
                }
                if (!done()) throw new Error(`Mage Arena ${label} did not finish`);
            };

            await pullArdyLever();
            await q.walk('to wildy web 1', [{ x: 3158, z: 3950, tol: 1 }]);
            await slashWebThrough('ma web 1 in', 3158, 3951, 3158, 3952, () => z() >= 3952);
            await q.walk('to mage bank hut', [{ x: 3129, z: 3957, tol: 2 }, { x: 3111, z: 3955, tol: 2 }, { x: 3096, z: 3957, tol: 1 }]);
            await slashWebThrough('ma web 2 in', 3095, 3957, 3094, 3957, () => x() <= 3094);
            await slashWebThrough('ma web 3 in', 3093, 3957, 3092, 3957, () => x() <= 3092);
            await q.climb('ma ladder down', () => q.locAt(LADDER_DOWN.x, LADDER_DOWN.z) ?? LADDER_DOWN, /climb-down/i, inCellar);
            const hasMaStaffAir = worn(ID.staffAir) || q.has(ID.staffAir);
            const hasMaStaffFire = worn(ID.staffFire) || q.has(ID.staffFire);
            if ((!hasMaStaffFire && q.cnt(ID.fire) < 250) || (!hasMaStaffAir && q.cnt(ID.air) < 250)) {
                await q.walk('to lundail ma cellar', [{ x: 2536, z: 4719, tol: 2 }]);
                await buyShopResilient(q, /^lundail$/i, [
                    ...(!hasMaStaffFire ? [{ id: ID.fire, wantTotal: 350, stackable: true }] : []),
                    ...(!hasMaStaffAir ? [{ id: ID.air, wantTotal: 300, stackable: true }] : []),
                    { id: ID.chaos, wantTotal: 80, stackable: true },
                ]);
            }

            // Kolodion
            await setPfMagic(true);
            try {
                await q.talk('kolodion', /^kolodion$/i, [/can i fight here/i, /yes indeedy/i, /ok, let's fight/i], () => inArena() && !q.dialogOpen(), { x: 2541, z: 4715 }, 120);
                await maFight('kolodion', () => (q.st()?.nearbyNpcs ?? []).find((n: any) => [907, 908, 909, 910, 911].includes(n.id)), componentId('magic:fire_blast'), inCellar, 1500);
                await closeDlg();
            } finally {
                await setPfMagic(false).catch(() => {});
            }

            // Pool -> Statue (Zamorak cape) -> Guardian (Zamorak staff) -> Pool back
            await q.step('pool in', () => q.opLoc(POOL_CELLAR, 1), () => q.near(2509, 4689, 5), 10, 4);
            await closeDlg();
            await q.walk('to zamo statue', [{ x: 2516, z: 4720, tol: 2 }]);
            for (let i = 0; i < 4 && !ground(ID.zamorakCape) && !q.has(ID.zamorakCape); i++) {
                await q.guard('pray statue');
                await q.opLoc(q.locAt(ZAMO_STATUE.x, ZAMO_STATUE.z) ?? ZAMO_STATUE, 1);
                await q.converse([], () => !!ground(ID.zamorakCape) || q.has(ID.zamorakCape), 25);
            }
            if (!ground(ID.zamorakCape) && !q.has(ID.zamorakCape)) throw new Error('Zamorak statue did not drop cape');
            await closeDlg();
            if (!q.has(ID.zamorakCape)) await pickup('zamo cape', ID.zamorakCape);
            await wear(ID.zamorakCape);
            await q.walk('to guardian', [{ x: 2508, z: 4695, tol: 2 }]);
            await q.talk('guardian', /^chamber guardian$/i, [], () => q.has(ID.zamorakStaff), { x: 2508, z: 4696 }, 60);
            await wear(ID.zamorakStaff);
            for (let i = 0; i < 4 && !q.near(2542, 4718, 5); i++) {
                await q.guard('pool out');
                await q.opLoc(POOL_CHAMBER, 1);
                await q.converse([], () => q.near(2542, 4718, 5), 25);
            }
            if (!q.near(2542, 4718, 5)) throw new Error('pool out failed');
            await closeDlg();

            // 100 casts of Flames of Zamorak in arena
            await q.walk('to ma ladder up', [{ x: LADDER_UP.x - 1, z: LADDER_UP.z, tol: 1 }]);
            await q.climb('ma ladder up', () => q.locAt(LADDER_UP.x, LADDER_UP.z) ?? LADDER_UP, /climb-up/i, () => !inCellar());
            await slashWebThrough('ma web 3 arena', 3093, 3957, 3094, 3957, () => x() >= 3094);
            await slashWebThrough('ma web 2 arena', 3095, 3957, 3096, 3957, () => x() >= 3096);
            await q.dash('to ma portal', PORTAL.x, PORTAL.z + 1, 0, 40);
            await setPfMagic(true);
            try {
                await q.step('portal in', () => q.opLoc(PORTAL, 1), inArena, 8, 4);
                await q.dash('into arena', 3105, 3946, 1, 30);
                let mage = -1;
                const unlocked = () => q.msgCount(/can now cast.*flames of zamorak outside/i) > 0 || q.sawText(/may now use this spell outside/i);
                await maFight('100 flames', (busy) => {
                    const st = q.st();
                    const selfSlot = resolveSelfSlot(st, q.s?.client);
                    const all = (st?.nearbyNpcs ?? [])
                        .filter((n: any) => [912, 913, 914].includes(n.id) && n.hp !== 0 && !busy.has(n.index))
                        .sort((a: any, b: any) => a.distance - b.distance);
                    const free = all.filter((m: any) => !isNpcTargetingOtherPlayer(st, m, selfSlot));
                    const pool = free.length > 0 ? free : all;
                    const n = pool.find((m: any) => isNpcTargetingMe(st, m, selfSlot) && m.distance <= 10)
                        ?? pool.find((m: any) => m.index === mage && m.distance <= 10)
                        ?? pool[0];
                    mage = n?.index ?? -1;
                    return n;
                }, componentId('magic:flames_of_zamorak'), unlocked, 1200, { x: 3105, z: 3934 });
                await closeDlg();
                await q.dash('to portal inside', PORTAL.x, PORTAL.z, 0, 40);
                await q.step('portal out', () => q.opLoc(PORTAL, 1), () => !inArena(), 8, 4);
            } finally {
                await setPfMagic(false).catch(() => {});
            }
            await q.walk('to web 1 out', [{ x: 3111, z: 3955, tol: 2 }, { x: 3129, z: 3957, tol: 2 }, { x: 3158, z: 3952, tol: 1 }]);
            await slashWebThrough('ma web 1 out', 3158, 3951, 3158, 3950, () => z() <= 3950);
            await q.walk('to wildoutlever', [{ x: 3154, z: 3924, tol: 1 }]);
            await q.step('pull wildoutlever', () => q.opLoc(q.locAt(3153, 3923) ?? { id: 1815, x: 3153, z: 3923 }, 1), () => z() < 3500, 10, 4);
        }
        }

        // =========================================================================
        // STEP 8: Entrana Trip #2 (Fire Feather) + Hero's Co-op Sync Gate #2 (106 QP)
        // =========================================================================
        console.log(`[S8] Step 8: Entrana Trip #2 + Hero's Co-op Sync Gate #2 t=${q.T()}`);
        if (q.near(2724, 3493, 55)) {
            await q.walk('to seers bank s8', [{ x: 2724, z: 3493, tol: 2 }]);
        } else {
            if (!q.near(2655, 3283, 60)) await tele('ardy tele bank s8', 'magic:ardougne_teleport', 2661, 3301);
            await q.walk('to ardy bank s8', [{ x: 2655, z: 3283, tol: 2 }]);
        }
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set());
        await closeBankChecked(q);
        await unwearAll();
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set());
        const needFeatherS8 = bankTotal(ID.fireFeather) === 0;
        if (needFeatherS8) {
            await safeWithdraw([
                ...(bankTotal(ID.coins) > 0 ? [{ id: ID.coins, amount: Math.min(60000, bankTotal(ID.coins)) }] : []),
                { id: ID.iceGloves, amount: 1 },
                { id: ID.air, amount: Math.min(250, bankTotal(ID.air)) },
                { id: ID.fire, amount: Math.min(250, bankTotal(ID.fire)) },
                { id: ID.death, amount: Math.min(50, bankTotal(ID.death)) },
                { id: ID.law, amount: Math.min(10, bankTotal(ID.law)) },
                { id: ID.water, amount: Math.min(15, bankTotal(ID.water)) },
                ...foodPlan(6, true),
            ]);
            await closeBankChecked(q);
            await wear(ID.iceGloves);

            // Entrana Trip #2: Firebird -> Fire feather
            await tele('fally tele entrana 2', 'magic:falador_teleport', 2965, 3378);
            await q.walk('to entrana monks 2', [{ x: 3046, z: 3236, tol: 2 }]);
            await sail('to entrana 2', /^monk of entrana$/i, [/yes, okay, i'm ready to go/i], { x: 3046, z: 3235 }, { x: 2834, z: 3331 });
            await q.walk('to firebird', [{ x: 2847, z: 3386, tol: 4 }]);
            {
                const BLAST = componentId('magic:fire_blast');
                const hasFbBlast = () => q.cnt(ID.death) >= 1 && q.cnt(ID.air) >= 4 && q.cnt(ID.fire) >= 5;
                const fbXp = () => q.xp('Magic') + q.xp('Attack') + q.xp('Strength');
                let lastCast = -99, xp0 = fbXp(), xpAt = q.T();
                for (let t = 0; t < 600 && !ground(ID.fireFeather) && !q.has(ID.fireFeather); t++) {
                    await q.guard('firebird');
                    lootGuard.observe(q.st(), q.T());
                    if (fbXp() !== xp0) { xp0 = fbXp(); xpAt = q.T(); }
                    const fb = (q.st()?.nearbyNpcs ?? []).find((n: any) => n.id === 139 || /^entrana fire\s*bird$/i.test(n.name ?? ''));
                    if (!fb) { if (t % 10 === 0) await q.walk('fb anchor', [{ x: 2847, z: 3386, tol: 3 }]); xpAt = q.T(); }
                    else if (q.T() - xpAt >= 40) { await q.walk('fb reset', [{ x: 2834, z: 3338, tol: 2 }]); await q.walk('fb back', [{ x: 2847, z: 3386, tol: 3 }]); xpAt = q.T(); }
                    else if (q.T() - lastCast >= 5) {
                        lootGuard.noteAttacked(q.st(), fb, q.T());
                        lastCast = q.T();
                        if (hasFbBlast()) await q.s.direct({ type: 'spellOnNpc', npcIndex: fb.index, spellComponent: BLAST, reason: 'SDK' });
                        else await q.attack(fb);
                    }
                    await waitTicks(q.s, 1);
                }
                if (!q.has(ID.fireFeather)) await pickup('pickup fire feather', ID.fireFeather);
            }
            await q.walk('to entrana monk leave 2', [{ x: 2835, z: 3336, tol: 3 }]);
            await sail('leave entrana 2', /^monk of entrana$/i, [/yes,? i'm ready to go/i], { x: 2835, z: 3336 }, { x: 3048, z: 3231 });
        } else {
            await safeWithdraw([
                ...(bankTotal(ID.coins) > 0 ? [{ id: ID.coins, amount: Math.min(60000, bankTotal(ID.coins)) }] : []),
                ...(bankTotal(ID.air) > 0 ? [{ id: ID.air, amount: Math.min(80, bankTotal(ID.air)) }] : []),
                ...(bankTotal(ID.fire) > 0 ? [{ id: ID.fire, amount: Math.min(30, bankTotal(ID.fire)) }] : []),
                ...(bankTotal(ID.law) > 0 ? [{ id: ID.law, amount: Math.min(12, bankTotal(ID.law)) }] : []),
                ...(bankTotal(ID.water) > 0 ? [{ id: ID.water, amount: Math.min(20, bankTotal(ID.water)) }] : []),
                ...(bankTotal(ID.blackHelm) > 0 ? [{ id: ID.blackHelm, amount: 1 }] : []),
                ...(bankTotal(ID.blackLegs) > 0 ? [{ id: ID.blackLegs, amount: 1 }] : []),
                ...(bankTotal(ID.blackBody) > 0 ? [{ id: ID.blackBody, amount: 1 }] : []),
                ...(bankTotal(ID.idPapers) > 0 ? [{ id: ID.idPapers, amount: 1 }] : []),
                ...(bankTotal(ID.fireFeather) > 0 ? [{ id: ID.fireFeather, amount: 1 }] : []),
                ...(bankTotal(ID.eel) > 0 ? [{ id: ID.eel, amount: 1 }] : []),
            ]);
            await closeBankChecked(q);
        }

        // Varrock: Katrine (start Black Arm Hero's side) + Black Full Helm (Valaine), Platelegs (Valaine/Louie), Platebody (Horvik/Zenesha)
        if (!q.near(3213, 3424, 55)) await tele('varrock tele hero gear', 'magic:varrock_teleport', 3213, 3424);
        if (!(worn(ID.staffAir) || q.has(ID.staffAir)) && q.cnt(ID.air) < 50) {
            await runecraftRunePack(q, { air: 150 }, { reopenBank: false });
        }
        if (!q.has(ID.idPapers) && !q.has(ID.armband)) {
            await q.walk('to katrine east', [{ x: 3197, z: 3384, tol: 0 }]);
            await q.openDoor('katrine door 1', 3196, 3384);
            await q.dash('katrine room', 3191, 3384, 0, 10);
            await q.openDoor('katrine door 2', 3190, 3384);
            await q.talk('katrine hero 1', /^katrine$/i, [/rank of master thief/i], () => q.sawText(/four leafed clover/i) && !q.dialogOpen(), { x: 3190, z: 3384 }, 60);
        }

        const needDhideChaps = !q.has(ID.dhideChaps) && bankTotal(ID.dhideChaps) === 0;
        const needDhideVambs = !q.has(ID.dhideVambs) && bankTotal(ID.dhideVambs) === 0;
        const needRuneLegsCg = q.cnt(ID.coins) >= 120_000 && !q.has(ID.runePlatelegs) && bankTotal(ID.runePlatelegs) === 0;
        if (!q.has(ID.blackHelm) || !q.has(ID.blackLegs) || needDhideChaps || needDhideVambs || needRuneLegsCg) {
            await q.walk('to champions guild shop', [{ x: 3191, z: 3367, tol: 1 }]);
            await q.openDoor('cg door hero', 3191, 3363);
            await q.climb('cg stairs up', stairs(/climb-up/i, { x: 3190, z: 3356 }, 6), /climb-up/i, () => lvl() === 1);
            if (!q.has(ID.blackHelm)) {
                for (let waitPass = 0; waitPass < 75 && !q.has(ID.blackHelm); waitPass++) {
                    await buyShopResilient(q, /^valaine$/i, [
                        { nameOrRe: /black full helm/i, id: ID.blackHelm, wantTotal: 1, stackable: false },
                        ...(!q.has(ID.blackLegs) ? [{ nameOrRe: /black platelegs/i, id: ID.blackLegs, wantTotal: 1, stackable: false }] : []),
                    ]);
                    if (q.has(ID.blackHelm)) break;
                    if (q.st()?.shop?.isOpen) await q.s.bot.closeShop().catch(() => {});
                    if (waitPass % 8 === 0) console.log(`WAIT_VALAINE_HELM attempt=${waitPass} t=${q.T()}`);
                    for (let wt = 0; wt < 15 && !q.has(ID.blackHelm); wt++) {
                        await q.guard('wait valaine black full helm');
                        await waitTicks(q.s, 1);
                    }
                }
                if (!q.has(ID.blackHelm)) throw new Error('Valaine did not restock Black full helm within wait window');
            }
            if (!q.has(ID.blackLegs)) {
                await buyShopResilient(q, /^valaine$/i, [
                    { nameOrRe: /black platelegs/i, id: ID.blackLegs, wantTotal: 1, stackable: false },
                ]);
            }
            if (needDhideChaps || needDhideVambs) {
                await buyShopResilient(q, /^scavvo$/i, [
                    ...(needDhideChaps ? [{ nameOrRe: /dragonhide chaps/i, id: ID.dhideChaps, wantTotal: 1, stackable: false }] : []),
                    ...(needDhideVambs ? [{ nameOrRe: /dragon vambraces/i, id: ID.dhideVambs, wantTotal: 1, stackable: false }] : []),
                ]);
            }
            if (needRuneLegsCg) {
                await buyShopResilient(q, /^scavvo$|^valaine$|rune/i, [
                    { nameOrRe: /rune platelegs/i, id: ID.runePlatelegs, wantTotal: 1, stackable: false },
                ]);
            }
            await q.climb('cg stairs down', stairs(/climb-down/i, { x: 3190, z: 3356 }, 6), /climb-down/i, () => lvl() === 0);
            await q.openDoor('cg door out', 3191, 3363);
        }

        if (!q.has(ID.blackBody)) {
            await q.walk('to horvik black body', [{ x: 3229, z: 3438, tol: 2 }]);
            await buyAcrossShopsFallback(
                q,
                [
                    { npc: /^horvik$/i },
                    {
                        npc: /^zenesha$/i,
                        walkTo: () => tele('ardy tele zenesha', 'magic:ardougne_teleport', 2661, 3301).then(() => q.walk('to zenesha', [{ x: 2645, z: 3304, tol: 2 }])),
                    },
                ],
                [{ nameOrRe: /black platebody/i, id: ID.blackBody, wantTotal: 1, stackable: false }],
            );
        }

        // Withdraw Lava eel + Fire feather + Games necklace + 3x food at Varrock West Bank (avoids extra Ardy Bank detour -> -80-120t)
        if (q.near(3229, 3438, 60)) {
            await q.walk('to varrock west bank hero final', [{ x: 3185, z: 3436, tol: 2 }]);
        } else {
            await q.walk('to ardy bank hero final', [{ x: 2655, z: 3283, tol: 2 }]);
        }
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([ID.coins, ID.blackHelm, ID.blackBody, ID.blackLegs, ID.idPapers, ID.fireFeather, ID.eel, ID.law, ID.water, ID.air]));
        await withdrawIds(q, [
            ...(!q.has(ID.eel) ? [{ id: ID.eel, amount: 1 }] : []),
            ...(!q.has(ID.fireFeather) ? [{ id: ID.fireFeather, amount: 1 }] : []),
            ...foodPlan(3, false),
        ]);
        if (!q.has(ID.fireFeather)) throw new Error('Missing Fire feather before Hero final turn-in');
        if (!q.has(ID.eel)) throw new Error('Missing Lava eel before Hero final turn-in');
        if (!q.has(ID.blackHelm) || !q.has(ID.blackBody) || !q.has(ID.blackLegs)) throw new Error('Missing Black armour set before Hero mansion');
        if (!(await withdrawFirstAvailable(ID.gamesNeck))) throw new Error('Missing Games necklace for Hero final turn-in');
        await closeBankChecked(q);
        if (!q.near(2679, 3275, 100)) {
            await tele('ardy tele hero meet', 'magic:ardougne_teleport', 2661, 3301);
        }

        // Launch live Phoenix Alt (Mightyrod) for Hero's Co-op Sync Gate #2!
        qAlt = await ctx.openQuest({
            name: ALT_NAME,
            cap: 15000,
            eatAt: 35,
            food: [ID.lobster, ID.swordfish, ID.cake, ID.shark],
            lumbridgeOk: true,
            burst: true,
            stop: () => productionStopRequested(MAIN_NAME),
            others: () => [q.s],
        });
        const p = qAlt;

        const LOC = {
            cellar: { id: 1754, x: 3244, z: 3383 },
            kitchen: { id: 2628, x: 2788, z: 3189 },
            panel: { id: 2629, x: 2787, z: 3190 },
            side: { id: 2622, x: 2781, z: 3197 },
            grubor: { id: 2626, x: 2811, z: 3170 },
            garv: { id: 2627, x: 2774, z: 3187 },
            cabinet: { id: 2635, x: 2775, z: 3196 },
            treasure: { id: 2621, x: 2764, z: 3197 },
            chest: { id: 2632, x: 2766, z: 3199 },
        };
        for (const d of [LOC.kitchen, LOC.panel, LOC.side, LOC.grubor, LOC.garv, LOC.treasure]) {
            q.blockDoor(0, d.x, d.z);
            p.blockDoor(0, d.x, d.z);
        }
        const flags = new Set<string>();
        const doorFrom = async (bot: QuestCtx, door: { id: number; x: number; z: number }, stand: { x: number; z: number }, through: () => boolean, label: string, key?: number) => {
            for (let k = 0; k < 5 && !through(); k++) {
                await bot.guard(label);
                if (bot.dialogOpen()) await bot.converse([], () => !bot.dialogOpen(), 12);
                if (bot.cheb(stand.x, stand.z) > 1) await bot.walk(`${label} walk`, [{ ...stand, tol: 0 }]);
                if (bot.pos()?.worldX !== stand.x || bot.pos()?.worldZ !== stand.z) await bot.dash(`${label} stand`, stand.x, stand.z, 0, 25);
                const live = bot.findLoc(l => l.x === door.x && l.z === door.z && l.id === door.id) ?? door;
                if (key !== undefined) await bot.useOnLoc(key, live);
                else await bot.opLoc(live, 1);
                await bot.waitUntil(() => through() || bot.dialogOpen(), 6);
                if (bot.dialogOpen() && !through()) return;
            }
            if (!through()) throw new Error(`${label} failed`);
        };
        const pBankCount = (id: number) => (p.st()?.bank?.items ?? []).filter((b: any) => b.id === id).reduce((a: number, b: any) => a + (b.count ?? 0), 0);
        const pTele = async (label: string, comp: string, tx: number, tz: number) => {
            if (p.dialogOpen()) await p.converse([], () => !p.dialogOpen(), 10);
            await safeTeleWithStaff(p, label, comp, tx, tz);
        };

        // Finish deferred Shield of Arrav handoff on Phoenix Alt (Mightyrod) before Hero's Quest if needed.
        if (questStateOf(p, 'Shield of Arrav') !== 'complete') {
            const ARRAV_CERT = 769;
            if (!p.has(ARRAV_CERT)) {
                await q.walk('to ardy bank arrav cert', [{ x: 2655, z: 3283, tol: 2 }]);
                await openBankChecked(q);
                const extraWithdraw: Array<{ id: number; amount: number }> = [];
                if (!q.has(ARRAV_CERT)) extraWithdraw.push({ id: ARRAV_CERT, amount: 1 });
                if (q.cnt(ID.law) < 2 && bankTotal(ID.law) > 0) extraWithdraw.push({ id: ID.law, amount: Math.min(2, bankTotal(ID.law)) });
                if (q.cnt(ID.air) < 5 && bankTotal(ID.air) > 0) extraWithdraw.push({ id: ID.air, amount: Math.min(5, bankTotal(ID.air)) });
                if (q.cnt(ID.fire) < 1 && bankTotal(ID.fire) > 0) extraWithdraw.push({ id: ID.fire, amount: 1 });
                if (q.cnt(ID.water) < 2 && bankTotal(ID.water) > 0) extraWithdraw.push({ id: ID.water, amount: Math.min(2, bankTotal(ID.water)) });
                if (extraWithdraw.length > 0) await withdrawIds(q, extraWithdraw);
                await closeBankChecked(q);

                await Promise.all([
                    (async () => {
                        await tele('varrock tele arrav cert', 'magic:varrock_teleport', 3213, 3424).catch(async () => {
                            await q.walk('walk varrock for arrav cert', [{ x: 3212, z: 3468, tol: 2 }]);
                        });
                        await q.walk('palace front arrav cert', [{ x: 3212, z: 3468, tol: 1 }]);
                        await q.openDoor('palace front arrav cert', 3212, 3470);
                        await q.openDoor('roald door arrav cert', 3219, 3472);
                        await q.walk('to roald arrav cert', [{ x: 3222, z: 3475, tol: 1 }]);
                    })(),
                    (async () => {
                        if ((p.pos()?.worldZ ?? 0) > 6400) {
                            await safeTeleWithStaff(p, 'alt tele out arrav', 'magic:varrock_teleport', 3213, 3424, {
                                onFallbackWalk: async () => {
                                    await p.walk('alt tav ladder arrav', [{ x: 2884, z: 9798, tol: 2 }]);
                                    await p.climb('alt tav up arrav', () => p.locAt(2884, 9797, /ladder/i) ?? { id: 1755, x: 2884, z: 9797 }, /climb-up/i, () => (p.pos()?.worldZ ?? 9999) < 6400);
                                },
                            });
                        }
                        if (p.inv().length >= 28) {
                            await p.walk('alt varrock bank slot arrav', [{ x: 3185, z: 3436, tol: 2 }]);
                            await openBankChecked(p);
                            const dep = p.inv()[0];
                            if (dep) await p.s.bot.depositItem(dep, 1);
                            await closeBankChecked(p);
                        }
                        await p.walk('alt palace front arrav', [{ x: 3212, z: 3468, tol: 1 }]);
                        await p.openDoor('alt palace front arrav', 3212, 3470);
                        await p.openDoor('alt roald door arrav', 3219, 3472);
                        await p.walk('alt to king arrav', [{ x: 3222, z: 3475, tol: 1 }]);
                    })(),
                ]);

                const serveCert = p.s.bot.serveTrades({ from: new RegExp(`^${MAIN_NAME}$`, 'i'), maxTrades: 1, timeout: 120_000 });
                await q.waitUntil(() => (q.st()?.nearbyPlayers ?? []).some((n: any) => n.name.toLowerCase() === ALT_NAME.toLowerCase()), 100);
                await q.s.bot.trade(new RegExp(`^${ALT_NAME}$`, 'i'), { give: [{ item: /^certificate$/i, amount: 1 }], timeout: 60_000 });
                await serveCert;
                if (!p.has(ARRAV_CERT)) throw new Error('Alt missing certificate before Hero pre-check');
            }
            if (p.cheb(3222, 3475) > 2) {
                await p.walk('alt palace front arrav 2', [{ x: 3212, z: 3468, tol: 1 }]);
                await p.openDoor('alt palace front arrav 2', 3212, 3470);
                await p.openDoor('alt roald door arrav 2', 3219, 3472);
                await p.walk('alt to king arrav 2', [{ x: 3222, z: 3475, tol: 1 }]);
            }
            await p.talk('alt king arrav final', /^king roald$/i, [], () => questStateOf(p, 'Shield of Arrav') === 'complete', { x: 3222, z: 3476 }, 60, true);
            await p.converse([], () => !p.dialogOpen(), 10);
            await tele('ardy tele back after arrav', 'magic:ardougne_teleport', 2661, 3301).catch(async () => {
                await q.walk('walk ardy after arrav', [{ x: 2683, z: 3275, tol: 2 }]);
            });
        }

        const altTask = (async () => {
            for (const req of ['Shield of Arrav', 'Lost City', "Merlin's Crystal", 'Dragon Slayer']) {
                if (questStateOf(p, req) !== 'complete') {
                    throw new Error(`Phoenix Alt ${ALT_NAME} missing prereq: ${req} (${questStateOf(p, req)})`);
                }
            }
            // Extract from underground if needed, then gear up at Varrock West Bank
            if ((p.pos()?.worldZ ?? 0) > 6400) {
                await safeTeleWithStaff(p, 'alt tele out', 'magic:varrock_teleport', 3213, 3424, {
                    onFallbackWalk: async () => {
                        await p.walk('alt tav ladder', [{ x: 2884, z: 9798, tol: 2 }]);
                        await p.climb('alt tav up', () => p.locAt(2884, 9797, /ladder/i) ?? { id: 1755, x: 2884, z: 9797 }, /climb-up/i, () => (p.pos()?.worldZ ?? 9999) < 6400);
                    },
                });
            }
            await p.walk('alt to varrock bank', [{ x: 3185, z: 3436, tol: 2 }]);
            await openBankChecked(p);
            const altEquipped = [...(p.st()?.equipment ?? [])];
            if (altEquipped.length > 0) {
                await batchProcess5PerTick(p, altEquipped, (eq: any) =>
                    p.s.direct({ type: 'useEquipmentItem', slot: eq.slot, optionIndex: 1, reason: 'SDK 5/t alt unequip' }));
            }
            await depositAllExceptIds(p, new Set([ID.coins]));
            const useWave = pBankCount(ID.death) < 30 && pBankCount(ID.blood) >= 30 && skillLvl(p, 'Magic') >= 75;
            const bankWithdrawList: Array<{ id: number; amount: number }> = [
                { id: ID.staffFire, amount: Math.min(1, pBankCount(ID.staffFire)) },
                { id: ID.air, amount: Math.min(200, pBankCount(ID.air)) },
                { id: ID.water, amount: Math.min(20, pBankCount(ID.water)) },
                { id: ID.earth, amount: Math.min(20, pBankCount(ID.earth)) },
                { id: ID.law, amount: Math.min(15, pBankCount(ID.law)) },
                { id: ID.coins, amount: Math.max(p.cnt(ID.coins), Math.min(300, pBankCount(ID.coins) + p.cnt(ID.coins))) },
                { id: ID.shark, amount: Math.min(6, pBankCount(ID.shark)) },
            ];
            if (useWave) {
                bankWithdrawList.push({ id: ID.blood, amount: Math.min(60, pBankCount(ID.blood)) });
            } else {
                bankWithdrawList.push({ id: ID.death, amount: Math.min(50, pBankCount(ID.death)) });
                if (pBankCount(ID.staffFire) < 1) bankWithdrawList.push({ id: ID.fire, amount: Math.min(200, pBankCount(ID.fire)) });
            }
            if (pBankCount(ID.shortbow) >= 1) bankWithdrawList.push({ id: ID.shortbow, amount: 1 });
            if (pBankCount(ID.ironArrow) >= 10) bankWithdrawList.push({ id: ID.ironArrow, amount: Math.min(100, pBankCount(ID.ironArrow)) });
            await withdrawIds(p, bankWithdrawList.filter(i => i.amount > 0));
            await closeBankChecked(p);
            if (p.has(ID.staffFire)) await equipById(p, ID.staffFire);

            // 1. Start Hero's Quest at Achietties if not started
            if (questStateOf(p, "Hero's Quest") === 'not started') {
                await pTele('alt fally tele', 'magic:falador_teleport', 2965, 3378);
                await p.walk('alt achietties', [{ x: 2904, z: 3510, tol: 2 }]);
                await p.talk('alt achietties start', /^achietties$/i, [/i'm a hero, may i apply/i, /start looking for all those/i], () => p.sawText(/good luck with that/i) && !p.dialogOpen(), { x: 2903, z: 3510 }, 60);
            }

            // 2. Straven in Phoenix HQ (3246,9780)
            await pTele('alt varrock tele', 'magic:varrock_teleport', 3213, 3424);
            await p.walk('alt straven cellar', [{ x: 3244, z: 3382, tol: 1 }]);
            await p.climb('alt straven down', () => p.locAt(LOC.cellar.x, LOC.cellar.z) ?? LOC.cellar, /climb-down/i, () => (p.pos()?.worldZ ?? 0) > 6400);
            await p.talk('alt straven', /^straven$/i, [], () => p.sawText(/secret word 'gherkin'/i) && !p.dialogOpen(), { x: 3246, z: 9780 }, 60);
            await p.climb('alt straven up', () => p.locAt(3244, 9783, /ladder/i) ?? { id: 2405, x: 3244, z: 9783 }, /climb-up/i, () => (p.pos()?.worldZ ?? 9999) < 6400);

            // 3. Brimhaven -> Alfonse -> Kitchen -> Charlie -> Meet IrnBru outside Garv's door (2774,3185) for misc_key
            await pTele('alt ardy tele', 'magic:ardougne_teleport', 2661, 3301);
            await p.walk('alt barnaby', [{ x: 2679, z: 3275, tol: 2 }]);
            await p.talk('alt barnaby sail', /^captain barnaby$/i, [/^yes please/i], () => p.lvl() === 1 && p.near(2775, 3234, 8), { x: 2679, z: 3275 }, 40, true);
            for (let i = 0; i < 8 && p.lvl() !== 0; i++) {
                const plank = p.findLoc(l => /^gangplank$/i.test(l.name));
                if (plank) await p.opLoc(plank, p.opIndex(plank, /cross/i));
                await p.waitUntil(() => p.lvl() === 0, 10);
            }

            await p.walk('alt to alfonse', [{ x: 2793, z: 3187, tol: 2 }]);
            await p.talk('alt alfonse', /^alfonse/i, [/sell gherkins/i], () => p.sawText(/alfonse winks at you/i) && !p.dialogOpen(), { x: 2793, z: 3188 }, 40);
            const inKitchen = () => (p.pos()?.worldZ ?? 0) >= 3190 && (p.pos()?.worldX ?? 0) >= 2787 && (p.pos()?.worldX ?? 9999) <= 2799;
            await doorFrom(p, LOC.kitchen, { x: 2788, z: 3189 }, inKitchen, 'alt kitchen in');
            await p.talk('alt charlie', /^charlie/i, [/looking for a gherkin/i, /steal scarface pete's candlesticks/i], () => p.sawText(/quicker we get that loot/i) && !p.dialogOpen(), { x: 2790, z: 3191 }, 60);
            await doorFrom(p, LOC.kitchen, { x: 2788, z: 3190 }, () => (p.pos()?.worldZ ?? 9999) <= 3189, 'alt kitchen out');

            // Meet outside Garv's door (2774,3185) and receive misc_key from Main!
            await p.walk('alt meet misc_key', [{ x: 2774, z: 3185, tol: 1 }]);
            flags.add('p-at-meet');
            for (let k = 0; k < 5 && !p.has(ID.miscKey); k++) {
                await p.s.bot.serveTrades({ from: new RegExp(`^${MAIN_NAME}$`, 'i'), maxTrades: 1, timeout: 60_000 });
            }
            if (!p.has(ID.miscKey)) throw new Error('Phoenix Alt never received misc_key from Main');

            // Enter kitchen -> panel -> unlock side door with misc_key -> arrow slit (2780,3198)
            await p.walk('alt back kitchen', [{ x: 2788, z: 3188, tol: 1 }]);
            await doorFrom(p, LOC.kitchen, { x: 2788, z: 3189 }, inKitchen, 'alt kitchen in 2');
            await doorFrom(p, LOC.panel, { x: 2787, z: 3190 }, () => (p.pos()?.worldX ?? 9999) <= 2786 && (p.pos()?.worldZ ?? 0) >= 3188 && (p.pos()?.worldZ ?? 9999) <= 3199, 'alt panel');
            await doorFrom(p, LOC.side, { x: 2781, z: 3196 }, () => (p.pos()?.worldZ ?? 0) >= 3197, 'alt side door', ID.miscKey);
            await p.dash('alt arrow slit', 2780, 3198, 0, 10);
            flags.add('p-ready');
            await p.waitUntil(() => flags.has('b-cabinet'), 1200);
            const SPELL = componentId(useWave ? 'magic:fire_wave' : 'magic:fire_blast');
            let last = -100;
            let altOutOfRunes = false;
            const altRunes0 = p.msgCount(/do not have enough/i);
            const gripDead = () => flags.has('grip-dead') || (!(p.st()?.nearbyNpcs ?? []).some((n: any) => n.id === 792) && (p.st()?.groundItems ?? []).some((g: any) => g.id === ID.gripKeys));
            for (let t = 0; t < 600 && !gripDead(); t++) {
                await p.guard('alt grip');
                if (p.msgCount(/do not have enough/i) > altRunes0) altOutOfRunes = true;
                if (p.pos()?.worldX !== 2780 || p.pos()?.worldZ !== 3198) await p.dash('alt slit', 2780, 3198, 0, 6);
                const g = (p.st()?.nearbyNpcs ?? []).find((n: any) => n.id === 792);
                if (g && g.z === 3198 && g.x >= 2774 && g.x <= 2779) {
                    const act = await combatCastOrMelee(p, g, {
                        spellComp: altOutOfRunes ? undefined : SPELL,
                        hasRunes: () => !altOutOfRunes,
                        meleeWeapons: [ID.staffFire],
                        rangedBows: [ID.shortbow],
                        rangedArrows: [ID.ironArrow, ID.bronzeArrow],
                        lastCastAt: last,
                        nowTick: p.T(),
                    });
                    if (act !== 'wait') last = p.T();
                }
                await waitTicks(p.s, 1);
            }
            flags.add('grip-dead');
        })();

        // Main sails to Brimhaven -> Grubor -> Trobert -> Garv -> Grip (gets misc_key) -> trades misc_key to Alt outside Garv's door -> Cabinet -> Candlesticks
        await q.walk('to barnaby hero', [{ x: 2679, z: 3276, tol: 2 }]);
        await sail('barnaby hero', /^captain barnaby$/i, [/^yes please/i], { x: 2679, z: 3275 }, { x: 2775, z: 3234 });

        if (!q.has(ID.idPapers)) {
            const inHq = () => (x() >= 2811 && x() <= 2815 && z() >= 3167 && z() <= 3178) || (x() >= 2805 && x() <= 2810 && z() >= 3171 && z() <= 3178);
            await q.walk('to grubor door', [{ x: 2810, z: 3170, tol: 0 }]);
            for (let k = 0; k < 6 && !inHq(); k++) {
                await q.opLoc(q.locAt(LOC.grubor.x, LOC.grubor.z) ?? LOC.grubor, 1);
                await q.waitUntil(() => inHq() || q.dialogOpen(), 8);
                if (q.dialogOpen()) await q.converse([/four leaved clover/i], () => !q.dialogOpen(), 30);
            }
            await q.talk('trobert', /^trobert$/i, [/scarface pete's candlesticks/i, /i volunteer/i], () => q.has(ID.idPapers) && !q.dialogOpen(), { x: 2806, z: 3174 }, 60);
            await q.walk('grubor inside', [{ x: 2811, z: 3170, tol: 0 }]);
            await doorFrom(q, LOC.grubor, { x: 2811, z: 3170 }, () => !inHq(), 'grubor out');
        }

        await wear(ID.blackHelm);
        await wear(ID.blackBody);
        await wear(ID.blackLegs);
        const inMansion = () => z() >= 3188 && x() >= 2759 && x() <= 2781;
        await q.walk('to garv', [{ x: 2776, z: 3185, tol: 2 }]);
        await q.talk('garv', /^garv$/i, [], () => q.sawText(/grip will want to talk to you/i) && !q.dialogOpen(), { x: 2776, z: 3186 }, 40);
        await doorFrom(q, LOC.garv, { x: 2774, z: 3187 }, inMansion, 'garv door in');
        await q.talk('grip', /^grip$/i, [/anything i can do now/i, /what do my duties involve/i], () => q.has(ID.miscKey) && !q.dialogOpen(), { x: 2774, z: 3192 }, 60);

        // Step back out Garv's door (2774,3187 -> 2774,3185) and trade misc_key to Mightyrod, then re-enter Garv's door!
        await doorFrom(q, LOC.garv, { x: 2774, z: 3188 }, () => !inMansion(), 'garv door out handoff');
        await q.walk('to meet alt', [{ x: 2774, z: 3185, tol: 1 }]);
        await q.waitUntil(() => flags.has('p-at-meet'), 1500);
        for (let k = 0; k < 5 && q.has(ID.miscKey); k++) {
            await q.s.bot.trade(new RegExp(`^${ALT_NAME}$`, 'i'), { give: [{ item: /^miscellaneous key$/i, amount: 1 }], timeout: 60_000 });
        }
        if (q.has(ID.miscKey)) throw new Error('Main failed to hand misc_key to Phoenix Alt');
        await doorFrom(q, LOC.garv, { x: 2774, z: 3187 }, inMansion, 'garv door re-enter');

        await q.waitUntil(() => flags.has('p-ready'), 1200);
        const stand = { x: 2775, z: 3197 };
        for (let k = 0; k < 8 && !flags.has('grip-dead'); k++) {
            await q.guard('cabinet');
            if (!q.near(stand.x, stand.z, 0)) await q.walk('to cabinet', [{ ...stand, tol: 0 }]);
            await q.waitUntil(() => (q.st()?.nearbyNpcs ?? []).some((n: any) => n.id === 799 && Math.max(Math.abs(n.x - stand.x), Math.abs(n.z - stand.z)) <= 3), 60);
            const cb = q.findLoc(l => l.x === LOC.cabinet.x && l.z === LOC.cabinet.z && [2635, 2636].includes(l.id)) ?? LOC.cabinet;
            await q.opLoc(cb, 1);
            await q.waitUntil(() => q.dialogOpen(), 12);
            if (q.dialogOpen()) await q.converse([/won't notice me/i], () => !q.dialogOpen(), 20);
            flags.add('b-cabinet');
            await q.waitUntil(() => flags.has('grip-dead') || !!ground(ID.gripKeys), 40);
            if (ground(ID.gripKeys)) flags.add('grip-dead');
        }
        await altTask;
        await ctx.settle([p.s], true, 'alt hero grip done').catch(() => {});
        qAlt = undefined;
        await q.waitUntil(() => !!ground(ID.gripKeys), 10);
        await pickup('pickup grip keys', ID.gripKeys);

        await q.walk('to treasure door', [{ x: 2763, z: 3197, tol: 0 }]);
        await doorFrom(q, LOC.treasure, { x: 2763, z: 3197 }, () => x() >= 2764 && x() <= 2772 && z() >= 3196, 'treasure door', ID.gripKeys);
        for (let k = 0; k < 8 && q.cnt(ID.candlestick) < 2; k++) {
            const c = q.findLoc(l => l.x === LOC.chest.x && l.z === LOC.chest.z && [2632, 2633].includes(l.id)) ?? LOC.chest;
            await q.opLoc(c, 1);
            await q.waitUntil(() => q.cnt(ID.candlestick) >= 2 || q.dialogOpen() || (q.findLoc(l => l.x === LOC.chest.x && l.z === LOC.chest.z)?.id !== c.id), 14);
            if (q.dialogOpen()) await q.converse([], () => q.cnt(ID.candlestick) >= 2 && !q.dialogOpen(), 8);
        }

        // Varrock -> Katrine (Master thief armband) -> Games necklace -> Achietties -> 106 QP!
        await tele('varrock tele armband', 'magic:varrock_teleport', 3213, 3424);
        await q.walk('to katrine armband', [{ x: 3197, z: 3384, tol: 0 }]);
        await q.openDoor('katrine armband d1', 3196, 3384);
        await q.dash('katrine armband room', 3191, 3384, 0, 10);
        await q.openDoor('katrine armband d2', 3190, 3384);
        await q.talk('katrine armband', /^katrine$/i, [/i have a candlestick now/i], () => q.has(ID.armband) && !q.dialogOpen(), { x: 3190, z: 3384 }, 60);

        await rubGamesNecklaceToBurthorpe();
        await q.walk('to achietties end', [{ x: 2904, z: 3510, tol: 2 }]);
        await q.talk('achietties end', /^achietties$/i, [], () => questStateOf(q, "Hero's Quest") === 'complete', { x: 2903, z: 3510 }, 80);
        await closeDlg();

        // Post-Hero's BiS Acquisitions: Heroes' Guild Helemos (immediately if holding coins!) -> Edgeville Bank & Furnace (Power Amulet / Ring of Life / Oziach) -> Zanaris Jakut (DLong / DDagger)
        if (q.cnt(ID.coins) >= 50_000 && (bankTotal(ID.dragonBattleaxe) === 0 || bankTotal(ID.dragonMace) === 0)) {
            await q.walk('to heroes door immediate bis', [{ x: 2903, z: 3510, tol: 1 }]);
            const heroDoor0 = q.findLoc(l => /door/i.test(l.name ?? '') && l.x === 2902 && Math.abs(l.z - 3510) <= 1);
            if (heroDoor0) await q.opLoc(heroDoor0, 1);
            await q.waitUntil(() => x() <= 2901, 8);
            const hStairs0 = q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text)));
            if (hStairs0) {
                await q.climb('heroes stairs up 0', () => hStairs0, /climb-up/i, () => q.lvl() === 1);
                await q.walk('to helemos 0', [{ x: 2894, z: 3510, tol: 2 }]);
                await buyShopResilient(q, /^helemos$/i, [
                    ...(bankTotal(ID.dragonBattleaxe) === 0 && q.cnt(ID.coins) >= 200_000 ? [{ id: ID.dragonBattleaxe, wantTotal: 1, stackable: false }] : []),
                    ...(bankTotal(ID.dragonMace) === 0 && q.cnt(ID.coins) >= 50_000 ? [{ id: ID.dragonMace, wantTotal: 1, stackable: false }] : []),
                ]);
                const hDown0 = q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text)));
                if (hDown0) await q.climb('heroes stairs down 0', () => hDown0, /climb-down/i, () => q.lvl() === 0);
            }
        }
        await tele('varrock tele edgeville bis bank', 'magic:varrock_teleport', 3213, 3424);
        await q.walk('to edgeville bank bis', [{ x: 3094, z: 3491, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([ID.coins]));
        await unwearAll();
        await depositAllExceptIds(q, new Set([ID.coins]));
        const totalCoinsBis = bankTotal(ID.coins);
        const needDba = bankTotal(ID.dragonBattleaxe) === 0 && totalCoinsBis >= 200_000;
        const needDmace = bankTotal(ID.dragonMace) === 0 && totalCoinsBis >= 50_000;
        const needRunePlate = bankTotal(ID.runePlatebody) === 0 && totalCoinsBis >= 84_500;
        const needGreenBody = bankTotal(ID.dhideBody) === 0 && totalCoinsBis >= 10_140;
        const needDlong = bankTotal(ID.dragonLong) === 0 && totalCoinsBis >= 100_000;
        const needDdag = bankTotal(ID.dragonDagger) === 0 && totalCoinsBis >= 30_000;
        const needPowAmmy = bankTotal(ID.amuletPower) === 0 && skillLvl(q, 'Crafting') >= 70 && skillLvl(q, 'Magic') >= 57;
        const needRoL = bankTotal(ID.ringLife) === 0 && skillLvl(q, 'Crafting') >= 55 && skillLvl(q, 'Magic') >= 57;
        await withdrawIds(q, [
            ...(totalCoinsBis > q.cnt(ID.coins) ? [{ id: ID.coins, amount: totalCoinsBis }] : []),
            ...(bankTotal(ID.law) > 0 ? [{ id: ID.law, amount: Math.min(12, bankTotal(ID.law)) }] : []),
            ...(bankTotal(ID.air) > 0 ? [{ id: ID.air, amount: Math.min(80, bankTotal(ID.air)) }] : []),
            ...(bankTotal(ID.earth) > 0 ? [{ id: ID.earth, amount: Math.min(50, bankTotal(ID.earth)) }] : []),
            ...(bankTotal(ID.water) > 0 ? [{ id: ID.water, amount: Math.min(30, bankTotal(ID.water)) }] : []),
            ...(bankTotal(ID.fire) > 0 ? [{ id: ID.fire, amount: Math.min(30, bankTotal(ID.fire)) }] : []),
            ...(bankTotal(ID.cosmic) > 0 ? [{ id: ID.cosmic, amount: Math.min(4, bankTotal(ID.cosmic)) }] : []),
            ...((needDlong || needDdag) && bankTotal(ID.dramenStaff) > 0 ? [{ id: ID.dramenStaff, amount: 1 }] : []),
            ...((needDlong || needDdag || needPowAmmy || needRoL) && bankTotal(ID.diamond) > 0 ? [{ id: ID.diamond, amount: Math.min(3, bankTotal(ID.diamond)) }] : []),
            ...((needPowAmmy || needRoL) && bankTotal(ID.uncutDiamond) > 0 ? [{ id: ID.uncutDiamond, amount: Math.min(2, bankTotal(ID.uncutDiamond)) }] : []),
            ...((needPowAmmy || needRoL) && bankTotal(ID.goldBar) > 0 ? [{ id: ID.goldBar, amount: Math.min(2, bankTotal(ID.goldBar)) }] : []),
            ...((needPowAmmy || needRoL) && bankTotal(ID.amuletMould) > 0 ? [{ id: ID.amuletMould, amount: 1 }] : []),
            ...((needPowAmmy || needRoL) && bankTotal(ID.ringMould) > 0 ? [{ id: ID.ringMould, amount: 1 }] : []),
            ...((needPowAmmy || needRoL) && bankTotal(ID.chisel) > 0 ? [{ id: ID.chisel, amount: 1 }] : []),
            ...((needPowAmmy || needRoL) && bankTotal(ID.ballWool) > 0 ? [{ id: ID.ballWool, amount: 1 }] : []),
        ]);
        if (needDba || needDmace) await withdrawFirstAvailable(ID.gamesNeck).catch(() => null);
        await closeBankChecked(q);

        if (needRunePlate || needGreenBody || needPowAmmy || needRoL) {
            if (q.has(ID.chisel) && q.has(ID.uncutDiamond)) {
                while (q.has(ID.uncutDiamond)) {
                    const u0 = q.cnt(ID.uncutDiamond);
                    await q.useOnItem(ID.chisel, ID.uncutDiamond);
                    await q.waitUntil(() => q.cnt(ID.uncutDiamond) < u0, 6);
                }
            }
            if ((needPowAmmy || needRoL) && q.has(ID.goldBar) && q.has(ID.diamond)) {
                await q.walk('to edgeville furnace jewl', [{ x: 3108, z: 3499, tol: 2 }]);
                const eFurnace = () => q.findLoc(l => /furnace/i.test(l.name ?? '')) ?? { id: 11666, x: 3109, z: 3499 };
                if (needPowAmmy && q.has(ID.amuletMould) && q.has(ID.ballWool) && q.has(ID.goldBar) && q.has(ID.diamond)) {
                    await q.step('craft diamond amulet u', async () => {
                        await q.useOnLoc(ID.goldBar, eFurnace());
                        await waitTicks(q.s, 3);
                        return q.s.direct({ type: 'clickComponentWithOption', componentId: 4245, optionIndex: 1, slot: 4, reason: 'SDK' });
                    }, () => q.has(ID.diamondAmuletU), 12, 3);
                    if (q.has(ID.diamondAmuletU) && q.has(ID.ballWool)) {
                        await q.step('string diamond amulet', () => q.useOnItem(ID.ballWool, ID.diamondAmuletU), () => q.has(ID.diamondAmulet), 8, 3);
                    }
                    if (q.has(ID.diamondAmulet) && q.cnt(ID.cosmic) >= 1 && q.cnt(ID.earth) >= 10) {
                        await q.step('enchant amulet of power', () => {
                            const da = q.inv().find((i: any) => i.id === ID.diamondAmulet);
                            return da ? q.s.direct({ type: 'spellOnItem', slot: da.slot, spellComponent: componentId('magic:enchant_lvl4'), reason: 'SDK' }) : q.waitTicks(1);
                        }, () => q.has(ID.amuletPower), 10, 3);
                    }
                }
                if (needRoL && q.has(ID.ringMould) && q.has(ID.goldBar) && q.has(ID.diamond)) {
                    await q.step('craft diamond ring', async () => {
                        await q.useOnLoc(ID.goldBar, eFurnace());
                        await waitTicks(q.s, 3);
                        return q.s.direct({ type: 'clickComponentWithOption', componentId: 4233, optionIndex: 1, slot: 4, reason: 'SDK' });
                    }, () => q.has(ID.diamondRing), 12, 3);
                    if (q.has(ID.diamondRing) && q.cnt(ID.cosmic) >= 1 && q.cnt(ID.earth) >= 10) {
                        await q.step('enchant ring of life', () => {
                            const dr = q.inv().find((i: any) => i.id === ID.diamondRing);
                            return dr ? q.s.direct({ type: 'spellOnItem', slot: dr.slot, spellComponent: componentId('magic:enchant_lvl4'), reason: 'SDK' }) : q.waitTicks(1);
                        }, () => q.has(ID.ringLife), 10, 3);
                    }
                }
                await q.s.direct({ type: 'closeModal', reason: 'SDK' }).catch(() => {});
            }
            if (needRunePlate || needGreenBody) {
                await q.walk('to oziach bis', [{ x: 3070, z: 3514, tol: 0 }]);
                await q.openDoor('oziach door bis', 3070, 3515).catch(() => {});
                await buyShopResilient(q, /^oziach$/i, [
                    ...(needRunePlate && q.cnt(ID.coins) >= 84_500 ? [{ id: ID.runePlatebody, wantTotal: 1, stackable: false }] : []),
                    ...(needGreenBody && q.cnt(ID.coins) >= 10_140 ? [{ id: ID.dhideBody, wantTotal: 1, stackable: false }] : []),
                ]);
            }
        }

        if (needDba || needDmace) {
            await rubGamesNecklaceToBurthorpe();
            await q.walk('to heroes door bis', [{ x: 2903, z: 3510, tol: 1 }]);
            const heroDoor = q.findLoc(l => /door/i.test(l.name ?? '') && l.x === 2902 && Math.abs(l.z - 3510) <= 1);
            if (heroDoor) await q.opLoc(heroDoor, 1);
            await q.waitUntil(() => x() <= 2901, 8);
            const hStairs = q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text)));
            if (hStairs) {
                await q.climb('heroes stairs up', () => hStairs, /climb-up/i, () => q.lvl() === 1);
                await q.walk('to helemos', [{ x: 2894, z: 3510, tol: 2 }]);
                await buyShopResilient(q, /^helemos$/i, [
                    ...(needDba && q.cnt(ID.coins) >= 200_000 ? [{ id: ID.dragonBattleaxe, wantTotal: 1, stackable: false }] : []),
                    ...(needDmace && q.cnt(ID.coins) >= 50_000 ? [{ id: ID.dragonMace, wantTotal: 1, stackable: false }] : []),
                ]);
                const hDown = q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text)));
                if (hDown) await q.climb('heroes stairs down', () => hDown, /climb-down/i, () => q.lvl() === 0);
            }
        }

        if ((needDlong || needDdag) && q.has(ID.dramenStaff) && q.has(ID.diamond) && q.cnt(ID.coins) >= 30_000) {
            await tele('lumbridge tele jakut', 'magic:lumbridge_teleport', 3221, 3218);
            await wear(ID.dramenStaff);
            await q.walk('to zanaris shed jakut', [{ x: 3201, z: 3169, tol: 0 }]);
            await q.step('enter zanaris jakut', () => q.opLoc({ id: 2406, x: 3202, z: 3169 }, 1), () => z() > 9000, 12, 4);
            if (z() > 9000) {
                await q.walk('to zanaris market door', [{ x: 3233, z: 9553, tol: 1 }]);
                const md = q.findLoc(l => /door/i.test(l.name ?? '') && l.x === 3233 && l.z === 9554);
                if (md) {
                    await q.opLoc(md, 1);
                    await q.waitUntil(() => q.dialogOpen() || z() >= 9555, 8);
                    await q.converse([/^okay/i], () => z() >= 9555 && !q.dialogOpen(), 30).catch(() => {});
                    await closeDlg();
                }
                if (z() >= 9555) {
                    await q.walk('to jakut', [{ x: 3252, z: 9572, tol: 2 }]);
                    await buyShopResilient(q, /^jakut$/i, [
                        ...(needDlong && q.cnt(ID.coins) >= 100_000 ? [{ id: ID.dragonLong, wantTotal: 1, stackable: false }] : []),
                        ...(needDdag && q.cnt(ID.coins) >= 30_000 ? [{ id: ID.dragonDagger, wantTotal: 1, stackable: false }] : []),
                    ]);
                }
            }
        }

        // Clean exit bank at East Ardougne / Catherby so Sweep 9 starts cleanly
        await tele('ardy tele exit s8', 'magic:ardougne_teleport', 2661, 3301);
        await q.walk('to ardy bank end s8', [{ x: 2655, z: 3283, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([ID.coins, ID.goldRing]));
        await closeBankChecked(q);
        await unwearAll();
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([ID.coins, ID.goldRing]));
        await closeBankChecked(q);

        logCheckpoint(q, SWEEP, tracker, {
            expectedQp: 106,
            expectedCompleted: [
                'Death Plateau', "Merlin's Crystal", 'Lost City', 'Holy Grail',
                'Jungle Potion', 'Shilo Village', 'Tai Bwo Wannai Trio',
                'Dragon Slayer', 'Scorpion Catcher', "Hero's Quest",
            ],
            expectedStarted: ['Priest in Peril', 'Temple of Ikov'],
            expectedMinLevels: {
                Attack: 99, Strength: 99, Defence: 97, Magic: 88, Smithing: 92,
                Fishing: 88, Crafting: 83, Agility: 82, Prayer: 81, Cooking: 80,
                Hitpoints: 78, Thieving: 73, Mining: 72, Woodcutting: 64,
                Ranged: 62, Herblore: 58, Firemaking: 55, Fletching: 30,
            },
        });

        await q.end(true, `Sweep 8 complete ticks=${q.T()} qp=${ctx.helpers.sumQp(q).qp}`);
    } catch (e) {
        await safeEscapeCombat(q.s).catch(() => {});
        recordDiscrepancy(SWEEP, 'Sweep 8 Execution Error', 'Clean completion', String(e), 'bug', q.T());
        await q.fail(String(e));
    } finally {
        offBankCache();
    }
}

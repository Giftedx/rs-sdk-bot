// Strict Ironman live run, quest sweep 15 (stage module for run-module.ts): its receipt passes at 145 quest points or
// more (stage-receipt.ts).

import { smithRecipe, SMITHING_INTERFACE } from '../../packages/workers/src/bank-artisan/smithing';
import { componentId } from '../../packages/core/src/logout';
import { waitTicks } from '../../packages/core/src/ticks';
import { ClientProt } from '../../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import type { RunnerContext } from '../ironman-live-test/runner';
import {
    DUELING_IDS,
    PICKAXE_IDS,
    acquireLawRunes,
    batchProcess5PerTick,
    bestOwnedPickaxeId,
    buyShopResilient,
    checkAndCurePoison,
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
    hasAnyOwnedPickaxe,
    isPlayerTargetingNpc,
    maybeTriggerWeaponSpecial,
    openNearestBank,
    pickupSafeGroundItem,
    rechargePrayerOptimal,
    rubTeleportJewellery,
    safeEscapeCombat,
    safeTeleWithStaff,
    smartTravel,
} from './live-safety';

const SWEEP = 15;

const ID = {
    coins: 995,
    // Runes
    fire: 554,
    water: 555,
    air: 556,
    earth: 557,
    mind: 558,
    death: 560,
    nature: 561,
    law: 563,
    cosmic: 564,
    blood: 565,
    soul: 566,
    // Tools & Gear
    knife: 946,
    hammer: 2347,
    bucket: 1925,
    bucketSand: 1783,
    seaweed: 401,
    sodaAsh: 1781,
    glassPipe: 1785,
    moltenGlass: 1775,
    unpoweredOrb: 567,
    lockpick: 1523,
    runePickaxe: 1275,
    addyPickaxe: 1271,
    mithPickaxe: 1273,
    bronzePickaxe: 1265,
    runeAxe: 1359,
    steelAxe: 1353,
    machete: 975,
    rope: 954,
    papyrus: 970,
    charcoal: 973,
    vialEmpty: 229,
    vialWater: 227,
    // Mining / Smithing
    coal: 453,
    goldOre: 444,
    goldBar: 2357,
    runiteOre: 451,
    runiteBar: 2363,
    // Combat / Prayer / Anti
    excalibur: 35,
    dragonMace: 1434,
    dragonLong: 1305,
    antiDragonShield: 1540,
    staffOfAir: 1381,
    staffOfWater: 1383,
    staffOfEarth: 1385,
    staffOfFire: 1387,
    berserkerHelm: 3751,
    runeFullHelm: 1163,
    blackFullHelm: 1165,
    runePlatebody: 1127,
    blackPlatebody: 1125,
    runePlatelegs: 1079,
    blackPlatelegs: 1077,
    climbingBoots: 3105,
    capeOfLegends: 1052,
    amuletPower: 1731,
    amuletStr: 1725,
    amuletAcc: 1478,
    prayer4: 2434,
    prayer3: 139,
    prayer2: 141,
    prayer1: 143,
    anti4: 2446,
    anti3: 175,
    anti2: 177,
    anti1: 179,
    cookingGauntlets: 775,
    goldsmithGauntlets: 776,
    harpoon: 311,
    rawShark: 383,
    shark: 385,
    swordfish: 373,
    lobster: 379,
    salmon: 329,
    tuna: 361,
    trout: 333,
    cake: 1891,
    chocCake: 1901,
    chisel: 1755,
    // Herbs & Gems
    snakeWeedUnid: 1525,
    snakeWeed: 1526,
    ardrigalUnid: 1527,
    ardrigal: 1528,
    emerald: 1605,
    ruby: 1603,
    diamond: 1601,
    sapphire: 1607,
    topaz: 1613,
    jade: 1611,
    opal: 1609,
    uncutEmerald: 1621,
    uncutRuby: 1619,
    uncutDiamond: 1617,
    uncutSapphire: 1623,
    uncutTopaz: 1629,
    uncutJade: 1627,
    uncutOpal: 1625,
    // Legends Quest items
    radimusNotes: 714,
    radimusNotesComp: 715,
    bullroarer: 716,
    note1: 717,
    note2: 718,
    note3: 719,
    sketch: 720,
    goldBowl: 721,
    blessedBowl: 722,
    blessedBowlPure: 726,
    hollowReed: 727,
    tome: 729,
    bookBinding: 730,
    yommiSeeds: 735,
    yommiSeedsGerm: 736,
    snakeweedSol: 737,
    ardrigalSol: 738,
    braveryPot: 739,
    chunk: 741,
    hunk: 742,
    lump: 743,
    heart: 744,
    heartGlow: 745,
    darkDagger: 746,
    glowDagger: 747,
    holyForce: 748,
    totem: 749,
    gildedTotem: 750,
};

const FOOD_LIST = [ID.shark, ID.swordfish, ID.lobster, ID.salmon, ID.tuna, ID.cake, 1893, 1895, 365, ID.trout, ID.chocCake];
const PRAYER_LIST = [ID.prayer4, ID.prayer3, ID.prayer2, ID.prayer1];
const ANTI_LIST = [ID.anti4, ID.anti3, ID.anti2, ID.anti1];
const GEMS_ORDER: Array<[string, number, { x: number; z: number }]> = [
    ['opal', ID.opal, { x: 2764, z: 9309 }],
    ['jade', ID.jade, { x: 2771, z: 9303 }],
    ['topaz', ID.topaz, { x: 2772, z: 9295 }],
    ['sapphire', ID.sapphire, { x: 2781, z: 9291 }],
    ['diamond', ID.diamond, { x: 2774, z: 9287 }],
    ['ruby', ID.ruby, { x: 2767, z: 9289 }],
    ['emerald', ID.emerald, { x: 2757, z: 9297 }],
];

export const KHARAZI_JUNGLE_IDS = [2887, 2889, 2890, 2892, 2893] as const;
export const KHARAZI_JUNGLE_DEPLETED_IDS = [2891, 2894, 2895] as const;

export type KharaziBeltLoc = {
    id: number;
    x: number;
    z: number;
    reachable?: boolean;
    optionsWithIndex?: ReadonlyArray<{ opIndex: number }>;
};

export type KharaziBeltStep =
    | { kind: 'done' }
    | { kind: 'align'; x: number; z: number }
    | { kind: 'walk'; x: number; z: number }
    | { kind: 'chop'; loc: KharaziBeltLoc }
    | { kind: 'wait_respawn'; x: number; z: number };

const KHARAZI_JUNGLE_SET: ReadonlySet<number> = new Set(KHARAZI_JUNGLE_IDS);
const KHARAZI_DEPLETED_SET: ReadonlySet<number> = new Set(KHARAZI_JUNGLE_DEPLETED_IDS);

export function decideKharaziBeltStep(
    locs: ReadonlyArray<KharaziBeltLoc>,
    pos: { x: number; z: number },
    cx: number,
    dir: -1 | 1,
    untilZ: number,
    canWalkTo: (tx: number, tz: number) => boolean,
): KharaziBeltStep {
    if (dir < 0 ? pos.z <= untilZ : pos.z >= untilZ) return { kind: 'done' };
    if (canWalkTo(cx, untilZ)) return { kind: 'walk', x: cx, z: untilZ };
    if (pos.x !== cx && (pos.z >= 2940 || pos.z <= 2936) && canWalkTo(cx, pos.z)) {
        return { kind: 'align', x: cx, z: pos.z };
    }
    const nz = pos.z + dir;
    const direct = locs.find(l => KHARAZI_JUNGLE_SET.has(l.id) && l.x === pos.x && l.z === nz);
    if (direct) return { kind: 'chop', loc: direct };
    if (locs.some(l => KHARAZI_DEPLETED_SET.has(l.id) && l.x === pos.x && l.z === nz)) {
        return { kind: 'wait_respawn', x: pos.x, z: nz };
    }
    const alt = locs
        .filter(
            l =>
                KHARAZI_JUNGLE_SET.has(l.id) &&
                (l.z - pos.z) * dir > 0 &&
                Math.abs(l.x - pos.x) <= 1 &&
                Math.max(Math.abs(l.x - pos.x), Math.abs(l.z - pos.z)) <= 2,
        )
        .sort(
            (a, b) =>
                Number(b.reachable !== false) - Number(a.reachable !== false) ||
                Math.abs(a.x - pos.x) - Math.abs(b.x - pos.x) ||
                Math.abs(a.z - pos.z) - Math.abs(b.z - pos.z),
        )[0];
    if (alt) return { kind: 'chop', loc: alt };
    if (canWalkTo(pos.x, nz)) return { kind: 'walk', x: pos.x, z: nz };
    return { kind: 'wait_respawn', x: pos.x, z: nz };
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

    const q = await ctx.openQuest({
        cap: 48_000,
        eatAt: 50,
        food: FOOD_LIST,
        resend: false,
        burst: true,
        lumbridgeOk: true,
        keepAlive: true,
    });
    const tracker = attachTracker(q);

    // Track dialog pages, game messages, and combat hits for verified Legends dialogue/jungle driving
    const texts: string[] = [];
    let lastText = '';
    let lastHit = -100;
    let hpTrack = q.hp();
    let questDone = false;
    const offPoison = q.s.onTick(() => {
        const d: any = q.s.sdk.getDialog();
        const dt = d?.isOpen ? [d.text ?? '', ...(d.allComponents ?? []).map((c: any) => c.text ?? '')].filter(Boolean).join(' ') : '';
        if (dt && dt !== lastText) {
            texts.push(dt);
            lastText = dt;
        }
        for (const msg of (q.st()?.gameMessages ?? []).slice(-4)) {
            const k = `#${msg.tick}:${msg.text}`;
            if (!texts.slice(-40).includes(k)) texts.push(k);
        }
        const h = q.hp();
        if (h < hpTrack) lastHit = q.s.tick();
        hpTrack = h;
        if (q.msgCount(/quest complete|completed the.*legends/i) > 0) questDone = true;
        void checkAndCurePoison(q);
    });

    try {
        const x = () => q.pos()?.worldX ?? 0;
        const z = () => q.pos()?.worldZ ?? 0;
        const tick = () => q.s.tick();
        const open = () => q.dialogOpen();
        const free = () => 28 - q.inv().length;
        const hpMax = () => q.s.sdk.getSkill('Hitpoints')?.baseLevel ?? 99;
        const prayerPts = () => q.st()?.prayers?.prayerPoints ?? 0;
        const mark = () => texts.length;
        const seen = (re: RegExp, m: number) => texts.slice(m).some(t => re.test(t));
        const bankCount = (id: number): number =>
            (q.st()?.bank?.items ?? []).find((b: any) => b.id === id)?.count ?? 0;
        const totalCount = (id: number): number => q.cnt(id) + bankCount(id);
        const closeDlg = async () => {
            for (let i = 0; i < 16 && q.dialogOpen(); i++) {
                const d: any = q.s.sdk.getDialog();
                if (!d?.isOpen) break;
                if (!d.isWaiting) {
                    const opts = d.options ?? [];
                    if (opts.length === 0 || opts.some((o: any) => /click here to continue/i.test(o.text ?? ''))) {
                        await q.s.sdk.sendClickDialog(0);
                    } else {
                        await q.s.direct({ type: 'closeModal', reason: 'SDK' });
                    }
                }
                await waitTicks(q.s, 1);
            }
        };
        const unequipAll = async () => {
            const eqs = [...q.s.sdk.getEquipment()];
            if (eqs.length === 0) return;
            const wasBankOpen = !!q.st()?.bank?.isOpen;
            if (wasBankOpen) await closeBankChecked(q);
            await batchProcess5PerTick(q, eqs, eq => q.s.sdk.sendUseEquipmentItem(eq.slot, 1));
            await q.waitUntil(() => q.s.sdk.getEquipment().length === 0, 5);
            if (wasBankOpen) await openBankChecked(q);
        };
        const s15LootGuard = createOwnKillLootGuard();
        const equipArmor = async () => {
            const worn = new Set<number>(q.s.sdk.getEquipment().map((e: any) => e.id));
            const pickFirst = (ids: number[]) => ids.find(id => worn.has(id) || q.has(id));
            const targets = [
                pickFirst([ID.berserkerHelm, ID.runeFullHelm, ID.blackFullHelm]),
                pickFirst([ID.amuletPower, ID.amuletStr, ID.amuletAcc]),
                pickFirst([ID.dragonLong, ID.dragonMace, ID.excalibur]),
                ID.antiDragonShield,
                ID.capeOfLegends,
                ID.climbingBoots,
                pickFirst([ID.runePlatebody, ID.blackPlatebody]),
                pickFirst([ID.runePlatelegs, ID.blackPlatelegs]),
            ].filter((id): id is number => typeof id === 'number' && !worn.has(id) && q.has(id));
            const items = targets
                .map(id => q.inv().find((i: any) => i.id === id))
                .filter((it): it is any => !!it);
            if (items.length > 0) {
                await batchProcess5PerTick(q, items, item => {
                    const op = (item.optionsWithIndex ?? []).find((o: any) => /wear|wield/i.test(o.text ?? ''))?.opIndex ?? 2;
                    return q.s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: op, reason: `SDK equip ${item.id}` });
                });
                await q.waitUntil(
                    () => targets.every(id => q.s.sdk.getEquipment().some((e: any) => e.id === id)),
                    4,
                );
            }
        };
        const bankTileNearest = (): { x: number; z: number } => {
            const banks = [
                { x: 2655, z: 3283 }, // Ardy South
                { x: 2725, z: 3493 }, // Seers
                { x: 2809, z: 3441 }, // Catherby
                { x: 2852, z: 2955 }, // Shilo
                { x: 2946, z: 3368 }, // Falador East
                { x: 3013, z: 3355 }, // Falador West
                { x: 3185, z: 3436 }, // Varrock West
            ];
            return banks.sort((a, b) => q.cheb(a.x, a.z) - q.cheb(b.x, b.z))[0]!;
        };
        const goBank = async (label: string, tile = bankTileNearest()) => {
            await q.walk(label, [{ x: tile.x, z: tile.z, tol: 2 }]);
            await openBankChecked(q);
        };
        type Tile = { x: number; z: number };
        type L = { id: number; x: number; z: number };
        const loc = (id: number, lx: number, lz: number): L => ({ id, x: lx, z: lz });
        const LOC = {
            gate: loc(2391, 2728, 3349), door: loc(2896, 2728, 3373), cupboard: loc(2885, 2724, 3370),
            shiloWood: loc(2262, 2867, 2952), shiloMetal: loc(2259, 2875, 2952), shiloCart: loc(2216, 2877, 2951),
            caveRock: loc(2902, 2782, 2935), caveExit: loc(2903, 2773, 9342), fireWall: loc(2908, 2788, 9326), fireWallN: loc(2908, 2795, 9333),
            bookcase: loc(2911, 2795, 9339), crevice: loc(2918, 2799, 9341), lockGate: loc(2913, 2809, 9332), lockGateL: loc(2912, 2810, 9332),
            boulder1: loc(2919, 2809, 9327), boulder2: loc(2920, 2809, 9323), boulder3: loc(2921, 2809, 9319), strGate: loc(2923, 2809, 9314), strGateL: loc(2922, 2810, 9314),
            jagged: loc(2926, 2789, 9295), markIn: loc(2927, 2779, 9305), markOut: loc(2927, 2776, 9303), magicGate: loc(2930, 2762, 9313), magicGateN: loc(2930, 2762, 9317),
            reeds: loc(2944, 2836, 2916), pool: loc(2942, 2837, 2915), anvil: loc(2783, 2790, 3101), vine: loc(2575, 2760, 3014), palm: loc(2577, 2870, 3115),
            winch: loc(2934, 2759, 9329), winchRope: loc(2935, 2759, 9329), rope: loc(2958, 2377, 4711), furnace: loc(2966, 2426, 4726), eyeRock: loc(2965, 2410, 4715),
            recess: loc(2969, 2422, 4691), barrier: loc(2971, 2421, 4690), pole: loc(2936, 2793, 2908),
        };
        const NPC_ID = { guards: [398, 399], radimus: 400, foresters: [401, 402], barnaby: 381, hajedy: 510, gujuo: 928, ungadulu: 929, nez: 934, viyeldi: 935, san: 936, irvig: 937, ranalph: 938, boulder: 939, deathwing: 79 };
        const ANIMALS = [48, 143, 931];
        const JUNGLE: readonly number[] = KHARAZI_JUNGLE_IDS;
        const EXIT = /^(Ok,? thanks?|Thanks|Goodbye|Bye|No,? thanks|Nothing|Never ?mind|No, I'm having second thoughts|I'll be going)/i;
        const GUJUO_SPOT = { x: 2815, z: 2935 };
        const SOIL = { x: 2778, z: 2916 };
        const PFM = 14;
        const pfmOn = () => !!q.st()?.prayers?.activePrayers?.[PFM];
        const npcsOf = (ids: number[]): any[] => (q.st()?.nearbyNpcs ?? []).filter((n: any) => ids.includes(n.id)).sort((a: any, b: any) => a.distance - b.distance);
        const ground = (id: number, allowUnreachable = false): any => {
            s15LootGuard.observe(q.st(), q.T());
            return s15LootGuard.findSafeLoot(q.st(), [id], q.T(), {
                maxDistance: 20,
                allowUnreachable,
                extraAllowlist: [{ id: ID.bookBinding, playerPrivate: true }],
            });
        };
        const live = (l: L, ids = [l.id]) => q.findLoc((k: any) => k.x === l.x && k.z === l.z && ids.includes(k.id)) ?? l;
        const attack = (n: any) => q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2, reason: 'SDK' });
        const held1 = (id: number) => q.s.direct({ type: 'useInventoryItem', slot: q.slot(id)!, optionIndex: 1, reason: 'SDK' });
        const dropIds = async (ids: number[]) => {
            for (let i = 0; i < 16; i++) {
                const it = q.inv().find((e: any) => ids.includes(e.id));
                if (!it) return;
                await q.guard('drop');
                await q.s.direct({ type: 'dropItem', slot: it.slot, reason: 'SDK' });
                await q.waitTicks(1);
            }
        };
        const pots = () => PRAYER_LIST.filter(id => q.has(id)).length;
        const drinkPrayer = async () => { const p = PRAYER_LIST.find(id => q.has(id)); if (p !== undefined) { await held1(p); await q.waitTicks(2); } };
        const pfm = async (on: boolean) => { if (pfmOn() !== on && (!on || prayerPts() > 0)) await q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' }); };
        const withdrawPrayerPots = async (wantCount: number) => {
            let need = wantCount;
            const list: Array<{ id: number; amount: number }> = [];
            for (const pid of [ID.prayer4, ID.prayer3, ID.prayer2, ID.prayer1]) {
                const avail = bankCount(pid);
                if (avail > 0 && need > 0) {
                    const take = Math.min(avail, need);
                    list.push({ id: pid, amount: take });
                    need -= take;
                }
            }
            if (list.length > 0) await withdrawIds(q, list);
        };
        const ensureBankSharks = async (minSharks: number, finishBank: { x: number; z: number }) => {
            if (bankCount(ID.shark) >= minSharks) return;
            for (let trip = 0; trip < 4 && bankCount(ID.shark) < minSharks && bankCount(ID.rawShark) > 0; trip++) {
                await depositAllExceptIds(q, new Set([]));
                const hasGaunts = bankCount(ID.cookingGauntlets) > 0;
                const batch = Math.min(hasGaunts ? 27 : 28, bankCount(ID.rawShark));
                if (batch <= 0) break;
                await withdrawIds(q, [
                    ...(hasGaunts ? [{ id: ID.cookingGauntlets, amount: 1 }] : []),
                    { id: ID.rawShark, amount: batch },
                ]);
                await closeBankChecked(q);
                if (q.has(ID.cookingGauntlets)) await equipById(q, ID.cookingGauntlets);
                q.milestone('catherby cooking sharks');
                await q.walk('to catherby range', [{ x: 2817, z: 3443, tol: 1 }]);
                await fastCookRange(q, ID.rawShark, { x: 2817, z: 3444 }, { label: 'cook sharks s15' });
                await goBank('to catherby bank post sharks', finishBank);
                await depositAllExceptIds(q, new Set([]));
            }
            if (bankCount(ID.shark) >= minSharks) return;
            await depositAllExceptIds(q, new Set([]));
            await withdrawIds(q, [
                ...(bankCount(ID.harpoon) > 0 ? [{ id: ID.harpoon, amount: 1 }] : []),
                ...(bankCount(ID.knife) > 0 && bankCount(1511) > 0 ? [{ id: ID.knife, amount: 1 }, { id: 1511, amount: 1 }] : []),
                ...(bankCount(ID.cookingGauntlets) > 0 ? [{ id: ID.cookingGauntlets, amount: 1 }] : []),
                { id: ID.coins, amount: Math.min(200, bankCount(ID.coins)) },
            ]);
            const fishTarget = Math.min(24, Math.max(8, minSharks - bankCount(ID.shark) + 4));
            await closeBankChecked(q);
            if (q.has(ID.cookingGauntlets)) await equipById(q, ID.cookingGauntlets);
            if (!q.has(ID.harpoon)) {
                await q.walk('to harry catherby', [{ x: 2834, z: 3445, tol: 2 }]);
                await buyShopResilient(q, /^harry$/i, [{ id: ID.harpoon, wantTotal: 1, stackable: false }]);
            }
            q.milestone('catherby fishing sharks');
            await fastThreeTickFish(q, {
                rawId: ID.rawShark,
                targetCount: fishTarget,
                spotOpRe: /^harpoon$/i,
                family: 'delayed',
                spotWalkPoints: [{ x: 2845, z: 3432 }, { x: 2855, z: 3426 }, { x: 2838, z: 3432 }],
                maxTicks: 1200,
                fallbackCatchSharks: true,
            });
            q.milestone('catherby cooking sharks');
            await q.walk('to catherby range', [{ x: 2817, z: 3443, tol: 1 }]);
            await fastCookRange(q, ID.rawShark, { x: 2817, z: 3444 }, { label: 'cook sharks s15' });
            await goBank('to catherby bank post sharks', finishBank);
            await depositAllExceptIds(q, new Set([]));
        };
        const withdrawFoodPack = async (wantCount: number) => {
            let need = Math.min(wantCount, free());
            const list: Array<{ id: number; amount: number }> = [];
            for (const fid of [ID.shark, ID.swordfish, ID.lobster, ID.salmon, ID.tuna, ID.cake, ID.trout, ID.chocCake]) {
                const avail = bankCount(fid);
                if (avail > 0 && need > 0) {
                    const take = Math.min(avail, need);
                    list.push({ id: fid, amount: take });
                    need -= take;
                }
            }
            if (list.length > 0) await withdrawIds(q, list);
        };
        const withdrawAnti = async () => {
            for (const aid of [ID.anti4, ID.anti3, ID.anti2, ID.anti1]) {
                const avail = bankCount(aid);
                if (avail > 0) {
                    await withdrawIds(q, [{ id: aid, amount: 1 }]);
                    return;
                }
            }
        };
        const room = async (n: number) => {
            await dropIds([1511, 1480, ID.vialEmpty]);
            for (let k = 0; k < 6 && free() < n; k++) {
                const f = [ID.salmon, ID.lobster, ID.swordfish, ID.shark].find(id => q.has(id));
                if (f !== undefined) { await held1(f); await q.waitTicks(3); }
            }
            if (free() < n) await q.fail(`room ${n}: ${free()} free`);
        };
        const staffPackIds = () => [ID.staffOfAir, ID.staffOfWater, ID.staffOfEarth].filter(id => bankCount(id) > 0);
        const sailBrimhavenToArdy = async (): Promise<boolean> => {
            await walk('to brimhaven customs s15', { x: 2771, z: 3233 }, 3);
            for (let i = 0; i < 6 && x() >= 2730; i++) {
                await q.guard('brimhaven customs s15');
                const off = q.npc(/customs officer/i);
                if (!off) { await waitTicks(q.s, 2); continue; }
                await q.talkTo(off);
                await q.waitUntil(() => q.dialogOpen(), 10);
                await q.converse([/can i journey on this ship/i, /search away/i, /^ok\.?$/i], () => x() < 2730 || q.lvl() === 1, 30);
                await closeDlg();
            }
            for (let i = 0; i < 8 && q.lvl() !== 0; i++) {
                await q.guard('brimhaven return plank s15');
                await closeDlg();
                const plank = q.findLoc(l => /^gangplank$/i.test(l.name));
                if (!plank) { await waitTicks(q.s, 2); continue; }
                await q.opLoc(plank, q.opIndex(plank, /cross/i) || 1);
                await q.waitUntil(() => q.lvl() === 0, 10);
            }
            return x() < 2730 && q.lvl() === 0;
        };
        const vigroyToCamelotFallback = async (): Promise<boolean> => {
            if (z() < 2945) {
                await beltNorth('vigroy exit');
            }
            await enterShilo();
            if (q.cnt(ID.coins) < 250) {
                await goBank('to shilo bank vigroy gp', { x: 2852, z: 2955 });
                await withdrawIds(q, [{ id: ID.coins, amount: Math.min(300, bankCount(ID.coins)) }]);
                await closeBankChecked(q);
            }
            await walk('to vigroy shilo', { x: 2834, z: 2951 }, 3);
            await must('vigroy', drive('vigroy', [/^Yes please, I'd like to go to Brimhaven\.$/i], () => q.near(2776, 3214, 8), 60, () => {
                const n = q.npc(/^vigroy$/i);
                if (n && n.distance <= 3) return q.talkTo(n);
                const cart = q.findLoc(l => l.id === 2216 || (/travel cart/i.test(l.name ?? '') && q.cheb(l.x, l.z) <= 6));
                if (cart) return q.opLoc(cart, 2);
                return n ? q.talkTo(n) : undefined;
            }));
            const ardyOk = await sailBrimhavenToArdy();
            if (!ardyOk) return false;
            await walk('ardy to seers fallback', { x: 2725, z: 3493 }, 8);
            return q.cheb(2725, 3493) <= 40;
        };
        const rideHajedyToShilo = async (tag: string) => {
            if (q.cnt(ID.coins) < 200) {
                throw new Error(`Hajedy(${tag}) requires >= 200 gp, held ${q.cnt(ID.coins)}`);
            }
            await walk(`to hajedy ${tag}`, { x: 2779, z: 3213 }, 3);
            await must(`hajedy ${tag}`, drive(`hajedy ${tag}`, [/^Yes please, I'd like to go to Shilo Village\.$/], () => q.near(2834, 2951, 4), 60, () => {
                const n = npcsOf([NPC_ID.hajedy])[0];
                if (n && n.distance <= 3) return q.talkTo(n);
                const cart = q.findLoc(l => l.id === 2230 || (/travel cart/i.test(l.name ?? '') && l.distance <= 6));
                if (cart) return q.opLoc(cart, 2);
                return n ? q.talkTo(n) : undefined;
            }));
        };
        const rechargePrayerAtSeers = async () => {
            const ok = await rechargePrayerOptimal(q, {
                minMissing: Math.max(1, skillLvl(q, 'Prayer') - 80),
                fallbackAltar: { id: 409, x: 2694, z: 3462, standX: 2694, standZ: 3461 },
            });
            if (!ok && prayerPts() < 80) throw new Error(`Failed recharging Prayer at nearest safe altar: ${prayerPts()}`);
        };
        const sailAndRideToShilo = async (tag: string) => {
            if (q.cnt(ID.coins) < 230) {
                throw new Error(`sailAndRideToShilo(${tag}) requires >= 230 gp (30 Barnaby + <=200 Hajedy), held ${q.cnt(ID.coins)}`);
            }
            if (q.cheb(2681, 3275) > 80) {
                await safeTeleWithStaff(q, `ardy tele ${tag}`, 'magic:ardougne_teleport', 2662, 3305);
            }
            await walk(`to barnaby ${tag}`, { x: 2681, z: 3275 }, 3);
            await must(`barnaby ${tag}`, drive(`barnaby ${tag}`, [/^yes please/i], () => q.lvl() === 1 && q.near(2775, 3234, 8), 60, () => {
                const n = npcsOf([NPC_ID.barnaby])[0];
                return n ? q.talkTo(n) : undefined;
            }));
            for (let i = 0; i < 8 && q.lvl() !== 0; i++) {
                await q.guard(`plank ${tag}`);
                if (open()) { await shut(); continue; }
                const p = q.findLoc((l: any) => /^gangplank$/i.test(l.name));
                if (!p) { await q.waitTicks(2); continue; }
                await q.opLoc(p, q.opIndex(p, /cross/i));
                await q.waitUntil(() => q.lvl() === 0, 10);
            }
            await rideHajedyToShilo(tag);
        };
        const topUp = async (hpFrac: number, prFrac: number) => {
            for (let k = 0; k < 10; k++) {
                const f = [ID.shark, ID.swordfish, ID.lobster, ID.salmon].find(id => q.has(id));
                if (q.hp() < hpMax() * hpFrac && f !== undefined) await held1(f);
                else if (prayerPts() < 83 * prFrac && pots()) await drinkPrayer();
                else return;
                await q.waitTicks(3);
            }
        };
        const drive = async (label: string, pats: RegExp[] | (() => RegExp[]), ok: () => boolean, ticks: number, start?: () => unknown, every = 6): Promise<boolean> => {
            const end = tick() + ticks;
            let last = -99, sig = '', click = -99, page = '', since = tick();
            while (tick() < end) {
                await q.guard(label);
                if (ok()) return true;
                const d: any = q.s.sdk.getDialog();
                if (d?.isOpen) {
                    const now = `${d.pageId ?? ''}|${d.text ?? ''}`;
                    if (now !== page) { page = now; since = tick(); }
                    if (tick() - since >= 8) { await q.s.direct({ type: 'closeModal', reason: 'SDK' }); since = tick(); last = -99; await q.waitTicks(1); continue; }
                    if (!d.isWaiting) {
                        const opts = (d.options ?? []).filter((o: any) => !/click here to continue/i.test(o.text));
                        if (opts.length) {
                            const s = opts.map((o: any) => o.text).join('|');
                            if (s !== sig || tick() - click >= 4) {
                                let pick: any;
                                for (const re of typeof pats === 'function' ? pats() : pats) { pick = opts.find((o: any) => re.test(o.text)); if (pick) break; }
                                if (!pick) { console.log(`WARN ${label}: unplanned menu ${s}`); pick = opts.find((o: any) => EXIT.test(o.text)); }
                                if (pick) await q.s.sdk.sendClickDialog(pick.index); else await q.s.direct({ type: 'closeModal', reason: 'SDK' });
                                sig = s; click = tick();
                            }
                        } else await q.s.sdk.sendClickDialog(0);
                    }
                } else if (start && tick() - last >= every) { last = tick(); await start(); }
                await q.waitTicks(1);
            }
            return ok();
        };
        const must = async (label: string, r: boolean | Promise<boolean>) => { if (!(await r)) await q.fail(label); };
        const shut = () => drive('pages', [], () => !open(), 15);
        const walk = (label: string, t: Tile, tol = 0) => q.walk(label, [{ ...t, tol }]);
        const opL = (l: L, op = 1, ids?: number[]) => q.opLoc(live(l, ids), op);
        const useL = (item: number, l: L, ids?: number[]) => q.useOnLoc(item, live(l, ids));
        const opUntil = (label: string, l: L, op: number, ok: () => boolean, pats: RegExp[] = [], ticks = 60, every = 6, ids?: number[]) =>
            must(label, drive(label, pats, ok, ticks, () => opL(l, op, ids), every));
        const useUntil = (label: string, item: number, l: L, ok: () => boolean, pats: RegExp[] = [], ticks = 40, every = 6, ids?: number[]) =>
            must(label, drive(label, pats, ok, ticks, () => q.has(item) ? useL(item, l, ids) : undefined, every));
        const useItems = (label: string, a: number, b: number, ok: () => boolean, ticks = 20) => must(label, drive(label, [], ok, ticks, () => q.useOnItem(a, b), 4));
        const ignored = new Set<number>();
        const attackers = () => npcsOf(ANIMALS).filter(n => n.distance <= 1 && !ignored.has(n.index) && (n.targetIndex !== -1 || tick() - lastHit < 6));
        const fightOff = async (label: string) => {
            let last = -100, xp0 = q.xp('Hitpoints'), progress = tick();
            for (let j = 0; j < 200 && !open(); j++) {
                await q.guard(label);
                const a = attackers()[0];
                if (!a && tick() - lastHit >= 6) break;
                if (q.xp('Hitpoints') !== xp0 || lastHit === tick()) { xp0 = q.xp('Hitpoints'); progress = tick(); }
                if (a && tick() - progress >= 20) { ignored.add(a.index); break; }
                if (a && tick() - last >= 4) { last = tick(); await attack(a); }
                await q.waitTicks(1);
            }
        };
        const fight = async (label: string, ids: number[], done: () => boolean, ticks: number, o: { home?: Tile } = {}) => {
            await equipBestOwned(q, [ID.dragonLong, ID.dragonMace, ID.excalibur]);
            const fightFlicker = createPrayerFlicker(PFM);
            let target = -1, last = -100, sip = -100;
            for (let t = 0; t < ticks && !done(); t++) {
                await q.guard(label);
                const d: any = q.s.sdk.getDialog();
                if (d?.isOpen && !d.isWaiting) { await q.s.sdk.sendClickDialog(0); await q.waitTicks(1); continue; }
                const all = npcsOf(ids).filter(k => k.hp !== 0);
                if (!all.length) {
                    await fightFlicker.tick(q, false);
                    if (o.home && !q.near(o.home.x, o.home.z, 3) && t % 10 === 0) await walk(`${label} home`, o.home, 2);
                    await q.waitTicks(1);
                    continue;
                }
                if (prayerPts() < 20 && tick() - sip >= 3 && pots()) { sip = tick(); await drinkPrayer(); }
                await fightFlicker.tick(q, prayerPts() > 0);
                let n = all.find(k => k.index === target);
                if (!n) { n = all[0]; if (n) { target = n.index; last = -100; } }
                if (n && !isPlayerTargetingNpc(q.st(), n.index) && tick() - last >= (n.distance > 1 ? 4 : 8)) {
                    last = tick();
                    await maybeTriggerWeaponSpecial(q);
                    await attack(n);
                }
                await q.waitTicks(1);
            }
            await fightFlicker.tick(q, false);
            if (!done()) await q.fail(`${label}: fight not done`);
        };
        const sailToBrimhaven = async (label: string) => {
            for (let i = 0; i < 6 && x() < 2730; i++) {
                const cap = q.npc(/captain barnaby/i);
                if (cap) {
                    await q.talkTo(cap);
                    await q.waitUntil(() => q.dialogOpen(), 10);
                    await q.converse([/^yes please/i], () => x() >= 2730, 30);
                    await closeDlg();
                } else {
                    await waitTicks(q.s, 2);
                }
            }
            for (let i = 0; i < 8 && q.lvl() !== 0; i++) {
                await q.guard(`plank ${label}`);
                await closeDlg();
                const plank = q.findLoc(l => /^gangplank$/i.test(l.name));
                if (plank) {
                    await q.opLoc(plank, q.opIndex(plank, /cross/i) || 1);
                    await q.waitUntil(() => q.lvl() === 0, 10);
                } else {
                    await waitTicks(q.s, 2);
                }
            }
        };
        const enterShilo = async () => {
            if (x() >= 2815 && x() <= 2867 && z() >= 2947 && z() <= 3000) return;
            if (x() < 2867 && z() < 2947) {
                await walk('to shilo south edge', { x: 2866, z: 2941 }, 4);
            }
            if (x() < 2868 || z() < 2947 || z() > 3000) {
                await walk('to shilo cart in', { x: 2879, z: 2951 }, 1);
            }
            if (x() >= 2878) {
                await walk('to shilo cart in', { x: 2879, z: 2951 }, 1);
                await opUntil('shilo cart in', LOC.shiloCart, 2, () => x() <= 2876 && !open(), [/very nimble/i], 60, 8);
            }
            if (x() >= 2875) {
                await walk('to shilo metal in', { x: 2875, z: 2952 }, 1);
                await opUntil('shilo metal in', LOC.shiloMetal, 1, () => x() <= 2874 && !open(), [], 40, 6);
            }
            if (x() >= 2868) {
                await walk('to shilo wood in', { x: 2868, z: 2952 }, 0);
                await opUntil('shilo wood in', LOC.shiloWood, 1, () => x() <= 2867 && !open(), [], 40, 6);
            }
        };
        const exitShilo = async () => {
            if (x() >= 2880) return;
            if (x() < 2868) {
                await walk('shilo wood out', { x: 2866, z: 2952 }, 1);
                await opUntil('wood gate out', LOC.shiloWood, 1, () => x() >= 2868, [], 40);
            }
            if (x() < 2875) {
                await walk('shilo metal out', { x: 2874, z: 2952 }, 0);
                await opUntil('metal gate out', LOC.shiloMetal, 1, () => x() >= 2875, [], 40);
            }
            if (x() < 2880) {
                await walk('shilo cart out', { x: 2876, z: 2952 }, 0);
                await opUntil('cart out', LOC.shiloCart, 2, () => x() >= 2880, [], 40);
            }
        };
        const jungleAt = (cx: number, cz: number) => q.findLoc((l: any) => JUNGLE.includes(l.id) && l.x === cx && l.z === cz);
        const canWalkTo = (tx: number, tz: number): boolean => {
            try {
                const r = q.s.sdk.findPath(tx, tz);
                return !!(r?.success && r?.reachedDestination);
            } catch {
                return false;
            }
        };
        const hack = async (label: string, cx: number, dir: -1 | 1, untilZ: number) => {
            for (let g = 0; g < 32; g++) {
                await q.guard(label);
                const z0 = z();
                const step = decideKharaziBeltStep(
                    q.st()?.nearbyLocs ?? [],
                    { x: x(), z: z0 },
                    cx,
                    dir,
                    untilZ,
                    canWalkTo,
                );
                if (step.kind === 'done') return;
                if (step.kind === 'align') {
                    await q.dash(`${label} column`, step.x, step.z, 0, 15);
                    continue;
                }
                if (step.kind === 'walk') {
                    await q.dash(`${label} step`, step.x, step.z, 0, 10);
                    continue;
                }
                if (step.kind === 'wait_respawn') {
                    await q.waitUntil(() => !!jungleAt(step.x, step.z) || canWalkTo(step.x, step.z), 10);
                    continue;
                }
                const l = step.loc;
                if (attackers().length) await fightOff(label);
                let moved = false;
                for (let k = 0; k < 8 && !moved; k++) {
                    if (open()) await shut();
                    const m = mark();
                    await q.opLoc(l, 1);
                    await q.waitUntil(
                        () => (z() - z0) * dir >= 1 || seen(/blocked off|need an axe|need a machete|lost in this jungle/i, m) || !jungleAt(l.x, l.z),
                        14,
                    );
                    if (seen(/need an axe|need a machete|lost in this jungle/i, m)) await q.fail(`${label}: axe, machete or notes missing`);
                    if (seen(/blocked off/i, m)) { await q.waitTicks(4 + 2 * k); continue; }
                    moved = (z() - z0) * dir >= 1 || !jungleAt(l.x, l.z);
                }
                if (!moved) await q.fail(`${label}: chop ${l.x},${l.z}`);
            }
            await q.fail(`${label}: too many steps`);
        };
        const beltNorth = async (label: string) => {
            if (z() >= 2940) { await dropIds([1511]); return; }
            if (z() <= 2936) {
                await walk(`${label} belt`, { x: 2816, z: 2936 });
                await hack(label, 2816, 1, 2940);
            } else {
                await hack(label, x(), 1, 2940);
            }
            await dropIds([1511]);
        };
        const beltSouth = async (label: string) => {
            if (z() <= 2936) { await dropIds([1511]); return; }
            if (z() >= 2940) {
                await walk(`${label} belt`, { x: 2816, z: 2940 });
                await hack(label, 2816, -1, 2936);
            } else {
                await hack(label, x(), -1, 2936);
            }
            await dropIds([1511]);
        };
        let lastSwing = -100, gujuoAt = -1;
        const gujuo = async (label: string, spot: Tile, pats: RegExp[], ok: () => boolean, ticks: number) => {
            await walk(`${label} spot`, spot, 0);
            const start = async () => {
                const a = attackers()[0];
                if (a) return attack(a);
                if (tick() - lastHit < 13) return;
                const g = npcsOf([NPC_ID.gujuo])[0];
                if (!g) gujuoAt = -1; else if (gujuoAt < 0) gujuoAt = tick();
                if (g && (g.distance <= 2 || tick() - gujuoAt >= 9)) return q.talkTo(g);
                if (g) return;
                if (!q.near(spot.x, spot.z, 1) || z() > 2935) return q.s.direct({ type: 'walkTo', x: spot.x, z: spot.z, running: true, reason: 'SDK' });
                if (tick() - lastSwing >= 10) { lastSwing = tick(); return held1(ID.bullroarer); }
            };
            await must(label, drive(label, pats, ok, ticks, start, 3));
        };
        const inCave = () => z() > 9000;
        const enterCave = async (label: string) => {
            await walk(`${label} rocks`, { x: 2781, z: 2933 }, 1);
            if (attackers().length) await fightOff(label);
            await opUntil(`${label} crawl`, LOC.caveRock, 1, inCave, [/^Yes, I'll crawl through/], 90, 6);
        };
        const leaveCave = async () => { await walk('cave exit', { x: 2773, z: 9341 }, 1); await opUntil('cave exit', LOC.caveExit, 1, () => !inCave(), [], 40, 6); };
        const trialsIn = async () => {
            await opUntil('bookcase', LOC.bookcase, 2, () => x() >= 2799, [/^Yes please!$/], 90, 6);
            await walk('lock gate', { x: 2809, z: 9333 }, 1);
            await opUntil('lock gate', LOC.lockGate, 2, () => z() <= 9331 && !open(), [], 200, 8);
            for (const [b, zz] of [[LOC.boulder1, 9326], [LOC.boulder2, 9322], [LOC.boulder3, 9318]] as Array<[L, number]>) await opUntil('boulder', b, 1, () => z() <= zz, [], 60, 6);
            await opUntil('strength gate', LOC.strGate, 1, () => z() <= 9313 && !open(), [/^Yes, I'm very strong, I'll force them open\.$/, /^Yes, I'll try to push through\.$/], 120, 8);
            await walk('jagged wall', { x: 2790, z: 9295 }, 0);
            await opUntil('jagged wall', LOC.jagged, 2, () => z() >= 9296, [], 40, 8);
        };
        const trialsBack = async () => {
            const wings = () => npcsOf([NPC_ID.deathwing]).filter(w => w.hp !== 0 && w.distance <= 5 && w.z < 9314);
            try {
                if (wings().length > 0 && prayerPts() > 5) await pfm(true);
                for (let k = 0; k < 24 && z() < 9314; k++) {
                    await q.guard('str gate back');
                    let wing = -1;
                    for (let t = 0; t < 160 && wings().length > 0; t++) {
                        await q.guard('death wing');
                        if (!pfmOn() && prayerPts() > 0) await pfm(true);
                        const w = wings().find(k2 => k2.index === wing) ?? wings()[0]!;
                        if (w.index !== wing || (!isPlayerTargetingNpc(q.st(), w.index) && t % 4 === 0)) { wing = w.index; await attack(w); }
                        await q.waitTicks(1);
                    }
                    const [leaf, tile] = k % 2 ? [LOC.strGate, { x: 2809, z: 9313 }] : [LOC.strGateL, { x: 2810, z: 9313 }];
                    if (q.cheb(tile.x, tile.z) > 0) await q.dash('str gate tile', tile.x, tile.z, 1, 15);
                    await drive('str gate back', [/^Yes, I'm very strong, I'll force them open\.$/], () => (z() >= 9314 && !open()) || (wings().some(w => w.distance <= 2) && !open()), 40, () => opL(leaf, 1), 8);
                }
            } finally {
                await pfm(false);
            }
            if (z() < 9314) await q.fail('str gate back');
            for (const [b, zz] of [[LOC.boulder3, 9321], [LOC.boulder2, 9325], [LOC.boulder1, 9329]] as Array<[L, number]>) await opUntil('boulder back', b, 1, () => z() >= zz, [/^Yes, I'll try to climb out\.$/], 60, 6);
            await walk('lock back', { x: 2810, z: 9331 }, 1);
            await opUntil('lock back', LOC.lockGateL, 1, () => z() >= 9332 && !open(), [], 60, 8);
            await walk('crevice', { x: 2800, z: 9340 }, 1);
            await opUntil('crevice', LOC.crevice, 2, () => x() <= 2798, [/^Yes please!$/], 60, 6);
        };
        const pureWater = async () => {
            await room(1);
            await walk('reeds', { x: 2836, z: 2917 }, 2);
            await useUntil('reed', ID.machete, LOC.reeds, () => q.has(ID.hollowReed), [], 60);
            await useUntil('pool', ID.hollowReed, LOC.pool, () => q.has(ID.blessedBowlPure), [], 30);
            await shut();
        };
        const chain = async (obstacles: Array<[L, Tile | undefined, () => boolean]>) => {
            for (const [l, stand, ok] of obstacles) {
                if (stand) await walk(`to ${l.id}`, stand, 0);
                await opUntil(`obstacle ${l.id}`, l, 1, ok, [/nothing more exciting/i, /want to climb over/i], 60, 8);
            }
        };
        const pocket = (): string => {
            const px = x(), pz = z();
            if (px < 2368 || px > 2431 || pz < 4702 || pz > 4740) return 'C';
            if (px >= 2378 && px <= 2380 && pz >= 4711 && pz <= 4717) return 'A';
            if (px >= 2375 && px <= 2377 && pz >= 4717 && pz <= 4727) return 'K';
            if ((px === 2378 && pz >= 4728 && pz <= 4730) || (px >= 2379 && px <= 2382 && pz >= 4729 && pz <= 4730)) return 'E';
            if ((px >= 2382 && px <= 2384 && pz === 4728) || (px >= 2384 && px <= 2387 && pz >= 4726 && pz <= 4727)) return 'F';
            if (px >= 2388 && px <= 2391 && pz >= 4725 && pz <= 4730) return 'H';
            if (px >= 2390 && px <= 2391 && pz >= 4719 && pz <= 4723) return 'I';
            return 'C';
        };
        const toLanding: Record<string, [L, Tile, string]> = {
            C: [loc(2964, 2390, 4718), { x: 2390, z: 4717 }, 'I'], I: [loc(2963, 2390, 4724), { x: 2390, z: 4723 }, 'H'], H: [loc(2962, 2387, 4728), { x: 2388, z: 4728 }, 'F'],
            F: [loc(2961, 2382, 4729), { x: 2382, z: 4728 }, 'E'], E: [loc(2960, 2377, 4728), { x: 2378, z: 4728 }, 'K'], K: [loc(2959, 2377, 4717), { x: 2376, z: 4717 }, 'A'],
        };
        const toCave: Record<string, [L, Tile, string]> = {
            A: [loc(2959, 2377, 4717), { x: 2378, z: 4717 }, 'K'], K: [loc(2960, 2377, 4728), { x: 2377, z: 4727 }, 'E'], E: [loc(2961, 2382, 4729), { x: 2382, z: 4730 }, 'F'],
            F: [loc(2962, 2387, 4728), { x: 2387, z: 4727 }, 'H'], H: [loc(2963, 2390, 4724), { x: 2390, z: 4725 }, 'I'], I: [loc(2964, 2390, 4718), { x: 2390, z: 4719 }, 'C'],
        };
        const traverse = async (table: Record<string, [L, Tile, string]>, goal: string) => {
            for (let k = 0; k < 10 && pocket() !== goal; k++) {
                const from = pocket(), step = table[from];
                if (!step) await q.fail(`no way from pocket ${from}`);
                const [l, stand, next] = step!;
                await walk(`pocket ${from}`, stand, 0);
                let at = '', still = 0;
                const arrived = () => { const here = `${x()},${z()}`; still = here === at ? still + 1 : 0; at = here; return !open() && (pocket() === next || (pocket() !== from && still >= 4)); };
                await opUntil(`pocket ${from} to ${next}`, l, 1, arrived, [/nothing more exciting/i, /want to climb over/i], 60, 10);
            }
            if (pocket() !== goal) await q.fail(`pocket ${pocket()}, wanted ${goal}`);
        };
        const north = () => z() >= 4691;
        const toRope = async () => {
            if (!north()) { await walk('barrier', { x: 2421, z: 4690 }, 0); await opUntil('barrier north', LOC.barrier, 1, north, [], 30, 6); }
            await traverse(toLanding, 'A');
        };
        const enterLegendsStudy = async () => {
            await q.dash('courtyard north', 2728, 3368, 1, 30);
            await q.dash('study doorstep', 2727, 3368, 0, 12);
            await q.openDoor('study door in', 2726, 3368);
            await q.dash('study inside', 2725, 3369, 1, 15);
        };
        const exitLegendsStudy = async (tx: number, tz: number) => {
            if (x() <= 2726) {
                await q.dash('study exit doorstep', 2726, 3368, 0, 12);
                await q.openDoor('study door out', 2726, 3368);
            }
            await q.dash(`study exit ${tx},${tz}`, tx, tz, 0, 30);
        };
        const insideCourtyard = () => x() >= 2727 && x() <= 2736 && z() >= 3350 && z() <= 3375;

        recordDiscrepancy(
            SWEEP,
            'Sweep 15 Solo Acquisition & Reward Choice Bugs (Guide L391-403 & quest-legends.ts)',
            'Guide assumes Heroes Rune Axe, Soul rune, Lockpick, Unpowered orb, and Gold bars ready, and quest-legends.ts requires coop kitB/kitC + filters out duplicate Prayer rewards',
            'Solo Ironman pre-acquires GP (Ardy Knights), Rune Pickaxe (Nurmof 32k), Runite Ore (Heroes Basement 2937,9882) -> Superheat -> Rune Axe (Doric Anvil 2950,3451), 5x Gold Ore (Brimhaven 2731,3224) -> Superheat Gold Bars, Unpowered Orb (pipe+glass), Lockpick (Yanille Agility Dungeon 2615,9571), Soul rune (Magic Guild), and Obli Jungle supplies, then runs Legends solo with 3x Prayer + 1x Herblore choices.',
            'bug',
            q.T(),
        );

        const inKharaziOrBelt = x() >= 2750 && x() <= 2960 && z() >= 2880 && z() <= 2939;
        const hasInHandPartCKit =
            q.has(ID.yommiSeedsGerm) &&
            (q.has(ID.blessedBowl) || q.has(ID.blessedBowlPure)) &&
            q.has(ID.radimusNotesComp) &&
            q.has(ID.bullroarer) &&
            q.has(ID.rope) &&
            q.has(ID.unpoweredOrb) &&
            q.has(ID.lockpick) &&
            q.has(ID.runeAxe) &&
            q.has(ID.machete) &&
            q.cnt(ID.cosmic) >= 3 &&
            (q.has(ID.staffOfWater) || q.cnt(ID.water) >= 30) &&
            (q.cnt(ID.shark) + q.cnt(ID.swordfish) >= 4) &&
            (prayerPts() >= 45 || pots() > 0);
        const resumePartCInKharazi = inKharaziOrBelt && hasInHandPartCKit;

        if (resumePartCInKharazi) {
            q.milestone('legends resume part C in kharazi');
            await equipArmor();
            await dropIds([1511, ID.vialEmpty]);
        } else {
            if (inKharaziOrBelt) {
                if (q.has(ID.runeAxe) && q.has(ID.machete) && (q.has(ID.radimusNotes) || q.has(ID.radimusNotesComp))) {
                    await beltNorth('s15 startup exit belt');
                } else {
                    await safeTeleWithStaff(q, 's15 startup kharazi escape tele', 'magic:camelot_teleport', 2757, 3477);
                }
            }

        // =====================================================================
        // 1. Pre-Sweep Gathering: GP, Rune Pick, Rune Axe, Gold Bars, Orb, Lockpick, Soul Rune
        // =====================================================================
        await openNearestBank(q, 's15 start bank');
        await unequipAll();
        await depositAllExceptIds(q, new Set([]));
        await ensureTransportWarchest(q, {
            minCoins: 45_000,
            targetCoins: 85_000,
            minLaw: 100,
            targetLaw: 300,
            minNature: 50,
            targetNature: 150,
            ensureStaves: true,
            reopenBank: true,
            craftJewellery: true,
            reserveGoldBars: 5,
        });

        const pickPriority = [...PICKAXE_IDS];
        const needAxe = bankCount(ID.runeAxe) === 0;
        const needPick = bankCount(ID.runePickaxe) === 0 && (needAxe || !hasAnyOwnedPickaxe(q));
        const needSoul = bankCount(ID.soul) === 0 && bankCount(ID.yommiSeedsGerm) === 0;
        const needOrb = bankCount(ID.unpoweredOrb) === 0;
        const needLockpick = bankCount(ID.lockpick) === 0;
        const goldBarsNeed = bankCount(ID.goldBowl) > 0 || bankCount(ID.blessedBowl) > 0 ? 0 : Math.max(0, 5 - bankCount(ID.goldBar));
        const gpMin = (needPick ? 34_000 : 0) + (needSoul ? 2_000 : 0) + 6_000;
        const bestPickId = () => bestOwnedPickaxeId(q) ?? ID.bronzePickaxe;

        const thieveFoodPack = () => {
            const wantFood: Array<{ id: number; amount: number }> = [];
            let need = 16;
            for (const fid of [ID.salmon, ID.cake, ID.lobster, ID.swordfish, ID.shark, 365, ID.tuna, ID.trout, ID.chocCake]) {
                const avail = bankCount(fid);
                if (avail > 0 && need > 0) {
                    const take = Math.min(avail, need);
                    wantFood.push({ id: fid, amount: take });
                    need -= take;
                }
            }
            return wantFood;
        };

        const prepWep = [ID.dragonLong, ID.dragonMace, ID.excalibur].find(id => bankCount(id) > 0);
        await withdrawIds(q, [
            { id: ID.coins, amount: bankCount(ID.coins) },
            { id: ID.law, amount: Math.min(25, bankCount(ID.law)) },
            { id: ID.air, amount: Math.min(120, bankCount(ID.air)) },
            { id: ID.water, amount: Math.min(40, bankCount(ID.water)) },
            { id: ID.fire, amount: Math.min(100, bankCount(ID.fire)) },
            { id: ID.nature, amount: Math.min(20, bankCount(ID.nature)) },
            ...staffPackIds().map(id => ({ id, amount: 1 })),
            ...(prepWep !== undefined ? [{ id: prepWep, amount: 1 }] : []),
            ...(bankCount(946) > 0 ? [{ id: 946, amount: 1 }] : []),
            ...thieveFoodPack(),
        ]);
        await closeBankChecked(q);
        await equipBestOwned(q, [ID.dragonLong, ID.dragonMace, ID.excalibur]);

        if (q.cnt(ID.coins) < gpMin) {
            await smartTravel(q, 'to ardy knights gp s15', { x: 2653, z: 3300, tol: 2 });
            await fastThieveKnight(q, {
                targetGp: gpMin,
                knightArea: { x: 2653, z: 3305 },
                foodIds: FOOD_LIST,
                eatAt: 35,
                maxTicks: 2400,
                onNeedFood: async () => {
                    await goBank('restock thieve food s15', { x: 2655, z: 3283 });
                    await withdrawIds(q, thieveFoodPack());
                    await closeBankChecked(q);
                    await q.walk('back ardy knights gp s15', [{ x: 2653, z: 3300, tol: 2 }]);
                },
            });
        }

        // Single Soul rune stop (if missing) OR Lockpick in Yanille Dungeon
        if (needSoul || needLockpick) {
            await smartTravel(q, 'to yanille s15', { x: 2599, z: 3088, tol: 2 });
            if (needSoul) {
                for (let i = 0; i < 6 && x() >= 2597; i++) {
                    const door = q.findLoc(l => (l.id === 1600 || l.id === 1601) && l.x === 2597);
                    if (door) await q.opLoc(door, 1);
                    await q.waitUntil(() => x() < 2597, 8);
                }
                await q.walk('guild stairs up s15', [{ x: 2591, z: 3089, tol: 1 }]);
                for (let i = 0; i < 6 && q.lvl() === 0; i++) {
                    const st = q.findLoc(l => /stair/i.test(l.name) && Math.abs(l.x - 2590) <= 2);
                    if (st) await q.opLoc(st, 1);
                    await q.waitUntil(() => q.lvl() === 1, 8);
                }
                await q.walk('to magic store owner s15 soul', [{ x: 2595, z: 3087, tol: 2 }]);
                await buyShopResilient(q, /magic store owner/i, [{ id: ID.soul, wantTotal: q.cnt(ID.soul) + 1, stackable: true }]);
                await q.walk('guild stairs down s15', [{ x: 2592, z: 3092, tol: 2 }]);
                for (let i = 0; i < 6 && q.lvl() > 0; i++) {
                    const st = q.findLoc(l => /stair/i.test(l.name) && Math.abs(l.x - 2590) <= 2);
                    if (st) await q.opLoc(st, q.opIndex(st, /down/i) || 1);
                    await q.waitUntil(() => q.lvl() === 0, 8);
                }
                for (let i = 0; i < 6 && x() < 2597; i++) {
                    const door = q.findLoc(l => (l.id === 1600 || l.id === 1601) && l.x === 2597);
                    if (door) await q.opLoc(door, 1);
                    await q.waitUntil(() => x() >= 2597, 8);
                }
            }
            if (needLockpick) {
                await q.walk('to yanille web s15', [{ x: 2569, z: 3117, tol: 1 }]);
                for (let w = 0; w < 8 && z() < 3119; w++) {
                    const web = q.findLoc(l => l.id === 733 && Math.abs(l.x - 2569) <= 1 && l.z === 3118);
                    if (web) {
                        if (q.has(946)) await q.useOnLoc(946, web);
                        else await q.opLoc(web, 1);
                        await waitTicks(q.s, 2);
                        continue;
                    }
                    await q.s.direct({ type: 'walkTo', x: 2569, z: 3121, running: true, reason: 'SDK' });
                    await q.waitUntil(() => z() >= 3119, 6);
                }
                for (let i = 0; i < 6 && z() < 9000; i++) {
                    const st = q.findLoc(l => l.id === 1733 || (/stair/i.test(l.name) && l.z === 3122));
                    if (st) await q.opLoc(st, 1);
                    await q.waitUntil(() => z() > 9000, 8);
                }
                await q.walk('to balancing ledge3', [{ x: 2580, z: 9520, tol: 0 }]);
                for (let i = 0; i < 8 && z() >= 9518; i++) {
                    await q.guard('balancing ledge3');
                    if (z() > 9550) {
                        // Slipped into pit at 2578,9580 -> take stairs back up 2578,9584 -> 2567,9524
                        await q.walk('pit stairs', [{ x: 2578, z: 9583, tol: 1 }]);
                        const pst = q.findLoc(l => l.id === 2316 || (/stair/i.test(l.name) && l.z === 9584));
                        if (pst) await q.opLoc(pst, 1);
                        await q.waitUntil(() => z() < 9550, 8);
                        await q.walk('back to ledge3', [{ x: 2580, z: 9520, tol: 0 }]);
                    }
                    const ledge = q.findLoc(l => l.id === 2303 || (/balancing ledge/i.test(l.name) && l.x === 2580 && l.z === 9519));
                    if (ledge) await q.opLoc(ledge, 1);
                    await q.waitUntil(() => z() <= 9514 || z() > 9550, 10);
                }
                if (z() > 9514) throw new Error('Failed Yanille balancing ledge');
                await q.walk('to monkeybars north', [{ x: 2599, z: 9495, tol: 1 }]);
                for (let i = 0; i < 6 && z() > 9490; i++) {
                    await q.guard('monkeybars yanille');
                    const bars = q.findLoc(l => l.id === 2321 && l.z === 9494) ?? q.findLoc(l => /monkeybars/i.test(l.name) && l.z === 9494);
                    if (bars) await q.opLoc(bars, 1);
                    await q.waitUntil(() => z() <= 9490, 10);
                }
                if (z() > 9490) throw new Error('Failed Yanille monkeybars');
                await q.walk('to yanille stairs down', [
                    { x: 2610, z: 9484, tol: 2 },
                    { x: 2620, z: 9495, tol: 1 },
                ]);
                for (let i = 0; i < 6 && z() < 9560; i++) {
                    const st2 = q.findLoc(l => l.id === 1728 || (/stair/i.test(l.name) && l.x === 2620 && l.z === 9497));
                    if (st2) await q.opLoc(st2, 1);
                    await q.waitUntil(() => z() >= 9560, 8);
                }
                if (z() < 9560) throw new Error('Failed Yanille stairs down');
                await q.walk('to lockpick spawn', [{ x: 2615, z: 9571, tol: 1 }]);
                await pickupSafeGroundItem(q, s15LootGuard, [ID.lockpick], {
                    extraAllowlist: [{ id: ID.lockpick, x: 2615, z: 9571, level: 0 }],
                    timeoutTicks: 180,
                });
                if (!q.has(ID.lockpick)) throw new Error('Failed to pick up Lockpick');
                // Yanille Dungeon Chaos Druids (z=9571..9585): farm >= 10 Law pre-Shilo if Magic Guild hit stock=0
                if (totalCount(ID.law) < 10) {
                    await fastKillAndLoot(q, {
                        label: 'yanille-law-druids-s15',
                        guard: s15LootGuard,
                        npcFilter: n => /^chaos druid$/i.test(n.name ?? ''),
                        lootIds: [ID.law],
                        stackableIds: new Set([ID.law]),
                        done: () => totalCount(ID.law) >= 10,
                        recenter: { x: 2615, z: 9578, radius: 6 },
                        maxLootDist: 10,
                        maxTicks: 1800,
                    });
                }
                const fallyLockRes = await safeTeleWithStaff(q, 'fally tele post lockpick', 'magic:falador_teleport', 2965, 3380, {
                    walkFallback: false,
                    required: false,
                });
                if (!fallyLockRes.ok) {
                    const ardyLockRes = await safeTeleWithStaff(q, 'ardy tele post lockpick', 'magic:ardougne_teleport', 2662, 3305, {
                        walkFallback: false,
                        required: false,
                    });
                    if (!ardyLockRes.ok && z() > 9000) {
                        await q.walk('to yanille stairs up exit', [{ x: 2620, z: 9565, tol: 1 }]);
                        for (let i = 0; i < 6 && z() > 9550; i++) {
                            const st2 = q.findLoc(l => /stair/i.test(l.name) && Math.abs(l.x - 2620) <= 2 && Math.abs(l.z - 9565) <= 2);
                            if (st2) await q.opLoc(st2, q.opIndex(st2, /up/i) || 1);
                            await q.waitUntil(() => z() < 9550, 8);
                        }
                        await q.walk('to monkeybars south exit', [{ x: 2599, z: 9490, tol: 1 }]);
                        for (let i = 0; i < 6 && z() < 9494; i++) {
                            const bars = q.findLoc(l => /monkeybars/i.test(l.name) && Math.abs(l.z - 9494) <= 2);
                            if (bars) await q.opLoc(bars, 1);
                            await q.waitUntil(() => z() >= 9494, 10);
                        }
                        await q.walk('to ledge south exit', [{ x: 2580, z: 9514, tol: 1 }]);
                        for (let i = 0; i < 6 && z() < 9518; i++) {
                            const ledge = q.findLoc(l => /balancing ledge/i.test(l.name) && Math.abs(l.z - 9519) <= 2);
                            if (ledge) await q.opLoc(ledge, 1);
                            await q.waitUntil(() => z() >= 9518, 10);
                        }
                        await q.walk('to yanille exit stairs up', [{ x: 2569, z: 9522, tol: 1 }]);
                        for (let i = 0; i < 6 && z() > 9000; i++) {
                            const st = q.findLoc(l => /stair|ladder/i.test(l.name) && Math.abs(l.x - 2569) <= 2 && Math.abs(l.z - 9522) <= 2);
                            if (st) await q.opLoc(st, 1);
                            await q.waitUntil(() => z() < 9000, 8);
                        }
                    }
                }
            }
        }

        // Bank coins/soul/lockpick & blow Unpowered Orb + buy Rune Pick + Smith Rune Axe
        await goBank('to bank pre-heroes');
        await depositAllExceptIds(q, new Set([ID.coins, ID.law, ID.air, ID.water, ID.fire, ID.nature, ...staffPackIds()]));

        if (needOrb) {
            const hasBankMolten = bankCount(ID.moltenGlass) > 0;
            const hasBankSoda = bankCount(ID.sodaAsh) > 0;
            const hasBankSand = bankCount(ID.bucketSand) > 0;
            const hasBankBucket = bankCount(ID.bucket) > 0;
            const orbLaw = Math.min(Math.max(0, 6 - q.cnt(ID.law)), bankCount(ID.law));
            const orbAir = Math.min(Math.max(0, 20 - q.cnt(ID.air)), bankCount(ID.air));
            const orbWater = Math.min(Math.max(0, 6 - q.cnt(ID.water)), bankCount(ID.water));
            if (hasBankMolten) {
                await withdrawIds(q, [
                    { id: ID.glassPipe, amount: 1 },
                    { id: ID.moltenGlass, amount: 1 },
                ]);
                await closeBankChecked(q);
            } else {
                await withdrawIds(q, [
                    { id: ID.glassPipe, amount: 1 },
                    ...(hasBankSoda ? [{ id: ID.sodaAsh, amount: 1 }] : []),
                    ...(hasBankSand
                        ? [{ id: ID.bucketSand, amount: 1 }]
                        : hasBankBucket
                            ? [{ id: ID.bucket, amount: 1 }]
                            : []),
                    ...(orbLaw > 0 ? [{ id: ID.law, amount: orbLaw }] : []),
                    ...(orbAir > 0 ? [{ id: ID.air, amount: orbAir }] : []),
                    ...(orbWater > 0 ? [{ id: ID.water, amount: orbWater }] : []),
                ]);
                await closeBankChecked(q);
                if (!q.has(ID.bucketSand)) {
                    if (!q.has(ID.bucket)) throw new Error('Missing Bucket and Bucket of sand for replacement Unpowered orb');
                    await smartTravel(q, 'to yanille sandpit s15', { x: 2543, z: 3104, tol: 2 });
                    for (let k = 0; k < 6 && !q.has(ID.bucketSand); k++) {
                        await q.guard('fill sand s15');
                        const pit = q.findLoc(l => /sand\s*pit/i.test(l.name ?? ''));
                        if (pit) await q.useOnLoc(ID.bucket, pit);
                        await q.waitUntil(() => q.has(ID.bucketSand), 8);
                    }
                    if (!q.has(ID.bucketSand)) throw new Error('Failed filling Bucket of sand for Unpowered orb');
                }
                if (!q.has(ID.sodaAsh)) {
                    await smartTravel(q, 'to rellekka seaweed s15', { x: 2721, z: 3731, tol: 1 });
                    const seaweedAllow = [{ id: ID.seaweed, x: 2721, z: 3731, level: 0, radius: 24, label: 's15_rellekka_seaweed' }];
                    for (let sw = 0; sw < 25 && !q.has(ID.seaweed); sw++) {
                        await q.guard('rellekka seaweed s15');
                        await pickupSafeGroundItem(q, s15LootGuard, [ID.seaweed], {
                            maxDistance: 20,
                            timeoutTicks: 6,
                            extraAllowlist: seaweedAllow,
                        });
                        if (!q.has(ID.seaweed)) await waitTicks(q.s, 2);
                    }
                    if (!q.has(ID.seaweed)) throw new Error('Failed gathering Rellekka Seaweed for Unpowered orb');
                    await safeTeleWithStaff(q, 'camelot tele range s15', 'magic:camelot_teleport', 2757, 3477);
                    await q.walk('to catherby range seaweed s15', [{ x: 2817, z: 3444, tol: 2 }]);
                    for (let k = 0; k < 6 && !q.has(ID.sodaAsh); k++) {
                        await q.guard('cook seaweed s15');
                        const rng = q.findLoc(l => /range/i.test(l.name ?? '') && l.distance <= 8);
                        if (rng) await q.useOnLoc(ID.seaweed, rng);
                        await q.waitUntil(() => q.has(ID.sodaAsh), 8);
                    }
                    if (!q.has(ID.sodaAsh)) throw new Error('Failed making Soda ash on Catherby range');
                }
                await safeTeleWithStaff(q, 'fally tele glass orb s15', 'magic:falador_teleport', 2965, 3380);
                await q.walk('to fally furnace glass orb s15', [{ x: 2974, z: 3369, tol: 2 }]);
                for (let k = 0; k < 6 && !q.has(ID.moltenGlass); k++) {
                    await q.guard('smelt glass orb s15');
                    const fur = q.findLoc(l => /furnace/i.test(l.name ?? '')) ?? { id: 2781, x: 2975, z: 3368 };
                    await q.useOnLoc(ID.sodaAsh, fur);
                    await q.waitUntil(() => q.has(ID.moltenGlass), 10);
                }
                if (!q.has(ID.moltenGlass)) throw new Error('Failed smelting Molten glass for Unpowered orb');
            }
            await q.useOnItem(ID.glassPipe, ID.moltenGlass);
            await q.waitUntil(() => q.st()?.modalInterface > 0 || q.dialogOpen(), 8);
            const orbComp = componentId('skill_multi3:make1_c');
            await q.s.direct({ type: 'clickComponent', componentId: orbComp, reason: 'SDK' });
            await q.waitUntil(() => q.has(ID.unpoweredOrb), 10);
            if (!q.has(ID.unpoweredOrb)) throw new Error('Failed crafting Unpowered orb');
            await openNearestBank(q, 'bank orb');
            await depositAllExceptIds(q, new Set([ID.coins, ID.law, ID.air, ID.water, ID.fire, ID.nature, ...staffPackIds()]));
        }

        if (needPick || needAxe) {
            await closeBankChecked(q);
            if (needPick) {
                const upRes = await ensureBestPickaxe(q, {
                    preferNorthLadder: true,
                    dropObsolete: true,
                });
                if (!upRes.bestId && !hasAnyOwnedPickaxe(q)) {
                    throw new Error('Failed buying any pickaxe (Rune/Addy/Mith/Steel/Bronze) from Nurmof');
                }
            } else if (q.cheb(2965, 3380) > 80) {
                await safeTeleWithStaff(q, 'fally tele for heroes', 'magic:falador_teleport', 2965, 3380);
            }
            if (needAxe) {
                // Bank at Falador West (2946,3368) and evaluate bestPickId() only AFTER opening bank so 1275 Rune pickaxe is picked cleanly.
                await goBank('to fally west bank', { x: 2946, z: 3368 });
                await depositAllExceptIds(q, new Set([ID.law, ID.air, ID.water, ID.fire, ID.nature, ...staffPackIds()]));
                const axeMinePick = bestPickId();
                await withdrawIds(q, [
                    { id: axeMinePick, amount: 1 },
                    { id: ID.hammer, amount: 1 },
                    { id: ID.coal, amount: Math.min(8, bankCount(ID.coal)) },
                    ...(bankCount(ID.staffOfFire) > 0 || q.has(ID.staffOfFire) ? [{ id: ID.staffOfFire, amount: 1 }] : [{ id: ID.fire, amount: Math.min(10, q.cnt(ID.fire) + bankCount(ID.fire)) }]),
                ]);
                await closeBankChecked(q);
                if (q.has(ID.staffOfFire)) await equipById(q, ID.staffOfFire);
                await q.walk('to heroes door', [{ x: 2903, z: 3510, tol: 1 }]);
                for (let i = 0; i < 6 && x() > 2902; i++) {
                    const hd = q.findLoc(l => (l.id === 2624 || l.id === 2625) && l.x === 2902);
                    if (hd) await q.opLoc(hd, 1);
                    await q.waitUntil(() => x() <= 2901 || q.dialogOpen(), 8);
                    await closeDlg();
                }
                await q.walk('to heroes cellar ladder', [{ x: 2893, z: 3507, tol: 1 }]);
                for (let i = 0; i < 6 && z() < 9000; i++) {
                    const lad = q.findLoc(l => l.id === 1754 || (/ladder/i.test(l.name) && l.x === 2892 && l.z === 3507));
                    if (lad) await q.opLoc(lad, 1);
                    await q.waitUntil(() => z() > 9000, 8);
                }
                await q.walk('to heroes runite', [
                    { x: 2905, z: 9912, tol: 2 },
                    { x: 2922, z: 9912, tol: 2 },
                    { x: 2937, z: 9910, tol: 2 },
                    { x: 2937, z: 9896, tol: 2 },
                    { x: 2939, z: 9883, tol: 1 },
                ]);
                q.milestone('heroes runite mining');
                const runiteRockFilter = (l: any) => (l.id === 2106 || l.id === 2107) && l.x >= 2936 && l.x <= 2942;
                const hasRuniteUp = () => (q.st()?.nearbyLocs ?? []).some((l: any) => l.reachable !== false && runiteRockFilter(l));
                if (hasRuniteUp()) {
                    await fastMineRock(q, {
                        label: 'mine-runite-s15-initial',
                        rockFilter: runiteRockFilter,
                        oreId: ID.runiteOre,
                        done: () => q.has(ID.runiteOre),
                        maxTicks: 120,
                        waitTicksPerSwing: 6,
                    });
                }
                if (q.cnt(ID.coal) < 8) {
                    await q.walk('to heroes coal', [{ x: 2940, z: 9895, tol: 2 }]);
                    await fastMineRock(q, {
                        label: 'mine-heroes-coal-s15',
                        rockFilter: l => (l.id === 2096 || l.id === 2097) && l.x >= 2938 && l.x <= 2944 && l.z >= 9888 && l.z <= 9902,
                        oreId: ID.coal,
                        done: () => q.cnt(ID.coal) >= 8,
                        maxTicks: 260,
                    });
                    if (q.cnt(ID.coal) < 8) throw new Error(`Failed mining 8 Coal in Heroes basement (${q.cnt(ID.coal)}/8)`);
                }
                if (!q.has(ID.runiteOre)) {
                    await q.walk('back heroes runite', [{ x: 2939, z: 9883, tol: 1 }]);
                    await fastMineRock(q, {
                        label: 'mine-runite-s15',
                        rockFilter: runiteRockFilter,
                        oreId: ID.runiteOre,
                        done: () => q.has(ID.runiteOre),
                        maxTicks: 2600,
                        waitTicksPerSwing: 6,
                    });
                }
                if (!q.has(ID.runiteOre)) throw new Error('Failed to mine Runite ore in Heroes basement');
                q.milestone('superheat runite bar');
                // Superheat 1 Runite Ore + 8 Coal -> 1 Runite Bar
                const shComp = componentId('magic:superheat_item');
                for (let i = 0; i < 4 && !q.has(ID.runiteBar); i++) {
                    const slot = q.slot(ID.runiteOre);
                    if (slot === undefined) break;
                    const fireStaffEquipped = (q.st()?.equipment ?? []).some((e: any) => e?.id === ID.staffOfFire);
                    if (!fireStaffEquipped && q.cnt(ID.fire) < 4 && q.has(ID.staffOfFire)) await equipById(q, ID.staffOfFire);
                    const hasFire = q.cnt(ID.fire) >= 4 || (q.st()?.equipment ?? []).some((e: any) => e?.id === ID.staffOfFire);
                    if (!q.has(ID.nature) || !hasFire) throw new Error(`Missing runes for Runite Superheat (nat=${q.cnt(ID.nature)} fire=${q.cnt(ID.fire)})`);
                    await q.s.direct({ type: 'spellOnItem', slot, spellComponent: shComp, reason: 'SDK' });
                    await q.waitUntil(() => q.has(ID.runiteBar), 6);
                }
                if (!q.has(ID.runiteBar)) throw new Error('Failed Superheat Runite bar');
                await q.walk('to heroes basement ladder up', [
                    { x: 2937, z: 9896, tol: 2 },
                    { x: 2937, z: 9910, tol: 2 },
                    { x: 2922, z: 9912, tol: 2 },
                    { x: 2905, z: 9912, tol: 2 },
                    { x: 2893, z: 9907, tol: 1 },
                ]);
                for (let i = 0; i < 6 && z() > 9000; i++) {
                    const lad = q.findLoc(l => l.id === 1757 || (/ladder/i.test(l.name) && l.x === 2892 && l.z === 9907));
                    if (lad) await q.opLoc(lad, 1);
                    await q.waitUntil(() => z() < 9000, 8);
                }
                // Exit Heroes Guild -> Doric's Anvil (2950, 3451)
                await q.walk('to heroes exit', [{ x: 2901, z: 3510, tol: 1 }]);
                for (let i = 0; i < 6 && x() <= 2902; i++) {
                    const hd = q.findLoc(l => (l.id === 2624 || l.id === 2625) && l.x === 2902);
                    if (hd) await q.opLoc(hd, 1);
                    await q.waitUntil(() => x() > 2902 || q.dialogOpen(), 8);
                    await closeDlg();
                }
                await q.walk('to dorics door', [{ x: 2949, z: 3450, tol: 1 }]);
                for (let i = 0; i < 6 && x() < 2950; i++) {
                    const dd = q.findLoc(l => l.id === 1530 && l.x === 2949 && l.z === 3450);
                    if (dd) await q.opLoc(dd, 1);
                    await q.waitUntil(() => x() >= 2950, 6);
                    if (x() < 2950) {
                        await q.s.direct({ type: 'walkTo', x: 2951, z: 3450, running: true, reason: 'SDK' });
                        await q.waitUntil(() => x() >= 2950, 6);
                    }
                }
                const recipe = smithRecipe(ID.runeAxe);
                for (let i = 0; i < 4 && !q.has(ID.runeAxe); i++) {
                    const anvil = q.findLoc(l => /anvil/i.test(l.name) && Math.abs(l.x - 2950) <= 3);
                    const barSlot = q.slot(ID.runiteBar);
                    if (!anvil || barSlot === undefined) break;
                    await q.s.sdk.sendUseItemOnLoc(barSlot, anvil.x, anvil.z, anvil.id);
                    await q.waitUntil(() => q.st()?.modalInterface === SMITHING_INTERFACE, 8);
                    if (q.st()?.modalInterface === SMITHING_INTERFACE) {
                        await q.s.sdk.sendClickComponentWithOption(recipe.component, 1, recipe.slot);
                        await q.waitUntil(() => q.has(ID.runeAxe), 8);
                    }
                }
                if (!q.has(ID.runeAxe)) throw new Error('Failed smithing Rune Axe');
                for (let i = 0; i < 6 && x() >= 2950; i++) {
                    const dd = q.findLoc(l => l.id === 1530 && l.x === 2949 && l.z === 3450);
                    if (dd) await q.opLoc(dd, 1);
                    await q.waitUntil(() => x() < 2950, 6);
                    if (x() >= 2950) {
                        await q.s.direct({ type: 'walkTo', x: 2948, z: 3450, running: true, reason: 'SDK' });
                        await q.waitUntil(() => x() < 2950, 6);
                    }
                }
                await goBank('to fally west bank post-axe', { x: 2946, z: 3368 });
                await unequipAll();
                await depositAllExceptIds(q, new Set([]));
            }
        }

        // Gold Bars via Ring of dueling -> Al Kharid Mine + Furnace wearing Goldsmith Gauntlets (0 Nature runes), fallback Brimhaven + Superheat
        if (goldBarsNeed > 0) {
            await goBank('to bank pre-gold');
            await depositAllExceptIds(q, new Set([]));
            const goldPick = bestPickId();
            const goldDuelRing = DUELING_IDS.find(id => bankCount(id) > 0);
            if (goldDuelRing) {
                await withdrawIds(q, [
                    { id: goldDuelRing, amount: 1 },
                    { id: goldPick, amount: 1 },
                    ...(bankCount(ID.goldsmithGauntlets) > 0 ? [{ id: ID.goldsmithGauntlets, amount: 1 }] : []),
                    { id: ID.law, amount: Math.min(5, bankCount(ID.law)) },
                    { id: ID.air, amount: Math.min(20, bankCount(ID.air)) },
                    ...staffPackIds().map(id => ({ id, amount: 1 })),
                ]);
                await closeBankChecked(q);
                if (q.has(ID.goldsmithGauntlets)) await equipById(q, ID.goldsmithGauntlets);
                await rubTeleportJewellery(q, DUELING_IDS, /duel arena/i, { x: 3315, z: 3235, tol: 14 });
                await q.walk('to al kharid gold rocks', [{ x: 3294, z: 3287, tol: 3 }]);
                await fastMineRock(q, {
                    label: 'mine al kharid gold',
                    rockFilter: l => (l.id === 2098 || l.id === 2099) && l.reachable !== false,
                    oreId: ID.goldOre,
                    done: () => q.cnt(ID.goldOre) >= goldBarsNeed || q.inv().length >= 28,
                    maxTicks: 240,
                    waitTicksPerSwing: 14,
                });
                await q.walk('to al kharid furnace gold', [{ x: 3274, z: 3186, tol: 2 }]);
                const furn = () => q.findLoc(l => /furnace/i.test(l.name ?? '')) ?? { id: 11666, x: 3276, z: 3186 };
                for (let s = 0; s < 12 && q.has(ID.goldOre) && q.cnt(ID.goldBar) < goldBarsNeed; s++) {
                    const b0 = q.cnt(ID.goldBar);
                    await q.useOnLoc(ID.goldOre, furn());
                    await q.waitUntil(() => q.cnt(ID.goldBar) > b0 || !q.has(ID.goldOre), 10);
                }
                if (q.cnt(ID.goldBar) < goldBarsNeed) throw new Error(`Failed smelting Al Kharid Gold bars: ${q.cnt(ID.goldBar)}`);
                await goBank('to al kharid bank post gold', { x: 3269, z: 3167 });
                await unequipAll();
                await depositAllExceptIds(q, new Set([]));
            } else {
                await withdrawIds(q, [
                    { id: ID.coins, amount: Math.min(1000, bankCount(ID.coins)) },
                    { id: goldPick, amount: 1 },
                    ...(bankCount(ID.goldsmithGauntlets) > 0 ? [{ id: ID.goldsmithGauntlets, amount: 1 }] : []),
                    ...(bankCount(ID.staffOfFire) > 0 || q.has(ID.staffOfFire) ? [{ id: ID.staffOfFire, amount: 1 }] : [{ id: ID.fire, amount: Math.min((goldBarsNeed + 2) * 4, bankCount(ID.fire)) }]),
                    { id: ID.nature, amount: Math.min(goldBarsNeed + 2, bankCount(ID.nature)) },
                    { id: ID.law, amount: Math.min(10, bankCount(ID.law)) },
                    { id: ID.water, amount: Math.min(10, bankCount(ID.water)) },
                    { id: ID.air, amount: Math.min(20, bankCount(ID.air)) },
                    ...staffPackIds().map(id => ({ id, amount: 1 })),
                ]);
                await closeBankChecked(q);
                if (q.has(ID.goldsmithGauntlets)) await equipById(q, ID.goldsmithGauntlets);
                if (q.has(ID.staffOfFire)) await equipById(q, ID.staffOfFire);
                if (q.cheb(2679, 3275) > 80) {
                    await safeTeleWithStaff(q, 'ardy tele for gold rocks', 'magic:ardougne_teleport', 2662, 3305);
                }
                await q.walk('to barnaby gold', [{ x: 2679, z: 3275, tol: 2 }]);
                await sailToBrimhaven('brimhaven');
                await q.walk('to brimhaven gold rocks', [{ x: 2734, z: 3225, tol: 2 }]);
                const shComp = componentId('magic:superheat_item');
                const ensureGoldSuperheatRunes = async () => {
                    const fireStaffEq = (q.st()?.equipment ?? []).some((e: any) => e?.id === ID.staffOfFire);
                    if (!fireStaffEq && q.cnt(ID.fire) < 4 && q.has(ID.staffOfFire)) await equipById(q, ID.staffOfFire);
                    const hasFire = q.cnt(ID.fire) >= 4 || (q.st()?.equipment ?? []).some((e: any) => e?.id === ID.staffOfFire);
                    if (!q.has(ID.nature) || !hasFire) {
                        throw new Error(`Missing runes for Gold Superheat (nat=${q.cnt(ID.nature)} fire=${q.cnt(ID.fire)})`);
                    }
                };
                for (let t = 0; t < 240 && q.cnt(ID.goldBar) < goldBarsNeed; t++) {
                    await q.guard('mine gold ore');
                    if (q.has(ID.goldOre)) {
                        await ensureGoldSuperheatRunes();
                        const prevBars = q.cnt(ID.goldBar);
                        await q.s.direct({ type: 'spellOnItem', slot: q.slot(ID.goldOre)!, spellComponent: shComp, reason: 'SDK' });
                        await q.waitUntil(() => q.cnt(ID.goldBar) > prevBars || !q.has(ID.goldOre), 5);
                        continue;
                    }
                    const rock = q.findLoc(l => (l.id === 2098 || l.id === 2099) && Math.abs(l.x - 2733) <= 4 && Math.abs(l.z - 3225) <= 4);
                    if (rock) {
                        await q.opLoc(rock, 1);
                        await q.waitUntil(() => q.has(ID.goldOre), 12);
                        if (q.has(ID.goldOre)) {
                            await ensureGoldSuperheatRunes();
                            const prevBars = q.cnt(ID.goldBar);
                            await q.s.direct({ type: 'spellOnItem', slot: q.slot(ID.goldOre)!, spellComponent: shComp, reason: 'SDK' });
                            await q.waitUntil(() => q.cnt(ID.goldBar) > prevBars || !q.has(ID.goldOre), 5);
                        }
                    } else {
                        await waitTicks(q.s, 1);
                    }
                }
                if (q.cnt(ID.goldBar) < goldBarsNeed) throw new Error(`Failed mining/superheating Gold bars: ${q.cnt(ID.goldBar)}`);
                if (x() >= 2730 && z() <= 3250) {
                    await safeTeleWithStaff(q, 'varrock tele post gold', 'magic:varrock_teleport', 3213, 3424, {
                        onFallbackWalk: sailBrimhavenToArdy,
                    });
                }
                await openNearestBank(q, 's15 post gold bank');
                await unequipAll();
                await depositAllExceptIds(q, new Set([]));
            }
        }

        // =====================================================================
        // 2. Prep Part A -> Legends Guild Start -> Obli Supplies -> Seg A
        // =====================================================================
        const GEM_PAIRS: Array<[number, number]> = [
            [ID.opal, ID.uncutOpal],
            [ID.jade, ID.uncutJade],
            [ID.topaz, ID.uncutTopaz],
            [ID.sapphire, ID.uncutSapphire],
            [ID.emerald, ID.uncutEmerald],
            [ID.ruby, ID.uncutRuby],
            [ID.diamond, ID.uncutDiamond],
        ];
        await openNearestBank(q, 's15 pre-partA bank');
        await unequipAll();
        await depositAllExceptIds(q, new Set([]));
        const hasAnyBowl =
            bankCount(ID.goldBowl) > 0 ||
            bankCount(ID.blessedBowl) > 0 ||
            bankCount(ID.blessedBowlPure) > 0;
        const alreadyHasPartCGear =
            bankCount(ID.yommiSeedsGerm) > 0 &&
            (bankCount(ID.blessedBowl) > 0 || bankCount(ID.blessedBowlPure) > 0) &&
            bankCount(ID.radimusNotesComp) > 0 &&
            bankCount(ID.bullroarer) > 0 &&
            bankCount(ID.machete) > 0 &&
            bankCount(ID.shark) >= 24 &&
            bankCount(ID.law) >= 10;
        const alreadyHasPartBGear =
            hasAnyBowl &&
            bankCount(ID.radimusNotesComp) > 0 &&
            bankCount(ID.bullroarer) > 0 &&
            bankCount(ID.machete) > 0 &&
            bankCount(ID.shark) >= 32 &&
            bankCount(ID.law) >= 10;
        const bestHead = [ID.berserkerHelm, ID.runeFullHelm, ID.blackFullHelm].find(id => bankCount(id) > 0);
        const bestAmmy = [ID.amuletPower, ID.amuletStr, ID.amuletAcc].find(id => bankCount(id) > 0);
        const bestWep = [ID.dragonLong, ID.dragonMace, ID.excalibur].find(id => bankCount(id) > 0);
        const bestBody = [ID.runePlatebody, ID.blackPlatebody].find(id => bankCount(id) > 0);
        const bestLegs = [ID.runePlatelegs, ID.blackPlatelegs].find(id => bankCount(id) > 0);
        if (alreadyHasPartCGear) {
            q.milestone('legends resume part C');
            const hasShieldC = bankCount(ID.antiDragonShield) > 0;
            const hasBootsC = bankCount(ID.climbingBoots) > 0;
            await withdrawIds(q, [
                ...(bestHead ? [{ id: bestHead, amount: 1 }] : []),
                ...(bestAmmy ? [{ id: bestAmmy, amount: 1 }] : []),
                ...(bestWep ? [{ id: bestWep, amount: 1 }] : []),
                ...(hasShieldC ? [{ id: ID.antiDragonShield, amount: 1 }] : []),
                ...(bestBody ? [{ id: bestBody, amount: 1 }] : []),
                ...(bestLegs ? [{ id: bestLegs, amount: 1 }] : []),
                ...(hasBootsC ? [{ id: ID.climbingBoots, amount: 1 }] : []),
            ]);
            await closeBankChecked(q);
            await equipArmor();
            await openNearestBank(q, 's15 resume partC kit bank');
            await depositAllExceptIds(q, new Set([]));
            const cBowlId = bankCount(ID.blessedBowlPure) > 0 ? ID.blessedBowlPure : ID.blessedBowl;
            const cPickId = bestPickId();
            const cVialWater = bankCount(ID.vialWater) > 0;
            const cRope = bankCount(ID.rope) > 0;
            const cOrb = bankCount(ID.unpoweredOrb) > 0;
            const cWaterAmt = Math.min(45, bankCount(ID.water));
            const cCosmicAmt = Math.min(10, bankCount(ID.cosmic));
            const cLawAmt = Math.min(25, bankCount(ID.law));
            const cAirAmt = Math.min(80, bankCount(ID.air));
            await withdrawIds(q, [
                { id: ID.radimusNotesComp, amount: 1 },
                { id: ID.yommiSeedsGerm, amount: Math.min(3, bankCount(ID.yommiSeedsGerm)) },
                { id: ID.bullroarer, amount: 1 },
                { id: cBowlId, amount: 1 },
                { id: ID.runeAxe, amount: 1 },
                { id: ID.machete, amount: 1 },
                { id: ID.lockpick, amount: 1 },
                { id: cPickId, amount: 1 },
                { id: ID.coins, amount: Math.min(1000, bankCount(ID.coins)) },
                ...(cVialWater ? [{ id: ID.vialWater, amount: 1 }] : []),
                ...(cRope ? [{ id: ID.rope, amount: 1 }] : []),
                ...(cOrb ? [{ id: ID.unpoweredOrb, amount: 1 }] : []),
                ...(cWaterAmt > 0 ? [{ id: ID.water, amount: cWaterAmt }] : []),
                ...(cCosmicAmt > 0 ? [{ id: ID.cosmic, amount: cCosmicAmt }] : []),
                ...(cLawAmt > 0 ? [{ id: ID.law, amount: cLawAmt }] : []),
                ...(cAirAmt > 0 ? [{ id: ID.air, amount: cAirAmt }] : []),
                ...staffPackIds().map(id => ({ id, amount: 1 })),
            ]);
            await withdrawAnti();
            await withdrawPrayerPots(2);
            await withdrawFoodPack(Math.max(0, Math.min(6, 26 - q.inv().length)));
            await closeBankChecked(q);
            if (prayerPts() < 75) await rechargePrayerAtSeers();
            if (!(x() >= 2740 && x() <= 2900 && z() >= 2900 && z() <= 3250)) {
                await sailAndRideToShilo('resume partC');
            }
            await exitShilo();
        } else {
        if (alreadyHasPartBGear) {
            q.milestone('legends resume part B');
            const alreadyInShilo = x() >= 2815 && x() <= 2867 && z() >= 2947 && z() <= 3000;
            const needTravelRunes = !alreadyInShilo;
            const hasShield = bankCount(ID.antiDragonShield) > 0;
            const hasBoots = bankCount(ID.climbingBoots) > 0;
            await withdrawIds(q, [
                ...(bestHead ? [{ id: bestHead, amount: 1 }] : []),
                ...(bestAmmy ? [{ id: bestAmmy, amount: 1 }] : []),
                ...(bestWep ? [{ id: bestWep, amount: 1 }] : []),
                ...(hasShield ? [{ id: ID.antiDragonShield, amount: 1 }] : []),
                ...(bestBody ? [{ id: bestBody, amount: 1 }] : []),
                ...(bestLegs ? [{ id: bestLegs, amount: 1 }] : []),
                ...(hasBoots ? [{ id: ID.climbingBoots, amount: 1 }] : []),
                ...(needTravelRunes
                    ? [
                        { id: ID.coins, amount: Math.min(1000, bankCount(ID.coins)) },
                        { id: ID.law, amount: Math.min(10, bankCount(ID.law)) },
                        { id: ID.air, amount: Math.min(50, bankCount(ID.air)) },
                        { id: ID.water, amount: Math.min(15, bankCount(ID.water)) },
                        ...staffPackIds().map(id => ({ id, amount: 1 })),
                    ]
                    : []),
            ]);
            await closeBankChecked(q);
            await equipArmor();
            if (!alreadyInShilo) {
                await sailAndRideToShilo('resume partB');
                await enterShilo();
            }
            await goBank('to shilo bank pre-partB', { x: 2852, z: 2955 });
        } else {
        await withdrawIds(q, [
            ...(q.has(ID.radimusNotesComp) || q.has(ID.radimusNotes)
                ? []
                : bankCount(ID.radimusNotesComp) > 0
                    ? [{ id: ID.radimusNotesComp, amount: 1 }]
                    : bankCount(ID.radimusNotes) > 0
                        ? [{ id: ID.radimusNotes, amount: 1 }]
                        : []),
            { id: ID.coins, amount: Math.min(2000, bankCount(ID.coins)) },
            ...(bestHead ? [{ id: bestHead, amount: 1 }] : []),
            ...(bestAmmy ? [{ id: bestAmmy, amount: 1 }] : []),
            ...(bestWep ? [{ id: bestWep, amount: 1 }] : []),
            ...(bankCount(ID.antiDragonShield) > 0 ? [{ id: ID.antiDragonShield, amount: 1 }] : []),
            ...(bestBody ? [{ id: bestBody, amount: 1 }] : []),
            ...(bestLegs ? [{ id: bestLegs, amount: 1 }] : []),
            { id: ID.climbingBoots, amount: 1 },
            { id: ID.runeAxe, amount: 1 },
            ...(bankCount(ID.machete) > 0 && !q.has(ID.machete) ? [{ id: ID.machete, amount: 1 }] : []),
            { id: ID.law, amount: Math.min(10, bankCount(ID.law)) },
            { id: ID.air, amount: Math.min(50, bankCount(ID.air)) },
            { id: ID.water, amount: Math.min(15, bankCount(ID.water)) },
        ]);
        await withdrawAnti();
        await withdrawFoodPack(6);
        await closeBankChecked(q);
        await equipArmor();

        if (!q.has(ID.radimusNotes) && !q.has(ID.radimusNotesComp)) {
            if (!insideCourtyard()) {
                await walk('to legends gate', { x: 2728, z: 3348 }, 1);
                await must('guard', drive(
                    'guard',
                    [/^What is this place\?$/, /^Can I go on the quest\?$/, /^Yes, I'd like to talk to Grand Vizier Erkle\.$/],
                    () => insideCourtyard() && !open(),
                    160,
                    () => {
                        const n = npcsOf(NPC_ID.guards).sort((a, b) => a.distance - b.distance)[0];
                        return n ? q.talkTo(n) : undefined;
                    },
                ));
            }
            await enterLegendsStudy();
            await must('radimus start', drive(
                'radimus',
                [/^Yes actually, what's involved\?$/, /^Yes, it sounds great!$/],
                () => q.has(ID.radimusNotes) && !open(),
                120,
                () => {
                    const n = npcsOf([NPC_ID.radimus])[0];
                    return n ? q.talkTo(n) : undefined;
                },
            ));
            for (let k = 0; k < 8 && !q.has(ID.machete); k++) {
                await q.guard('cupboard');
                const openC = q.findLoc((l: any) => l.x === LOC.cupboard.x && l.z === LOC.cupboard.z && l.id === 2886);
                await q.s.direct({ type: 'walkTo', x: 2725, z: k % 2 ? 3371 : 3370, running: true, reason: 'SDK' });
                await q.waitUntil(() => q.near(2725, k % 2 ? 3371 : 3370, 0), 4);
                await q.opLoc(openC ?? live(LOC.cupboard), openC ? 2 : 1);
                await q.waitUntil(() => q.has(ID.machete) || open() || (!openC && !!q.findLoc((l: any) => l.id === 2886)), 8);
                if (open()) await shut();
            }
            if (!q.has(ID.machete)) throw new Error('no machete');
            await exitLegendsStudy(2728, 3350);
            await opUntil('gate out', LOC.gate, 1, () => z() <= 3349, [], 40, 6);
        }

        // =====================================================================
        // 2B. Pre-Shilo Merge (Cut 7 Gems + 32 Sharks + Seers Altar BEFORE 1st Shilo Crossing;
        //     Gold Bowl unlocks only AFTER gujuo water per smithing.rs2:73!)
        // =====================================================================
        const preShiloBank = q.cheb(2809, 3441) < q.cheb(2725, 3493)
            ? { x: 2809, z: 3441 }
            : { x: 2725, z: 3493 };
        await q.walk('to pre-shilo bank', [{ x: preShiloBank.x, z: preShiloBank.z, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([ID.radimusNotes, ID.radimusNotesComp, ID.machete]));
        await ensureBankSharks(32, { x: 2809, z: 3441 });

        const uncutToCut = GEM_PAIRS.filter(([cutId, uncutId]) => bankCount(cutId) === 0 && bankCount(uncutId) > 0);
        if (uncutToCut.length > 0) {
            await withdrawIds(q, [
                { id: ID.chisel, amount: 1 },
                ...uncutToCut.map(([, uncutId]) => ({ id: uncutId, amount: Math.min(4, bankCount(uncutId)) })),
            ]);
            await closeBankChecked(q);
            for (const [cutId, uncutId] of uncutToCut) {
                while (!q.has(cutId) && q.has(uncutId)) {
                    const u0 = q.cnt(uncutId);
                    await q.useOnItem(ID.chisel, uncutId);
                    await q.waitUntil(() => q.cnt(uncutId) < u0, 6);
                }
            }
            await openBankChecked(q);
            await depositAllExceptIds(q, new Set([ID.radimusNotes, ID.radimusNotesComp, ID.machete]));
        }

        // Gate single shilo crossing on >= 10 Law (Runecraft-first warchest)
        if (bankCount(ID.law) < 10) {
            await ensureTransportWarchest(q, {
                minLaw: skillLvl(q, 'Magic') >= 66 ? 50 : 0,
                targetLaw: 300,
                ensureStaves: true,
                reopenBank: true,
            });
        }
        if (bankCount(ID.law) < 10) {
            await acquireLawRunes(q, {
                minLaw: 10,
                targetLaw: 150,
                skipMagicGuild: true,
                reopenBank: true,
            });
            await goBank('to seers bank post law gate s15', { x: 2725, z: 3493 });
            await depositAllExceptIds(q, new Set([ID.radimusNotes, ID.radimusNotesComp, ID.machete]));
        }

        // Withdraw Part A loadout (shared bank holds Gold bowl + Cut 7 gems + Sharks for immediate Shilo Bank swap!)
        await withdrawIds(q, [
            ...(q.has(ID.radimusNotes) || q.has(ID.radimusNotesComp) ? [] : [{ id: ID.radimusNotes, amount: 1 }]),
            ...(q.has(ID.machete) ? [] : [{ id: ID.machete, amount: 1 }]),
            { id: ID.coins, amount: Math.min(2000, bankCount(ID.coins)) },
            ...(bestHead ? [{ id: bestHead, amount: 1 }] : []),
            ...(bestAmmy ? [{ id: bestAmmy, amount: 1 }] : []),
            ...(bestWep ? [{ id: bestWep, amount: 1 }] : []),
            ...(bankCount(ID.antiDragonShield) > 0 ? [{ id: ID.antiDragonShield, amount: 1 }] : []),
            ...(bestBody ? [{ id: bestBody, amount: 1 }] : []),
            ...(bestLegs ? [{ id: bestLegs, amount: 1 }] : []),
            { id: ID.climbingBoots, amount: 1 },
            { id: ID.runeAxe, amount: 1 },
            { id: ID.law, amount: Math.min(10, bankCount(ID.law)) },
            { id: ID.air, amount: Math.min(50, bankCount(ID.air)) },
            { id: ID.water, amount: Math.min(15, bankCount(ID.water)) },
            ...staffPackIds().map(id => ({ id, amount: 1 })),
        ]);
        const needVialWaterObli = bankCount(ID.vialWater) === 0;
        const needRopeObli = bankCount(ID.rope) === 0;
        await withdrawAnti();
        await withdrawFoodPack(6);
        await closeBankChecked(q);
        await equipArmor();
        await rechargePrayerAtSeers();

        // Single Sail Ardy -> Brimhaven -> Hajedy -> Shilo -> Obli (Papyrus + Charcoal)
        await safeTeleWithStaff(q, 'ardy tele single shilo', 'magic:ardougne_teleport', 2662, 3305);
        await walk('to barnaby', { x: 2681, z: 3275 }, 3);
        await must('barnaby', drive('barnaby', [/^yes please/i], () => q.lvl() === 1 && q.near(2775, 3234, 8), 60, () => {
            const n = npcsOf([NPC_ID.barnaby])[0];
            return n ? q.talkTo(n) : undefined;
        }));
        for (let i = 0; i < 8 && q.lvl() !== 0; i++) {
            await q.guard('plank');
            if (open()) { await shut(); continue; }
            const p = q.findLoc((l: any) => /^gangplank$/i.test(l.name));
            if (!p) { await q.waitTicks(2); continue; }
            await q.opLoc(p, q.opIndex(p, /cross/i));
            await q.waitUntil(() => q.lvl() === 0, 10);
        }
        await rideHajedyToShilo('single');
        await walk('to obli shilo', { x: 2824, z: 2959 }, 2);
        await buyShopResilient(q, /^obli$/i, [
            ...(q.cnt(ID.papyrus) < 4 ? [{ id: ID.papyrus, wantTotal: 4, stackable: false }] : []),
            ...(q.cnt(ID.charcoal) < 3 ? [{ id: ID.charcoal, wantTotal: 3, stackable: false }] : []),
        ]);
        // Pre-buy Vial of water & Rope at Obli when bank lacks them so Part B avoids a second Obli walk
        if ((needVialWaterObli || needRopeObli) && q.inv().length <= 25) {
            await buyShopResilient(q, /^obli$/i, [
                ...(needVialWaterObli ? [{ id: ID.vialWater, wantTotal: q.cnt(ID.vialWater) + 1, stackable: false }] : []),
                ...(needRopeObli ? [{ id: ID.rope, wantTotal: q.cnt(ID.rope) + 1, stackable: false }] : []),
            ]);
            if (q.has(ID.vialWater) || q.has(ID.rope)) {
                await goBank('bank pre-bought obli items', { x: 2852, z: 2955 });
                for (const id of [ID.vialWater, ID.rope]) {
                    const it = q.inv().find((e: any) => e.id === id);
                    if (it) { await q.s.bot.depositItem(it, -1); await waitTicks(q.s, 1); }
                }
                await closeBankChecked(q);
            }
        }
        await exitShilo();

        // Map 3 Kharazi sections -> Forester -> Bullroarer -> Gujuo rescue
        await walk('jungle edge', { x: 2866, z: 2941 }, 0);
        await hack('in 2866', 2866, -1, 2934);
        const mapHere = async (label: string) => {
            for (let k = 0; k < 8; k++) {
                if (q.has(ID.radimusNotesComp)) break;
                if (attackers().length) await fightOff(label);
                if (open()) await shut();
                const m = mark();
                await q.s.direct({ type: 'useInventoryItem', slot: q.slot(ID.radimusNotes)!, optionIndex: 2, reason: 'SDK' });
                await drive(label, [], () => q.has(ID.radimusNotesComp) || seen(/still have some sections|already completed this part/i, m), 25);
                if (q.has(ID.radimusNotesComp) || seen(/still have some sections|already completed this part/i, m)) { await shut(); return; }
            }
            if (!q.has(ID.radimusNotesComp) && label === 'west') throw new Error(`${label}: mapping failed`);
        };
        await mapHere('middle');
        await walk('east', { x: 2882, z: 2932 });
        await mapHere('east');
        await walk('west', { x: 2812, z: 2932 });
        await mapHere('west');
        if (!q.has(ID.radimusNotesComp)) throw new Error('Failed completing Radimus Notes');

        await walk('exit column', { x: 2819, z: 2936 });
        await hack('out 2819', 2819, 1, 2940);
        await dropIds([1511, ID.papyrus, ID.charcoal]);
        await must('forester', drive('forester', [/^Yes, go ahead make a copy!$/], () => q.has(ID.bullroarer) && !open(), 160, () => {
            const n = npcsOf(NPC_ID.foresters)[0];
            return n ? q.useOnNpc(ID.radimusNotesComp, n) : undefined;
        }, 8));

        await walk('entry column', { x: 2819, z: 2940 });
        await hack('in 2819', 2819, -1, 2936);
        await dropIds([1511]);
        const mRescue = mark();
        await gujuo(
            'gujuo rescue',
            { x: 2840, z: 2925 },
            [
                /^I was hoping to attract the attention of a native\.$/,
                /^I want to develop friendly relations with your people\.$/,
                /^Can you get your people together\?$/,
                /^What can we do instead then\?$/,
                /^How do we make the totem pole\?$/,
                /^I will release Ungadulu\.\.\.$/,
            ],
            () => seen(/Gujuo disappears into the Kharazi Jungle/i, mRescue) && !open(),
            600,
        );

        // =====================================================================
        // 3. Part B: Ungadulu -> Gujuo -> Gold Bowl -> Bless -> 7 Gems -> Book -> Fire Nezikchened -> Seeds
        // =====================================================================
        await enterCave('cave 1');
        await walk('fire wall', { x: 2787, z: 9326 }, 0);
        await opUntil(
            'ungadulu',
            LOC.fireWall,
            2,
            () => (q.s.sdk.getDialog()?.options ?? []).some((o: any) => /^Where do I get pure water from\?$/.test(o.text)) &&
                !(q.s.sdk.getDialog()?.options ?? []).some((o: any) => /^Who are you\?$/.test(o.text)),
            [/^Who are you\?$/],
            90,
            6,
        );
        await q.s.direct({ type: 'closeModal', reason: 'SDK' });
        await q.waitTicks(1);
        await leaveCave();

        const mWater = mark();
        await gujuo(
            'gujuo water',
            GUJUO_SPOT,
            [/^I need some pure water to douse some magic flames\.$/, /^Ok, thanks\.\.\. Goodbye\.$/, /^Ok thanks for your help\.$/],
            () => seen(/Gujuo disappears/i, mWater) && !open(),
            500,
        );
        await beltNorth('out B');

        // Walk directly into Shilo Bank; forge Gold Bowl at Tai Bwo Wannai Anvil (2790,3100) now that gujuo water unlocked smithing.rs2:73
        await enterShilo();
        await goBank('to shilo bank pre-partB', { x: 2852, z: 2955 });
        if (bankCount(ID.goldBowl) === 0 && bankCount(ID.blessedBowl) === 0 && !q.has(ID.goldBowl) && !q.has(ID.blessedBowl)) {
            await depositAllExceptIds(q, new Set([ID.radimusNotesComp, ID.bullroarer, ID.runeAxe, ID.machete]));
            await withdrawIds(q, [
                { id: ID.hammer, amount: 1 },
                { id: ID.goldBar, amount: Math.min(5, bankCount(ID.goldBar)) },
            ]);
            await closeBankChecked(q);
            await exitShilo();
            await walk('anvil', { x: 2790, z: 3100 }, 1);
            for (let k = 0; k < 4 && !q.has(ID.goldBowl); k++) {
                const m2 = mark();
                await drive('bowl', [/^Yes$/], () => q.has(ID.goldBowl) || (!open() && seen(/make a mistake/i, m2)), 40, () => useL(ID.goldBar, LOC.anvil), 6);
                if (!q.has(ID.goldBowl) && q.cnt(ID.goldBar) < 2) throw new Error('Out of gold bars');
            }
            if (!q.has(ID.goldBowl)) throw new Error('Failed forging Gold bowl');
            await shut();
            await enterShilo();
            await goBank('to shilo bank post bowl', { x: 2852, z: 2955 });
        }
        }
        await depositAllExceptIds(q, new Set([]));

        const shiloPickId = bestPickId();
        const missingCutGems = GEM_PAIRS.filter(([cutId]) => bankCount(cutId) === 0).map(([cutId]) => cutId);
        if (missingCutGems.length > 0) {
            const uncutMissing = GEM_PAIRS
                .filter(([cutId, uncutId]) => missingCutGems.includes(cutId) && bankCount(uncutId) > 0)
                .map(([, uncutId]) => ({ id: uncutId, amount: Math.min(4, bankCount(uncutId)) }));
            await withdrawIds(q, [
                { id: shiloPickId, amount: 1 },
                { id: ID.chisel, amount: 1 },
                ...uncutMissing,
            ]);
            await closeBankChecked(q);
            q.milestone('shilo gem rocks mining');
            for (const [cutId, uncutId] of GEM_PAIRS) {
                if (missingCutGems.includes(cutId) && !q.has(cutId) && q.has(uncutId)) {
                    const u0 = q.cnt(uncutId);
                    await q.useOnItem(ID.chisel, uncutId);
                    await q.waitUntil(() => q.cnt(uncutId) < u0, 6);
                }
            }
            if (missingCutGems.some(cid => !q.has(cid))) {
                await walk('to shilo gem rocks', { x: 2825, z: 2997 }, 3);
                while (missingCutGems.some(cid => !q.has(cid))) {
                    await q.guard('shilo gem rocks');
                    await shut();
                    for (const [cutId, uncutId] of GEM_PAIRS) {
                        if (missingCutGems.includes(cutId) && !q.has(cutId) && q.has(uncutId)) {
                            const u0 = q.cnt(uncutId);
                            await q.useOnItem(ID.chisel, uncutId);
                            await q.waitUntil(() => q.cnt(uncutId) < u0, 6);
                        }
                    }
                    if (missingCutGems.every(cid => q.has(cid))) break;
                    for (const junk of [1633, ID.uncutOpal, ID.uncutJade, ID.uncutTopaz, ID.uncutSapphire, ID.uncutEmerald, ID.uncutRuby, ID.uncutDiamond]) {
                        const pair = GEM_PAIRS.find(([, u]) => u === junk);
                        if (junk === 1633 || (pair && (!missingCutGems.includes(pair[0]) || q.has(pair[0])))) {
                            if (q.has(junk)) { await dropIds([junk]); }
                        }
                    }
                    if (free() <= 0) {
                        const droppable = q.inv().find((it: any) =>
                            it.id !== shiloPickId && it.id !== ID.chisel && !missingCutGems.includes(it.id),
                        );
                        if (droppable) {
                            await q.guard('shilo gem free');
                            await q.s.direct({ type: 'dropItem', slot: droppable.slot, reason: 'SDK' });
                            await q.waitTicks(1);
                        }
                    }
                    const r = q.findLoc((l: any) => l.id === 2111);
                    if (r) {
                        const invBefore = q.inv().length;
                        await q.opLoc(r, 1);
                        await q.waitUntil(() => q.inv().length > invBefore || q.dialogOpen(), 10);
                    } else await q.waitTicks(2);
                }
            }
            await goBank('to shilo bank post gems', { x: 2852, z: 2955 });
            await depositAllExceptIds(q, new Set([]));
        }

        const partBBowlId = bankCount(ID.blessedBowlPure) > 0
            ? ID.blessedBowlPure
            : bankCount(ID.blessedBowl) > 0
                ? ID.blessedBowl
                : ID.goldBowl;
        await withdrawIds(q, [
            { id: ID.radimusNotesComp, amount: 1 },
            { id: ID.bullroarer, amount: 1 },
            { id: partBBowlId, amount: 1 },
            { id: ID.runeAxe, amount: 1 },
            { id: ID.machete, amount: 1 },
            { id: ID.coins, amount: Math.min(1000, bankCount(ID.coins)) },
            ...(bankCount(ID.soul) > 0 ? [{ id: ID.soul, amount: 1 }] : []),
            { id: ID.mind, amount: Math.min(2, bankCount(ID.mind)) },
            { id: ID.earth, amount: Math.min(2, bankCount(ID.earth)) },
            { id: ID.law, amount: Math.min(25, bankCount(ID.law)) },
            { id: ID.air, amount: Math.min(80, bankCount(ID.air)) },
            { id: ID.water, amount: Math.min(30, bankCount(ID.water)) },
            { id: ID.lockpick, amount: 1 },
            { id: shiloPickId, amount: 1 },
            ...(bankCount(ID.opal) > 0 ? [{ id: ID.opal, amount: 1 }] : []),
            ...(bankCount(ID.jade) > 0 ? [{ id: ID.jade, amount: 1 }] : []),
            ...(bankCount(ID.topaz) > 0 ? [{ id: ID.topaz, amount: 1 }] : []),
            ...(bankCount(ID.sapphire) > 0 ? [{ id: ID.sapphire, amount: 1 }] : []),
            ...(bankCount(ID.diamond) > 0 ? [{ id: ID.diamond, amount: 1 }] : []),
            ...(bankCount(ID.ruby) > 0 ? [{ id: ID.ruby, amount: 1 }] : []),
            ...(bankCount(ID.emerald) > 0 ? [{ id: ID.emerald, amount: 1 }] : []),
        ]);
        await withdrawAnti();
        await withdrawPrayerPots(2);
        await withdrawFoodPack(5);
        await closeBankChecked(q);
        q.milestone('legends part B bless and fire demon');
        await exitShilo();

        // Burn Prayer down to <= 57 via quick drain prayers (gujuo_bless_bowl uses stat_random(prayer, 80, 250)) before blessing
        await beltSouth('in B');
        const BURN_PRAYERS = [9, 10, 11, 12, 13, 14] as const;
        const prayerIsActive = (idx: number) => !!(q.st() as any)?.prayers?.activePrayers?.[idx];
        if (!q.has(ID.blessedBowl) && !q.has(ID.blessedBowlPure)) {
            await walk('bless spot', GUJUO_SPOT, 1);
            if (prayerPts() > 57) {
                try {
                    for (let t = 0; t < 200 && prayerPts() > 57; t++) {
                        await q.guard('burn prayer');
                        if (t % 4 === 0) {
                            for (const idx of BURN_PRAYERS) {
                                if (!prayerIsActive(idx)) await q.s.direct({ type: 'togglePrayer', prayerIndex: idx, reason: 'SDK' });
                            }
                        }
                        await q.waitTicks(1);
                    }
                } finally {
                    for (let t = 0; t < 4 && BURN_PRAYERS.some(prayerIsActive); t++) {
                        for (const idx of BURN_PRAYERS) {
                            if (prayerIsActive(idx)) await q.s.direct({ type: 'togglePrayer', prayerIndex: idx, reason: 'SDK' });
                        }
                        await q.waitTicks(1);
                    }
                }
            }
            for (let k = 0; k < 20 && !q.has(ID.blessedBowl); k++) {
                await q.guard('bless');
                if (prayerPts() < 42) await drinkPrayer();
                if (prayerPts() < 42) {
                    await beltNorth('bless recharge');
                    await rechargePrayerAtSeers();
                    await sailAndRideToShilo('bless retry');
                    await exitShilo();
                    await beltSouth('bless retry in');
                }
                await gujuo(
                    'bless',
                    GUJUO_SPOT,
                    [/^Yes, I'd like (you )?to bless my gold bowl\.$/, /^Ok thanks for your help\.$/, /^Ok, thanks\.\.\. Goodbye\.$/],
                    () => (q.has(ID.blessedBowl) && !open()) || (prayerPts() < 42 && !open()),
                    300,
                );
            }
            if (!q.has(ID.blessedBowl)) throw new Error('Failed blessing Gold Bowl');
        }

        if (!q.has(ID.blessedBowlPure)) await pureWater();
        await enterCave('cave 2');
        await walk('bookcase', { x: 2795, z: 9338 }, 2);
        await trialsIn();
        const m3 = mark();
        for (const r of [ID.soul, ID.mind, ID.earth, ID.law, ID.law]) {
            const n0 = q.cnt(r);
            await must(`rune ${r}`, drive(`rune ${r}`, [], () => q.cnt(r) < n0, 40, () => useL(r, LOC.markIn), 6));
            if (seen(/burns red hot/i, m3)) throw new Error('Rune wall refused a rune');
            await drive('rune pages', [], () => !open() || (q.s.sdk.getDialog()?.options ?? []).length > 1, 10);
        }
        await must('wall in', drive('wall in', [/^Yes, I'll go through!$/], () => x() <= 2775 && z() <= 9302, 30));
        await shut();

        for (const [, gid, tile] of GEMS_ORDER) {
            await walk(`gem ${gid}`, { x: tile.x, z: tile.z }, 2);
            await must(`gem ${gid}`, drive(`gem ${gid}`, [], () => !q.has(gid), 60, () => useL(gid, loc(2928, tile.x, tile.z)), 6));
            const pNow = q.pos();
            if (pNow) s15LootGuard.recordSelfTile(pNow.worldX, pNow.worldZ, q.lvl(), q.T(), ID.bookBinding);
        }
        await q.waitUntil(() => !!ground(ID.bookBinding, true), 45);
        const bookSpawn = ground(ID.bookBinding, true);
        if (bookSpawn) s15LootGuard.recordSelfTile(bookSpawn.x, bookSpawn.z, q.lvl(), q.T(), ID.bookBinding);
        await must('book', drive('book', [], () => q.has(ID.bookBinding), 40, () => {
            return pickupSafeGroundItem(q, s15LootGuard, [ID.bookBinding], {
                maxDistance: 20,
                timeoutTicks: 4,
                extraAllowlist: [
                    ...GEMS_ORDER.map(([, , tile]) => ({ id: ID.bookBinding, x: tile.x, z: tile.z, level: q.lvl() })),
                    { id: ID.bookBinding, playerPrivate: true },
                ],
            });
        }, 4));

        await walk('wall out', { x: 2775, z: 9303 }, 1);
        await opUntil('wall out', LOC.markOut, 1, () => x() >= 2780 && z() >= 9305, [], 60, 6);
        await walk('jagged back', { x: 2789, z: 9296 }, 0);
        await opUntil('jagged back', LOC.jagged, 2, () => z() <= 9295, [], 40, 8);
        await trialsBack();
        await walk('fire wall 2', { x: 2787, z: 9326 }, 0);
        await useUntil('octagram', ID.blessedBowlPure, LOC.fireWall, () => x() >= 2789, [], 30);
        await topUp(0.95, 0);
        const m4 = mark();
        await must('summon', drive('summon', [], () => npcsOf([NPC_ID.nez]).length > 0 && !open(), 60, () => {
            const n = npcsOf([NPC_ID.ungadulu])[0];
            return n ? q.useOnNpc(ID.bookBinding, n) : undefined;
        }, 5));
        await fight('nezikchened fire', [NPC_ID.nez], () => seen(/pile of ashes/i, m4), 600);
        await shut();
        await topUp(0.8, 0);

        // =====================================================================
        // 4. Part C: Yommi Seeds -> Pool Dries -> Bravery Potion -> Winch -> Heroes -> Heart -> Echned
        // =====================================================================
        await dropIds([ID.bookBinding, ID.hammer, ID.goldBar, 1480, 1511]);
        await room(1);
        await must('seeds', drive('seeds', [/Yommi tree seeds for Gujuo/i], () => q.has(ID.yommiSeeds) && !open(), 60, () => {
            const n = npcsOf([NPC_ID.ungadulu])[0];
            return n ? q.talkTo(n) : undefined;
        }));
        await q.s.direct({ type: 'closeModal', reason: 'SDK' });
        await must('germinate', drive('germinate', [], () => q.has(ID.yommiSeedsGerm) && !open(), 30, () => q.useOnItem(ID.yommiSeeds, ID.blessedBowlPure), 4));
        await opUntil('octagram out', LOC.fireWallN, 1, () => z() >= 9334, [], 30, 4);
        await leaveCave();

        await room(1);
        await walk('reeds C', { x: 2836, z: 2917 }, 2);
        await useUntil('reed C', ID.machete, LOC.reeds, () => q.has(ID.hollowReed), [], 40, 4);
        const mDry = mark();
        await useUntil('dry pool', ID.hollowReed, LOC.pool, () => seen(/pool has dried up/i, mDry), [], 30, 4);
        await shut();
        await gujuo(
            'gujuo recipe',
            GUJUO_SPOT,
            [/water pool has dried up/i, /Where is the source of the spring/i, /If I went, could you help me/i],
            () => (q.s.sdk.getDialog()?.options ?? []).some((o: any) => /Where can I find Snake weed/i.test(o.text)),
            400,
        );
        await q.s.direct({ type: 'closeModal', reason: 'SDK' });
        await q.waitTicks(1);
        await beltNorth('out C');
        await dropIds([ID.hollowReed, 1511]);

        // Shilo Bank pre-Seg C + Seg D supplies (water_orb needs >=30 water + >=3 cosmic + orb; recharge Prayer to 83/83 at Seers Altar!)
        await enterShilo();
        await goBank('to shilo bank pre-segC', { x: 2852, z: 2955 });
        await depositAllExceptIds(q, new Set([
            ID.radimusNotesComp, ID.yommiSeedsGerm, ID.bullroarer, ID.blessedBowl,
            ID.runeAxe, ID.machete, ID.lockpick, ...pickPriority,
        ]));
        await withdrawIds(q, [
            ...(q.has(ID.bullroarer) ? [] : [{ id: ID.bullroarer, amount: 1 }]),
            { id: ID.coins, amount: Math.min(500, bankCount(ID.coins)) },
            ...(bankCount(ID.vialWater) > 0 ? [{ id: ID.vialWater, amount: 1 }] : []),
            { id: ID.rope, amount: 1 },
            { id: ID.unpoweredOrb, amount: 1 },
            { id: ID.water, amount: Math.min(45, bankCount(ID.water)) },
            { id: ID.cosmic, amount: Math.min(10, bankCount(ID.cosmic)) },
            { id: ID.law, amount: Math.min(25, bankCount(ID.law)) },
            { id: ID.air, amount: Math.min(80, bankCount(ID.air)) },
            ...staffPackIds().map(id => ({ id, amount: 1 })),
        ]);
        await withdrawAnti();
        await withdrawPrayerPots(2);
        await withdrawFoodPack(Math.max(0, Math.min(6, 26 - q.inv().length)));
        await closeBankChecked(q);
        if (prayerPts() < 75) {
            await rechargePrayerAtSeers();
            await sailAndRideToShilo('prayerC');
        }
        await exitShilo();
        }
        }

        q.milestone('legends part C bravery and heroes');
        if (q.has(ID.vialWater) || q.has(ID.snakeweedSol) || q.has(ID.braveryPot)) {
            if (!q.has(ID.snakeweedSol) && !q.has(ID.braveryPot)) {
                await room(1);
                await walk('vine', { x: 2761, z: 3013 }, 3);
                await opUntil('vine', LOC.vine, 2, () => q.has(ID.snakeWeedUnid) || q.has(ID.snakeWeed), [], 40, 5);
                await must('weed id', drive('weed id', [], () => q.has(ID.snakeWeed), 15, () => held1(ID.snakeWeedUnid), 3));
                await useItems('weed mix', ID.snakeWeed, ID.vialWater, () => q.has(ID.snakeweedSol));
            }
            if (!q.has(ID.braveryPot)) {
                await room(1);
                await walk('palm', { x: 2869, z: 3115 }, 3);
                await opUntil('palm', LOC.palm, 2, () => q.has(ID.ardrigalUnid) || q.has(ID.ardrigal), [], 40, 5);
                await must('ardrigal id', drive('ardrigal id', [], () => q.has(ID.ardrigal), 15, () => held1(ID.ardrigalUnid), 3));
                await useItems('bravery', ID.ardrigal, ID.snakeweedSol, () => q.has(ID.braveryPot));
            }
            await must('drink bravery', drive('drink bravery', [/bravely drink/i], () => !q.has(ID.braveryPot) && !open(), 30, () => held1(ID.braveryPot), 6));
        }
        await dropIds([ID.vialEmpty]);

        await beltSouth('in C');
        await enterCave('cave C');
        await walk('bookcase C', { x: 2795, z: 9338 }, 2);
        await trialsIn();
        await walk('rune door C', { x: 2780, z: 9305 }, 2);
        await opUntil('rune door C', LOC.markIn, 1, () => q.near(2774, 9301, 1), [], 40, 8);
        await walk('magic gate', { x: 2763, z: 9312 }, 0);
        if (q.cnt(ID.water) < 30 && q.has(ID.staffOfWater)) await equipById(q, ID.staffOfWater);
        else if (q.cnt(ID.air) < 30 && q.has(ID.staffOfAir)) await equipById(q, ID.staffOfAir);
        await must('magic gate', drive('magic gate', [], () => z() >= 9320 && !open(), 40, () => {
            const c: any = (q.s as any).client;
            const g = LOC.magicGate;
            c.writeOpcode(ClientProt.OPLOCT);
            c.out.p2(g.x);
            c.out.p2(g.z);
            c.out.p2(g.id);
            c.out.p2(componentId('magic:water_orb'));
            c.flush?.();
        }, 6));
        await shut();
        await equipBestOwned(q, [ID.dragonLong, ID.dragonMace, ID.excalibur]);
        await walk('winch', { x: 2760, z: 9328 }, 2);
        await useUntil('rope winch', ID.rope, LOC.winch, () => !q.has(ID.rope), [], 20, 4);
        const mWinch = mark();
        await opUntil('winch down', LOC.winchRope, 1, () => x() < 2500 || seen(/too scary|terrible fear grips you/i, mWinch), [/shimmy down/i], 60, 6, [2934, 2935]);
        if (x() >= 2500) await q.fail('winch down: bravery potion not drunk');
        await shut();

        await chain([
            [loc(2959, 2377, 4717), undefined, () => x() <= 2376],
            [loc(2960, 2377, 4728), { x: 2377, z: 4727 }, () => x() >= 2378 && z() >= 4728],
            [loc(2961, 2382, 4729), { x: 2382, z: 4730 }, () => z() <= 4728 && x() >= 2382],
            [loc(2962, 2387, 4728), undefined, () => x() >= 2388],
            [loc(2963, 2390, 4724), undefined, () => z() <= 4723],
            [loc(2964, 2390, 4718), undefined, () => z() <= 4717],
        ]);
        for (const [id, crystal, home] of [
            [NPC_ID.san, ID.chunk, { x: 2386, z: 4707 }],
            [NPC_ID.irvig, ID.hunk, { x: 2402, z: 4706 }],
            [NPC_ID.ranalph, ID.lump, { x: 2409, z: 4699 }],
        ] as Array<[number, number, Tile]>) {
            await room(1);
            await topUp(0.8, 0.5);
            await walk(`hero ${id}`, home, 3);
            await fight(`hero ${id}`, [id], () => q.has(crystal), 900, { home });
            await shut();
        }
        await walk('furnace', { x: 2425, z: 4725 }, 3);
        for (const c of [ID.chunk, ID.hunk, ID.lump]) await useUntil(`furnace ${c}`, c, LOC.furnace, () => !q.has(c), [], 30, 5);
        await must('heart', drive('heart', [], () => (q.has(ID.heart) || q.has(ID.heartGlow)) && !open(), 25));
        await walk('eye rock', { x: 2409, z: 4716 }, 2);
        await useUntil('eye rock', ID.heart, LOC.eyeRock, () => q.has(ID.heartGlow) && !open(), [], 30, 5);
        await walk('recess', { x: 2421, z: 4692 }, 2);
        await useUntil('recess', ID.heartGlow, LOC.recess, () => !q.has(ID.heartGlow) && !open(), [], 30, 5);
        await opUntil('barrier', LOC.barrier, 1, () => z() <= 4690, [], 20, 5);

        await room(1);
        await walk('boulder', { x: 2388, z: 4690 }, 3);
        await must('echned', drive(
            'echned',
            [/^Er\.\.\. me/i, /need it for my quest/i, /What can I do about that/i, /do what I must/i, /^Ok, I'll do it/i],
            () => q.has(ID.darkDagger) && !open(),
            120,
            () => {
                const b = npcsOf([NPC_ID.boulder]).filter(n => n.z <= 4692)[0];
                return b ? q.s.direct({ type: 'interactNpc', npcIndex: b.index, optionIndex: 1, reason: 'SDK' }) : undefined;
            },
            10,
        ));

        // =====================================================================
        // 5. Part D + E: Viyeldi -> Water Nezikchened -> Sacred Water -> Yommi Totem -> Final Nezikchened -> 3x Prayer + 1x Herblore (145 QP!)
        // =====================================================================
        const boulderAt = [{ x: 2373, z: 4692 }, { x: 2386, z: 4689 }, { x: 2392, z: 4678 }].sort((a, b) => q.cheb(a.x, a.z) - q.cheb(b.x, b.z))[0]!;
        const pushStand = { x: boulderAt.x + 2, z: boulderAt.z };
        await toRope();
        let stab = -100, take = -100;
        for (let t = 0; t < 120 && !q.has(ID.glowDagger); t++) {
            await q.guard('viyeldi');
            const v = npcsOf([NPC_ID.viyeldi])[0];
            if (v && q.has(ID.darkDagger) && tick() - stab >= 3) { stab = tick(); await q.useOnNpc(ID.darkDagger, v); }
            else if (!v && open()) await q.s.sdk.sendClickDialog(0);
            else if (!v && tick() - take >= 6) {
                take = tick();
                await pickupSafeGroundItem(q, s15LootGuard, [740], {
                    extraAllowlist: [{ id: 740, x: 2379, z: 4712, level: q.lvl() }],
                    timeoutTicks: 6,
                });
            }
            await q.waitTicks(1);
        }
        if (!q.has(ID.glowDagger)) throw new Error('viyeldi not stabbed');
        await q.waitUntil(() => !npcsOf([NPC_ID.viyeldi]).length, 14);
        await shut();

        await traverse(toCave, 'C');
        await walk('barrier south', { x: 2421, z: 4691 }, 0);
        await opUntil('barrier south', LOC.barrier, 1, () => !north(), [], 30, 6);
        const liveBoulder = npcsOf([NPC_ID.boulder]).filter(n => n.z <= 4693)[0];
        const dynamicPushStand = liveBoulder ? { x: liveBoulder.x + 2, z: liveBoulder.z } : pushStand;
        await walk('push stand', dynamicPushStand, 0);
        await topUp(0.7, 0.5);
        const mNezW = mark();
        const pushBoulder = () => {
            const b = npcsOf([NPC_ID.boulder]).filter(n => q.cheb(n.x, n.z) <= 4)[0];
            return b ? q.s.direct({ type: 'interactNpc', npcIndex: b.index, optionIndex: 1, reason: 'SDK' }) : undefined;
        };
        await must('reveal', drive('reveal', [], () => npcsOf([NPC_ID.nez]).length > 0, 60, pushBoulder, 8));
        await fight('nezikchened water', [NPC_ID.nez], () => seen(/falls to the floor in a pile of ashes/i, mNezW), 900);
        await shut();

        for (let k = 0; k < 6 && !q.has(ID.blessedBowlPure); k++) {
            await q.guard('sacred water');
            const curB = npcsOf([NPC_ID.boulder]).filter(n => n.z <= 4693)[0];
            await walk('push stand 2', curB ? { x: curB.x + 2, z: curB.z } : dynamicPushStand, 0);
            const m2 = mark();
            await drive('push', [], () => seen(/^(#\d+:)?You push the boulder|already/i, m2), 16, pushBoulder, 6);
            await shut();
            await drive('fill', [], () => q.has(ID.blessedBowlPure), 14, () => {
                const p = q.findLoc((l: any) => l.id === 2941);
                return p ? q.useOnLoc(ID.blessedBowl, p) : undefined;
            }, 4);
        }
        if (!q.has(ID.blessedBowlPure)) throw new Error('Failed refilling Blessed Bowl with Sacred Water');
        await shut();

        await toRope();
        await walk('rope', { x: 2378, z: 4712 }, 1);
        await opUntil('rope up', LOC.rope, 1, () => z() > 9000, [], 30, 6);
        await walk('magic gate back', { x: 2762, z: 9319 }, 1);
        await opUntil('magic gate back', LOC.magicGateN, 1, () => z() <= 9313, [], 30, 8);
        await walk('wall back', { x: 2775, z: 9303 }, 1);
        await opUntil('wall back', LOC.markOut, 1, () => x() >= 2778, [], 40, 8);
        await walk('jagged back', { x: 2789, z: 9296 }, 0);
        await opUntil('jagged back', LOC.jagged, 2, () => z() <= 9295, [], 40, 10);
        await trialsBack();
        await walk('cave exit', { x: 2773, z: 9341 }, 0);
        await opUntil('cave exit', LOC.caveExit, 1, () => z() < 4000, [], 40, 8);

        await walk('soil', { x: 2779, z: 2919 }, 1);
        const soil = (id: number) => loc(id, SOIL.x, SOIL.z);
        let planted = false;
        for (let k = 0; k < 6 && !planted; k++) {
            if (!q.has(ID.yommiSeedsGerm)) throw new Error('Every Yommi seed withered');
            const mP = mark();
            await drive('plant', [], () => seen(/plant the Yommi tree seed|withers and dies/i, mP), 30, () => useL(ID.yommiSeedsGerm, soil(2956)), 8);
            await q.waitTicks(3);
            planted = seen(/plant the Yommi tree seed/i, mP) && !seen(/withers and dies/i, mP);
            await shut();
        }
        if (!planted) throw new Error('Yommi seed not planted');
        for (const [id, item, a, b] of [
            [2946, ID.blessedBowlPure, /water the Yommi tree/i, /tall enough now/i],
            [2948, ID.runeAxe, /prepare to chop/i, /chop the Yommi tree down/i],
            [2950, ID.runeAxe, /professionally wield/i, /trim the branches/i],
            [2952, ID.runeAxe, /professionally wield/i, /carve a wonderful totem pole/i],
        ] as Array<[number, number, RegExp, RegExp]>) {
            const mT = mark();
            await drive(`tree ${id}`, [], () => seen(a, mT), 40, () => {
                const l = q.findLoc((k: any) => k.id === id);
                return l ? q.useOnLoc(item, l) : undefined;
            }, 8);
            await drive(`tree ${id} end`, [], () => seen(b, mT), 12);
            if (!seen(b, mT)) throw new Error(`Failed Yommi tree stage ${id}`);
        }
        await shut();
        if (!free()) await dropIds([ID.yommiSeedsGerm]);
        await must('totem', drive('totem', [], () => q.has(ID.totem), 40, () => {
            const l = q.findLoc((k: any) => k.id === 2954);
            return l ? q.opLoc(l, 1) : undefined;
        }, 5));

        // Bank & Prayer restock before Final Nezikchened — prefer Shilo Bank (2852,2955) without leaving Karamja when Sharks + Prayer pots are pre-banked
        await beltNorth('out final');
        await enterShilo();
        await goBank('to shilo bank final', { x: 2852, z: 2955 });
        const shiloHasRestock = (bankCount(ID.shark) + bankCount(ID.swordfish) >= 14) && PRAYER_LIST.some(id => bankCount(id) >= 2);
        if (shiloHasRestock) {
            await depositAllExceptIds(q, new Set([ID.radimusNotesComp, ID.totem, ID.bullroarer, ID.runeAxe, ID.machete]));
            await withdrawIds(q, [
                ...(q.has(ID.radimusNotesComp) ? [] : [{ id: ID.radimusNotesComp, amount: 1 }]),
                ...(q.has(ID.totem) ? [] : [{ id: ID.totem, amount: 1 }]),
                ...(bankCount(ID.bullroarer) > 0 && !q.has(ID.bullroarer) ? [{ id: ID.bullroarer, amount: 1 }] : []),
                ...(q.has(ID.runeAxe) ? [] : [{ id: ID.runeAxe, amount: 1 }]),
                ...(q.has(ID.machete) ? [] : [{ id: ID.machete, amount: 1 }]),
                { id: ID.law, amount: Math.min(20, bankCount(ID.law)) },
                { id: ID.air, amount: Math.min(60, bankCount(ID.air)) },
                { id: ID.water, amount: Math.min(20, bankCount(ID.water)) },
                ...staffPackIds().map(id => ({ id, amount: 1 })),
                { id: ID.coins, amount: Math.min(500, bankCount(ID.coins)) },
            ]);
            await withdrawAnti();
            await withdrawPrayerPots(3);
            await withdrawFoodPack(14);
            await closeBankChecked(q);
            await exitShilo();
        } else {
            await closeBankChecked(q);
            await safeTeleWithStaff(q, 'camelot tele final prep', 'magic:camelot_teleport', 2757, 3477, {
                onFallbackWalk: vigroyToCamelotFallback,
            });
            await goBank('to seers bank final', { x: 2725, z: 3493 });
            await depositAllExceptIds(q, new Set([]));
            await ensureBankSharks(16, { x: 2809, z: 3441 });
            await withdrawIds(q, [
                { id: ID.radimusNotesComp, amount: 1 },
                { id: ID.totem, amount: 1 },
                ...(bankCount(ID.bullroarer) > 0 ? [{ id: ID.bullroarer, amount: 1 }] : []),
                { id: ID.runeAxe, amount: 1 },
                { id: ID.machete, amount: 1 },
                { id: ID.law, amount: Math.min(20, bankCount(ID.law)) },
                { id: ID.air, amount: Math.min(60, bankCount(ID.air)) },
                { id: ID.water, amount: Math.min(20, bankCount(ID.water)) },
                ...staffPackIds().map(id => ({ id, amount: 1 })),
                { id: ID.coins, amount: Math.min(500, bankCount(ID.coins)) },
            ]);
            await withdrawAnti();
            await withdrawPrayerPots(2);
            await withdrawFoodPack(14);
            await closeBankChecked(q);
            await rechargePrayerOptimal(q, { fallbackAltar: { id: 409, x: 2694, z: 3462, standX: 2694, standZ: 3461 } });
            await sailAndRideToShilo('final');
            await exitShilo();
        }
        await beltSouth('in final');

        await topUp(0.95, 0.7);
        await walk('pole', { x: 2792, z: 2909 }, 2);
        const mFinal = mark();
        await useUntil('evil pole', ID.totem, LOC.pole, () => seen(/defile my sanctuary/i, mFinal), [], 120, 8);
        await fight('final', [NPC_ID.nez, NPC_ID.san, NPC_ID.irvig, NPC_ID.ranalph], () => seen(/Heard it all before|final killing blow/i, mFinal), 1500);
        await q.waitTicks(18);
        await useUntil('pole', ID.totem, LOC.pole, () => !q.has(ID.totem), [], 40, 8);
        await must('gift', drive('gift', [], () => q.has(ID.gildedTotem), 150, () => {
            const n = npcsOf([NPC_ID.gujuo])[0];
            return n ? q.talkTo(n) : undefined;
        }, 10));
        await shut();

        // Final Turn-in to Radimus Erkle -> Main Hall -> 3x Prayer + 1x Herblore!
        if (!q.has(ID.gildedTotem) || !q.has(ID.radimusNotesComp)) {
            throw new Error('Missing Gilded totem or completed Radimus notes at Seg E');
        }
        if (attackers().length) await fightOff('segE');
        await safeTeleWithStaff(q, 'camelot tele radimus final', 'magic:camelot_teleport', 2757, 3477, {
            onFallbackWalk: vigroyToCamelotFallback,
        });
        await walk('guild gate', { x: 2728, z: 3348 }, 0);
        await opUntil('guild gate', LOC.gate, 1, () => insideCourtyard() && !open(), [], 40, 6);
        await enterLegendsStudy();
        await must('hand in', drive('hand in', [], () => !q.has(ID.gildedTotem) && !q.has(ID.radimusNotesComp) && !open(), 80, () => {
            const n = npcsOf([NPC_ID.radimus])[0];
            return n ? q.talkTo(n) : undefined;
        }));
        await exitLegendsStudy(2728, 3372);
        await opUntil('main doors', LOC.door, 1, () => z() >= 3374, [], 40, 6);

        let prayPicks = 0;
        let lastPrayXp = q.xp('Prayer');
        let lastHerbXp = q.xp('Herblore');
        let herbPicks = 0;
        const pickTraining = () => {
            if (q.xp('Prayer') > lastPrayXp) {
                prayPicks++;
                lastPrayXp = q.xp('Prayer');
            }
            if (q.xp('Herblore') > lastHerbXp) {
                herbPicks++;
                lastHerbXp = q.xp('Herblore');
            }
            const targetSkill = prayPicks < 3 ? 'Prayer' : 'Herblore';
            return [/^Yes, I'll train now\.$/, new RegExp(`^\\* ${targetSkill} \\*$`), /Go to Skill Menu/];
        };
        await must('training', drive(
            'training',
            pickTraining,
            () => questDone || questStateOf(q, 'Legends Quest') === 'complete',
            260,
            () => {
                const n = npcsOf([NPC_ID.radimus]).filter(k => k.z >= 3373)[0];
                return n ? q.talkTo(n) : undefined;
            },
            8,
        ));
        if (q.xp('Prayer') > lastPrayXp) prayPicks++;
        if (q.xp('Herblore') > lastHerbXp) herbPicks++;
        await q.s.direct({ type: 'closeModal', reason: 'SDK' });

        // Verify 145 / 145 QP Quest Cape!
        const legState = questStateOf(q, 'Legends Quest');
        if (legState !== 'complete') {
            throw new Error(`Expected Legends Quest complete, got ${legState}`);
        }
        if (prayPicks < 3 || herbPicks < 1) {
            recordDiscrepancy(
                SWEEP,
                'Radimus XP Choices',
                'Select 3x Prayer + 1x Herblore at Legends Quest finish',
                `Completed with prayPicks=${prayPicks}, herbPicks=${herbPicks}`,
                'detail',
                q.T(),
            );
        }

        await goBank('to ardy south bank end s15', { x: 2655, z: 3283 });
        await unequipAll();
        await depositAllExceptIds(q, new Set([]));
        await closeBankChecked(q);

        console.log(`SWEEP 15 COMPLETE (QUEST CAPE!): QP=145/145 Prayer=${skillLvl(q, 'Prayer')} Herblore=${skillLvl(q, 'Herblore')}`);
        logCheckpoint(q, SWEEP, tracker, {
            expectedQp: 145,
            expectedCompleted: ['Legends Quest'],
            expectedStarted: [],
            expectedMinLevels: {
                Attack: 99,
                Strength: 99,
                Defence: 99,
                Hitpoints: 99,
                Agility: 99,
                Prayer: 97,
                Herblore: 92,
            },
        });
        await q.end(true, `sweep ${SWEEP} end`);
    } catch (e) {
        await safeEscapeCombat(q.s).catch(() => {});
        recordDiscrepancy(SWEEP, 'Sweep 15 Execution Error', 'Clean completion', String(e), 'bug', q.T());
        await q.fail(String(e));
    } finally {
        offPoison();
    }
}

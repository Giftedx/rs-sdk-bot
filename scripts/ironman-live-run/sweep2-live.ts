// Strict Ironman live run, quest sweep 2 (standalone script): its receipt passes at 14 quest points or more
// (stage-receipt.ts). It needs the co-op partner account (--alt).

import { settle } from '../../packages/core/src/bot';
import { componentId } from '../../packages/core/src/logout';
import { waitTicks } from '../../packages/core/src/ticks';
import { openQuest, type Loc } from '../../scripts/generated/quest-lib';
import {
    bestOwnedPickaxeId,
    buyShopResilient,
    combatCastOrMelee,
    createOwnKillLootGuard,
    createPrayerFlicker,
    fastKillAndLoot,
    hasAnyOwnedPickaxe,
    installSafeProcessHooks,
    isPlayerTargetingNpc,
    PICKAXE_IDS,
    pickupSafeGroundItem,
    rechargePrayerOptimal,
    safeEndQuest,
    safeEscapeCombat,
    safeFailQuest,
    walkWithWeave,
    type FixedGroundSpawn,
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
    withdrawIds,
} from '../ironman-live-test/audit-helpers';

const SWEEP = 2;
const MAIN_NAME = process.argv[2]!;
const ALT_NAME = process.argv[3] ?? 'Mightyrod';

const ID = {
    coins: itemId('coins'),
    axe: itemId('bronze_axe'),
    tinderbox: itemId('tinderbox'),
    pickaxe: itemId('bronze_pickaxe'),
    sword: itemId('bronze_sword'),
    shield: itemId('wooden_shield'),
    shrimp: itemId('shrimp'),
    bread: itemId('bread'),
    pot: itemId('pot_empty'),
    bucket: itemId('bucket_empty'),
    bucketWater: itemId('bucket_water'),
    potFlour: itemId('pot_flour'),
    grain: itemId('grain'),
    knife: itemId('knife'),
    shears: itemId('shears'),
    leatherGloves: itemId('leather_gloves'),
    researchPackage: itemId('research_package'),
    notes: itemId('research_notes'),
    ringMould: itemId('ring_mould'),
    necklaceMould: itemId('necklace_mould'),
    bronzeBar: itemId('bronze_bar'),
    arrowShaft: itemId('arrow_shaft'),
    headlessArrow: itemId('headless_arrow'),
    ballWool: itemId('ball_of_wool'),
    cadava: itemId('cadavaberries'),
    redberries: itemId('redberries'),
    clay: itemId('clay'),
    softClay: itemId('softclay'),
    cadavaPotion: itemId('cadava'),
    julietMsg: 755,
    whiteApron: itemId('white_apron'),
    pinkSkirt: itemId('pink_skirt'),
    priestTop: itemId('priest_gown'),
    priestBot: itemId('priest_robe'),
    pieDish: itemId('piedish'),
    arravBook: 757,
    weaponKey: 759,
    arravReport: 761,
    halfPhoenix: 763,
    halfBlackArm: 765,
    crossbow: 767,
    arravCert: 769,
    key1: 2399,
    key2: 2400,
    key3: 2401,
    cheese: itemId('cheese'),
    garlic: itemId('garlic'),
    spade: itemId('spade'),
    medHelm: itemId('bronze_med_helm'),
    fishFood: itemId('fish_food'),
    poison: itemId('poison'),
    poisonedFood: itemId('poisoned_fish_food'),
    gauge: itemId('pressure_gauge'),
    closetKey: itemId('closet_key'),
    tube: itemId('rubber_tube'),
    oilCan: itemId('oil_can'),
    logs: itemId('logs'),
    ashes: itemId('ashes'),
    onion: itemId('onion'),
    yellowDye: itemId('yellowdye'),
    plainWig: itemId('plainwig'),
    blondWig: itemId('blondwig'),
    skinPaste: itemId('skinpaste'),
    rope: itemId('rope'),
    keyPrint: 2423,
};

type Q = Awaited<ReturnType<typeof openQuest>>;
const exact = (n: string) => new RegExp(`^${n}$`, 'i');

// Helper: Existing live Phoenix Gang alt (Mightyrod) extracts to Varrock West Bank, grabs 25 gp,
// completes Phoenix HQ Chest + Weapon Store Key, and meets Main at 3208,3390.
async function runAltPhoenixSetup(h: Q): Promise<void> {
    // If Mightyrod starts underground (e.g., Taverley Dungeon 2935,9853,0), exit to surface first.
    if ((h.pos()?.worldZ ?? 0) > 6000) {
        if (h.cheb(2884, 9797) > 6) {
            await h.walk('alt taverley exit ladder', [{ x: 2884, z: 9798, tol: 2 }]);
        }
        await h.climb(
            'alt climb taverley exit',
            () => h.locAt(2884, 9797, /ladder/i) ?? { id: 1755, x: 2884, z: 9797 },
            /climb-up/i,
            () => (h.pos()?.worldZ ?? 9999) < 6000,
        );
    }

    // Walk/teleport to Varrock West Bank (3185,3436), deposit non-coin items, and withdraw >= 25 gp for Baraek.
    await h.walk('alt to varrock west bank', [{ x: 3185, z: 3436, tol: 2 }]);
    await openBankChecked(h);
    await depositAllExceptIds(h, new Set([ID.coins, ID.halfPhoenix, ID.weaponKey]));
    if (h.cnt(ID.coins) < 25) {
        const coins = (h.st()?.bank?.items ?? []).find((b: any) => b.id === ID.coins);
        if (coins && coins.count >= 25 - h.cnt(ID.coins)) {
            const need = 25 - h.cnt(ID.coins);
            await h.s.bot.withdrawItem(coins, need);
            await h.waitUntil(() => h.cnt(ID.coins) >= 25, 10);
        }
    }
    await closeBankChecked(h);
    if (h.has(ID.halfPhoenix) && h.has(ID.weaponKey)) {
        await h.walk('alt to tramp meet', [{ x: 3208, z: 3390, tol: 0 }]);
        return;
    }

    const under = () => (h.pos()?.worldZ ?? 0) > 6000;
    const loc = (l: { id: number; x: number; z: number }, re?: RegExp) => h.locAt(l.x, l.z, re) ?? l;
    const attackOp = (n: any) => n.optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2;

    await h.walk('alt palace door', [{ x: 3212, z: 3468, tol: 1 }]);
    await h.openDoor('alt palace front', 3212, 3470);
    await h.openDoor('alt palace front r', 3213, 3470);
    await h.walk('alt foyer north', [{ x: 3215, z: 3475, tol: 1 }]);
    await h.openDoor('alt foyer door', 3215, 3477);
    await h.walk('alt courtyard north', [{ x: 3214, z: 3484, tol: 1 }]);
    await h.openDoor('alt courtyard door', 3214, 3486);
    await h.walk('alt library door', [{ x: 3209, z: 3489, tol: 1 }]);
    await h.openDoor('alt reldo door', 3209, 3490);
    await h.walk('alt inside library', [{ x: 3210, z: 3494, tol: 1 }]);
    await h.talk('alt reldo 1', /^reldo$/i, [/in search of a quest/i], () => h.sawText(/a book called 'the shield of arrav'/i), { x: 3209, z: 3495 });
    const bookcase = { id: 2402, x: 3212, z: 3493 };
    await h.step('alt bookcase', () => h.opLoc(loc(bookcase), 2), () => h.has(ID.arravBook) || h.dialogOpen(), 15, 4);
    await h.converse([], () => h.has(ID.arravBook) && !h.dialogOpen(), 15);
    await h.s.direct({ type: 'useInventoryItem', slot: h.slot(ID.arravBook)!, optionIndex: 1, reason: 'SDK' });
    await waitTicks(h.s, 2);
    await h.s.direct({ type: 'closeModal', reason: 'SDK' });
    await h.talk('alt reldo 2', /^reldo$/i, [], () => h.sawText(/baraek, the fur trader/i), { x: 3209, z: 3495 });

    await h.walk('alt exit library', [{ x: 3209, z: 3491, tol: 1 }]);
    await h.openDoor('alt reldo door out', 3209, 3490);
    await h.walk('alt to courtyard door out', [{ x: 3214, z: 3487, tol: 1 }]);
    await h.openDoor('alt courtyard door out', 3214, 3486);
    await h.walk('alt to foyer door out', [{ x: 3215, z: 3478, tol: 1 }]);
    await h.openDoor('alt foyer door out', 3215, 3477);
    await h.walk('alt exit palace', [{ x: 3212, z: 3471, tol: 1 }]);
    await h.openDoor('alt palace front out', 3212, 3470);
    await h.openDoor('alt palace front out r', 3213, 3470);
    await h.dash('alt out palace', 3212, 3466, 1);
    await h.walk('alt to baraek', [{ x: 3218, z: 3434, tol: 3 }]);
    await h.talk('alt baraek', /^baraek$/i, [/where i can find the phoenix gang/i, /have 20 gold coins/i], () => h.sawText(/vtam corporation/i), { x: 3218, z: 3435 });

    const cellar = { id: 1754, x: 3244, z: 3383 };
    const hqLadder = { id: 2405, x: 3244, z: 9783 };
    await h.walk('alt cellar', [{ x: 3244, z: 3382, tol: 1 }]);
    await h.climb('alt down cellar', () => loc(cellar, /ladder/i), /climb-down/i, under);
    await h.talk('alt straven 1', /^straven$/i, [/i know who you are/i, /offer you my services/i], () => h.sawText(/jonny the beard/i), { x: 3246, z: 9780 });
    await h.walk('alt hq ladder', [{ x: 3244, z: 9782, tol: 1 }]);
    await h.climb('alt up ladder', () => loc(hqLadder, /ladder/i), /climb-up/i, () => !under());

    // Kill Jonny the Beard (lvl 2) inside Blue Moon Inn (own-kill-only loot guard)
    const altGuard = createOwnKillLootGuard();
    const offAltGuard = h.s.onTick(() => altGuard.observe(h.st(), h.T()));
    try {
        await h.walk('alt to jonny', [{ x: 3223, z: 3395, tol: 3 }]);
        for (let t = 0; t < 150 && !h.has(ID.arravReport); t++) {
            await h.guard('alt jonny');
            altGuard.observe(h.st(), h.T());
            if (await pickupSafeGroundItem(h, altGuard, [ID.arravReport], { maxDistance: 12, timeoutTicks: 4 })) {
                break;
            }
            const n = h.npc(/^jonny the beard$/i);
            if (n && !isPlayerTargetingNpc(h.st(), n.index)) {
                altGuard.noteAttacked(h.st(), n, h.T());
                await h.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: attackOp(n), reason: 'SDK fast jonny' });
            }
            await waitTicks(h.s, 1);
        }
    } finally {
        offAltGuard();
    }
    if (!h.has(ID.arravReport)) throw new Error('Alt failed to get Jonny report');

    await h.walk('alt cellar 2', [{ x: 3244, z: 3382, tol: 1 }]);
    await h.climb('alt down cellar 2', () => loc(cellar, /ladder/i), /climb-down/i, under);
    await h.talk('alt straven 2', /^straven$/i, [], () => h.has(ID.weaponKey), { x: 3246, z: 9780 });

    const hqDoor = { id: 2397, x: 3247, z: 9779 };
    const chest = { id: 2403, x: 3235, z: 9761 };
    await h.walk('alt hq door', [{ x: hqDoor.x, z: hqDoor.z + 1, tol: 1 }]);
    await h.step('alt hq door in', () => h.opLoc(loc(hqDoor), 1), () => (h.pos()?.worldZ ?? 9999) <= hqDoor.z, 10, 4);
    await h.walk('alt to chest', [{ x: chest.x, z: chest.z + 1, tol: 0 }]);
    for (let i = 0; i < 6 && !h.has(ID.halfPhoenix); i++) {
        const open = () => h.locs().find((o: any) => o.x === chest.x && o.z === chest.z && (o.id === 2404 || (o.optionsWithIndex ?? []).some((p: any) => /^search$/i.test(p.text))));
        const c = open();
        await h.opLoc(c ?? h.locAt(chest.x, chest.z) ?? chest, c ? h.opIndex(c, /search/i) : 1);
        await h.waitUntil(() => h.has(ID.halfPhoenix) || h.dialogOpen() || (!c && !!open()), 25);
        if (h.dialogOpen()) await h.converse([], () => h.has(ID.halfPhoenix) && !h.dialogOpen(), 12);
    }
    if (!h.has(ID.halfPhoenix)) throw new Error('Alt missing Phoenix half');

    await h.walk('alt hq door out', [{ x: hqDoor.x, z: hqDoor.z, tol: 0 }]);
    await h.step('alt hq door out', () => h.opLoc(loc(hqDoor), 1), () => (h.pos()?.worldZ ?? 0) > hqDoor.z, 10, 4);
    await h.walk('alt hq ladder 2', [{ x: 3244, z: 9782, tol: 1 }]);
    await h.climb('alt up ladder 2', () => loc(hqLadder, /ladder/i), /climb-up/i, () => !under());

    // Log discrepancy: fresh 1/1/1 alt at 10 HP cannot safely melee lvl 23 Weaponsmaster; trade Weapon store key + Phoenix half to Main (47 Prayer Protect Melee)!
    recordDiscrepancy(
        SWEEP,
        'Shield of Arrav Co-op Alt (Guide L139)',
        'Guide L139 says Phoenix Alt gets Phoenix half from Curator (3256,3447) and weapon store is at (3249,3381) and kills lvl 23 Weaponsmaster solo',
        'Phoenix half (763) is inside Phoenix HQ Chest (3235,9761), store door is (3251,3385), and a fresh 10 HP alt should hand Weapon Store Key (759) + Phoenix half to Main (47 Prayer Protect Melee) to kill Weaponsmaster safely',
        'bug',
        h.T(),
    );

    await h.walk('alt to tramp meet', [{ x: 3208, z: 3390, tol: 0 }]);
}

let qMain: Q | undefined;
let qAlt: Q | undefined;
let altOpen = false;
qMain = await openQuest({ name: MAIN_NAME, cap: 16000, lumbridgeOk: true, keepAlive: true, burst: true, others: () => (altOpen && qAlt ? [qAlt.s] : []) });
installSafeProcessHooks(() => [qMain?.s, altOpen && qAlt ? qAlt.s : null].filter(Boolean) as any, { watchAbortFlag: true });

try {
    const q = qMain;
    const tracker = attachTracker(q);

    // Park Alt's tick-keeping loop: trade Phoenix half + Weapon Store Key to Main when Main arrives at 3208,3390, then wait at King Roald
    const sees = (a: Q, name: string) => (a.st()?.nearbyPlayers ?? []).some((p: any) => p.name.toLowerCase() === name.toLowerCase());

    // 1. Main Entry Checkpoint at Al Kharid Bank (3269,3167):
    recordDiscrepancy(
        SWEEP,
        'Sweep 2 Entry Bank & GP (Guide L165)',
        'Guide L165 says withdraw Pickaxe/Pot/Bucket at Lumbridge/Varrock bank with 30+ gp',
        `Sweep 1 ends at Shantay with ${q.cnt(ID.coins)} gp and no Lumbridge bank exists; use Al Kharid Bank (3269,3167), walk north out of Al Kharid (0 gp toll), and run Shield of Arrav (+600 gp) before Thessalia (14 gp) & Aris (1 gp)`,
        'bug',
        q.T(),
    );

    const setPfm = async (on: boolean) => {
        const cur = !!q.st()?.prayers?.activePrayers?.[14];
        const pts = q.st()?.prayers?.prayerPoints ?? 0;
        if (cur === on || (on && pts <= 0)) return;
        await q.step(`pfm ${on ? 'on' : 'off'}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: 14, reason: 'SDK' }), () => !!q.st()?.prayers?.activePrayers?.[14] === on, 4, 3);
    };

    const draynorLateReady = questStateOf(q, 'Ernest the Chicken') === 'complete' && questStateOf(q, 'Vampire Slayer') === 'started';

    const s2LootGuard = createOwnKillLootGuard();
    q.s.onTick(() => s2LootGuard.observe(q.st(), q.T()));
    const S2_FIXED_SPAWNS: readonly FixedGroundSpawn[] = [
        { id: ID.pieDish, x: 3222, z: 3494, level: 0, radius: 4, label: 'varrock_palace_pie_dish' },
        { id: ID.bucket, x: 3221, z: 3497, level: 1, radius: 4, label: 'varrock_palace_bucket_n' },
        { id: ID.bucket, x: 3222, z: 3491, level: 1, radius: 4, label: 'varrock_palace_bucket_s' },
        { id: ID.key3, x: 3225, z: 9897, level: 0, radius: 3, playerPrivate: true, label: 'varrock_sewer_key3' },
        { id: ID.pot, x: 3232, z: 3399, level: 0, radius: 4, label: 'varrock_house_pot' },
        { id: ID.poison, x: 3097, z: 3366, level: 0, radius: 4, label: 'draynor_manor_poison' },
        { id: ID.fishFood, x: 3108, z: 3356, level: 1, radius: 4, label: 'draynor_manor_fish_food' },
        { id: ID.tube, x: 3110, z: 3367, level: 0, radius: 5, label: 'draynor_manor_rubber_tube' },
        { id: ID.oilCan, x: 3092, z: 9755, level: 0, radius: 4, label: 'draynor_basement_oil_can' },
        { id: ID.cheese, x: 3084, z: 3261, level: 0, radius: 4, label: 'draynor_aggie_cheese' },
    ];
    const pickupAllowed = async (label: string, id: number, maxAttempts = 40) => {
        const startCnt = q.cnt(id);
        for (let t = 0; t < maxAttempts && q.cnt(id) <= startCnt; t++) {
            await q.guard(label);
            if (await pickupSafeGroundItem(q, s2LootGuard, [id], {
                extraAllowlist: S2_FIXED_SPAWNS,
                maxDistance: 12,
                timeoutTicks: 6,
            })) {
                return;
            }
            await waitTicks(q.s, 2);
        }
        if (q.cnt(id) <= startCnt) throw new Error(`Failed allowlisted pickup ${label} (id=${id})`);
    };
    // Spawn Alt concurrently at Varrock West Bank while Main gathers Cadava, Redberries, Clay & Aubury
    let altPrepError: unknown = null;
    const altPrepPromise: Promise<any> | null = (!draynorLateReady && questStateOf(q, 'Shield of Arrav') !== 'complete')
        ? (async () => {
            try {
                const alt = await openQuest({ name: ALT_NAME, cap: 8000, lumbridgeOk: true, keepAlive: true, burst: true, others: () => (qMain ? [qMain.s] : []) });
                qAlt = alt;
                altOpen = true;
                await runAltPhoenixSetup(alt);
                return alt;
            } catch (err) {
                altPrepError = err;
                return null;
            }
        })()
        : null;

    if (!draynorLateReady) {
    const airId = itemId('Air rune');
    const mindId = itemId('Mind rune');
    const arravDone = questStateOf(q, 'Shield of Arrav') === 'complete';
    const needBankPrep = !hasAnyOwnedPickaxe(q, { includeBank: false })
        || !q.has(ID.bread)
        || !q.has(ID.shrimp)
        || (!arravDone && (q.cnt(airId) < 25 || q.cnt(mindId) < 15))
        || (!q.has(ID.researchPackage) && !q.has(ID.notes));
    const startedNorthOfGate = (q.pos()?.worldZ ?? 0) >= 3290;
    const needCadava = !q.has(ID.cadava) && questStateOf(q, 'Romeo & Juliet') !== 'complete';
    const pickGroundOrBush = async (label: string, item: number, targetCount: number, spots: Array<{ x: number; z: number }>) => {
        for (let tries = 0; tries < 60 && q.cnt(item) < targetCount; tries++) {
            const bush = q.findLoc(l => /bush|berries/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /pick/i.test(o.text)));
            if (bush) {
                const before = q.cnt(item);
                await q.opLoc(bush, q.opIndex(bush, /pick/i));
                await q.waitUntil(() => q.cnt(item) > before, 10);
                continue;
            }
            const spot = spots[tries % spots.length]!;
            await q.walk(`${label} spot`, [{ x: spot.x, z: spot.z, tol: 2 }]);
        }
    };
    if (startedNorthOfGate && (needCadava || q.cnt(ID.redberries) < 5)) {
        await q.walk('north to varrock berries', [{ x: 3266, z: 3362, tol: 2 }]);
        if (needCadava) {
            await pickGroundOrBush('cadava', ID.cadava, 1, [{ x: 3266, z: 3361 }, { x: 3273, z: 3375 }]);
        }
        if (q.cnt(ID.redberries) < 5) {
            await pickGroundOrBush('redberries', ID.redberries, 5, [{ x: 3267, z: 3371 }, { x: 3271, z: 3366 }, { x: 3278, z: 3374 }]);
        }
    }
    if (needBankPrep) {
        const prepBank = startedNorthOfGate ? { x: 3253, z: 3420, tol: 2 } : { x: 3269, z: 3167, tol: 2 };
        await q.walk(startedNorthOfGate ? 'to varrock east bank prep' : 'to al kharid bank', [prepBank]);
        await openBankChecked(q);
        await depositAllExceptIds(
            q,
            new Set([
                ID.axe, ID.tinderbox, ID.knife, ID.coins, ID.researchPackage, ID.notes, ID.ballWool, ID.arravCert,
                ID.cadava, ID.redberries, ID.clay, ...PICKAXE_IDS, ID.bread, ID.shrimp, airId, mindId,
            ]),
        );
        const bankItems: any[] = q.st()?.bank?.items ?? [];
        const optBankIds = [ID.cadava, ID.clay, ID.notes, ID.researchPackage, ID.arravCert].filter(
            id => !q.has(id) && bankItems.some(b => b.id === id && b.count > 0),
        );
        const pickId2 = bestOwnedPickaxeId(q) ?? ID.pickaxe;
        const wantBank: Array<{ id: number; amount: number }> = [
            ...(!hasAnyOwnedPickaxe(q, { includeBank: false }) ? [{ id: pickId2, amount: 1 }] : []),
            { id: ID.bread, amount: 1 },
            { id: ID.shrimp, amount: 1 },
            ...(!arravDone ? [{ id: airId, amount: 25 }, { id: mindId, amount: 15 }] : []),
            ...optBankIds.map(id => ({ id, amount: 1 })),
        ];
        if (q.cnt(ID.redberries) < 5 && bankItems.some(b => b.id === ID.redberries && b.count > 0)) {
            const avail = bankItems.find(b => b.id === ID.redberries)!.count;
            wantBank.push({ id: ID.redberries, amount: Math.min(5, q.cnt(ID.redberries) + avail) });
        }
        await withdrawIds(q, wantBank);
        await closeBankChecked(q);
    }

    // 2. Walk NORTH out of Al Kharid (0 gp toll) -> Varrock SE pickups (1x Cadava berries, 5x Redberries) & SW Mine (1x Clay)
    if (needCadava || q.cnt(ID.redberries) < 5) {
        if ((q.pos()?.worldX ?? 0) > 3260 && (q.pos()?.worldZ ?? 0) < 3325) {
            await q.walk('north out of al kharid', [{ x: 3284, z: 3325, tol: 3 }, { x: 3266, z: 3362, tol: 2 }]);
        }
    }

    // Pick 1x Cadava berries (3266,3361) & 5x Redberries (3267,3371 / 3271,3366 / 3278,3374) directly from bushes
    if (needCadava) {
        await pickGroundOrBush('cadava', ID.cadava, 1, [{ x: 3266, z: 3361 }, { x: 3273, z: 3375 }]);
    }
    if (q.cnt(ID.redberries) < 5) {
        await pickGroundOrBush('redberries', ID.redberries, 5, [{ x: 3267, z: 3371 }, { x: 3271, z: 3366 }, { x: 3278, z: 3374 }]);
    }

    // Mine 1x Clay directly at Varrock SW Mine (3180,3371 — clayrock1=2108, clayrock2=2109; skip nonexistent 3188,3356 onions)
    if (!q.has(ID.clay)) {
        await q.walk('to sw mine clay', [{ x: 3180, z: 3371, tol: 2 }]);
        for (let i = 0; i < 20 && !q.has(ID.clay); i++) {
            const rock = q.findLoc(l => l.id === 2108 || l.id === 2109);
            if (rock) {
                await q.opLoc(rock, 1);
                await q.waitUntil(() => q.has(ID.clay), 8);
            } else {
                await waitTicks(q.s, 2);
            }
        }
        if (!q.has(ID.clay)) throw new Error('Failed to mine 1x Clay');
    }

    // 3. Aubury (Research package -> Notes)
    if (!q.has(ID.notes) && questStateOf(q, 'Rune Mysteries Quest') === 'started') {
        await q.walk('to aubury', [{ x: 3253, z: 3398, tol: 1 }]);
        await q.openDoor('aubury door', 3253, 3399);
        if (q.has(ID.researchPackage)) {
            await q.talk('aubury 1', /^aubury$/i, [/sent here with a package/i], () => !q.has(ID.researchPackage), { x: 3253, z: 3402 }, 60);
        }
        await q.talk('aubury 2', /^aubury$/i, [], () => q.has(ID.notes), { x: 3253, z: 3402 }, 60);
        await q.openDoor('aubury door out', 3253, 3399);
    }

    // 4. Shield of Arrav Sync Gate #1 (at 3208,3390) + Black Arm + King Roald (+ Priest in Peril Start)
    if (questStateOf(q, 'Shield of Arrav') !== 'complete') {
        await q.walk('to tramp meet', [{ x: 3208, z: 3391, tol: 1 }]);
        const preppedAlt = altPrepPromise ? await altPrepPromise : null;
        if (altPrepError) throw altPrepError;
        const alt = preppedAlt ?? await openQuest({ name: ALT_NAME, cap: 8000, lumbridgeOk: true, keepAlive: true, burst: true, others: () => (qMain ? [qMain.s] : []) });
        qAlt = alt;
        altOpen = true;
        if (!preppedAlt) await runAltPhoenixSetup(alt);
        console.log(`Alt ready at 3208,3390 in ${alt.T()} ticks`);
        if (!(await alt.waitUntil(() => sees(alt, MAIN_NAME), 40))) throw new Error('Alt does not see Main at 3208,3390');
        const serve1 = q.s.bot.serveTrades({ from: exact(ALT_NAME), maxTrades: 1, timeout: 60_000 });
        const give1 = await alt.s.bot.trade(exact(MAIN_NAME), {
            give: [{ item: /^broken shield$/i, amount: 1 }, { item: /^key$/i, amount: 1 }],
            timeout: 60_000,
        });
        await serve1;
        if (!give1.success || !q.has(ID.halfPhoenix) || !q.has(ID.weaponKey)) {
            throw new Error(`Sync Gate #1 trade failed: ${give1.message ?? ''} half=${q.has(ID.halfPhoenix)} key=${q.has(ID.weaponKey)}`);
        }

        // Alt walks to King Roald to await 2nd certificate
        const altTail = (async () => {
            await alt.walk('alt palace front 2', [{ x: 3212, z: 3468, tol: 1 }]);
            await alt.openDoor('alt palace front 2', 3212, 3470);
            await alt.openDoor('alt roald door', 3219, 3472);
            await alt.walk('alt to king', [{ x: 3222, z: 3475, tol: 1 }]);
            const r = await alt.s.bot.serveTrades({ from: exact(MAIN_NAME), maxTrades: 1, timeout: 600_000 });
            if (!alt.has(ID.arravCert)) throw new Error(`Alt missing certificate: ${JSON.stringify(r)}`);
            await alt.talk('alt king', /^king roald$/i, [], () => questStateOf(alt, 'Shield of Arrav') === 'complete', { x: 3222, z: 3476 }, 60, true);
            await alt.converse([], () => !alt.dialogOpen(), 10);
        })();

    // Recharge prayer quietly only if low (< 20 points) before Weaponsmaster
    if ((q.st()?.prayers?.prayerPoints ?? 0) < 20) {
        await rechargePrayerOptimal(q, { fallbackAltar: { id: 409, x: 3253, z: 3486, standX: 3253, standZ: 3487 } });
    }

    // Main enters Weapon Store (3251,3385), uses Protect from Melee (47 Prayer), kills Weaponsmaster (-6 mage def), loots 2x Phoenix crossbow
    await q.walk('to weapon store', [{ x: 3251, z: 3386, tol: 0 }]);
    const storeDoor = { id: 2398, x: 3251, z: 3385 };
    await q.step('store door in', () => q.useOnLoc(ID.weaponKey, q.locAt(storeDoor.x, storeDoor.z) ?? storeDoor), () => (q.pos()?.worldZ ?? 9999) <= storeDoor.z, 10, 4);
    await q.climb('store up', () => q.locAt(3252, 3384, /ladder/i) ?? { id: 1747, x: 3252, z: 3384 }, /climb-up/i, () => q.lvl() === 1);
    await q.step('pfm on weaponsmaster', () => q.s.direct({ type: 'togglePrayer', prayerIndex: 14, reason: 'SDK' }), () => !!q.st()?.prayers?.activePrayers?.[14], 4, 3);
    const windStrike = componentId('magic:wind_strike');
    const wmFlicker = createPrayerFlicker(14);
    let lastCastAt = -10;
    let wmKillPos: { x: number; z: number; size: number; index: number; id: number; seenBefore: Set<string> } | null = null;
    for (let i = 0; i < 600 && q.cnt(ID.crossbow) < 2 && q.has(airId) && q.has(mindId); i++) {
        await q.guard('main crossbows');
        const now = q.T();
        s2LootGuard.observe(q.st(), now);
        const w = q.npc(/^weaponsmaster$/i);
        await wmFlicker.tick(q, !!w);
        if (w) {
            if (!wmKillPos) {
                wmKillPos = {
                    x: w.x,
                    z: w.z,
                    size: w.size ?? 1,
                    index: w.index,
                    id: w.id,
                    seenBefore: new Set<string>((q.st()?.groundItems ?? []).map((gi: any) => `${gi.id}:${gi.x}:${gi.z}:${gi.count ?? 1}`)),
                };
            } else {
                wmKillPos.x = w.x;
                wmKillPos.z = w.z;
            }
            s2LootGuard.noteAttacked(q.st(), w, now);
            const act = await combatCastOrMelee(q, w, {
                spellComp: windStrike,
                hasRunes: () => q.has(airId) && q.has(mindId),
                meleeWeapons: [ID.sword],
                lastCastAt,
                nowTick: now,
            });
            if (act === 'cast') lastCastAt = now;
        } else {
            if (wmKillPos) {
                s2LootGuard.recordKillAt(wmKillPos.x, wmKillPos.z, wmKillPos.size, q.lvl(), now, wmKillPos.index, wmKillPos.id, wmKillPos.seenBefore);
                wmKillPos = null;
            }
            await pickupSafeGroundItem(q, s2LootGuard, [ID.crossbow], { maxDistance: 12, timeoutTicks: 4 });
        }
        await waitTicks(q.s, 1);
    }
    await wmFlicker.tick(q, false);
    if (q.cnt(ID.crossbow) < 2) {
        await fastKillAndLoot(q, {
            label: 'main-crossbows-melee',
            guard: s2LootGuard,
            npcFilter: n => /^weaponsmaster$/i.test(n.name ?? ''),
            lootIds: [ID.crossbow],
            done: () => q.cnt(ID.crossbow) >= 2,
            prayerIndex: 14,
            maxTicks: 400,
        });
    }
    if (q.cnt(ID.crossbow) < 2) throw new Error('Main failed to get 2x crossbows');
    await q.climb('store down', () => q.findLoc(l => l.x === 3252 && l.z === 3384 && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))) ?? { id: 1746, x: 3252, z: 3384 }, /climb-down/i, () => q.lvl() === 0);
    if (q.st()?.prayers?.activePrayers?.[14]) {
        await q.step('pfm off weaponsmaster', () => q.s.direct({ type: 'togglePrayer', prayerIndex: 14, reason: 'SDK' }), () => !q.st()?.prayers?.activePrayers?.[14], 4, 3);
    }
    await q.walk('store door out walk', [{ x: storeDoor.x, z: storeDoor.z, tol: 0 }]);
    await q.step('store door out', () => q.opLoc(q.locAt(storeDoor.x, storeDoor.z) ?? storeDoor, 1), () => (q.pos()?.worldZ ?? 0) > storeDoor.z, 10, 4);

    // Tramp -> Katrine -> Cupboard -> Curator -> King Roald
    await q.walk('to tramp', [{ x: 3208, z: 3391, tol: 2 }]);
    await q.talk('tramp', /^tramp$/i, [/anything down this alleyway/i, /would let me join/i], () => q.sawText(/lady down there called katrine/i), { x: 3208, z: 3391 });
    (q.s.sdk as any).blockDoorTemporarily?.(0, 3185, 3388, 120_000);
    await q.walk('to katrine', [{ x: 3197, z: 3384, tol: 0 }]);
    await q.openDoor('katrine door 1', 3196, 3384);
    await q.dash('katrine room', 3191, 3384, 0, 10);
    await q.openDoor('katrine door 2', 3190, 3384);
    await q.talk('katrine 1', /^katrine$/i, [/heard you're the black arm gang/i, /rather not reveal my sources/i, /become a member of your gang/i, /give me a try/i, /ok, no problem/i], () => q.sawText(/weapon stash just next to a temple/i), { x: 3190, z: 3384 });
    await q.talk('katrine 2', /^katrine$/i, [], () => q.cnt(ID.crossbow) === 0, { x: 3186, z: 3385 });

    const baDoor = { id: 2399, x: 3185, z: 3388 };
    await q.walk('ba door', [{ x: baDoor.x, z: baDoor.z - 1, tol: 0 }]);
    await q.step('ba door in', () => q.opLoc(q.locAt(baDoor.x, baDoor.z) ?? baDoor, 1), () => (q.pos()?.worldZ ?? 0) >= baDoor.z, 10, 4);
    await q.climb('ba stairs up', () => q.locAt(3188, 3389, /stair/i) ?? { id: 1722, x: 3188, z: 3389 }, /climb-up/i, () => q.lvl() === 1);
    const cupboard = { id: 2400, x: 3188, z: 3385 };
    for (let i = 0; i < 6 && !q.has(ID.halfBlackArm); i++) {
        const open = () => q.locs().find((o: any) => o.x === cupboard.x && o.z === cupboard.z && (o.id === 2401 || (o.optionsWithIndex ?? []).some((p: any) => /^search$/i.test(p.text))));
        const c = open();
        await q.opLoc(c ?? q.locAt(cupboard.x, cupboard.z) ?? cupboard, c ? q.opIndex(c, /search/i) : 1);
        await q.waitUntil(() => q.has(ID.halfBlackArm) || q.dialogOpen() || (!c && !!open()), 25);
        if (q.dialogOpen()) await q.converse([], () => q.has(ID.halfBlackArm) && !q.dialogOpen(), 12);
    }
    await q.climb('ba stairs down', () => q.findLoc((l: any) => l.x === 3188 && l.z === 3390 && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))) ?? { id: 1723, x: 3188, z: 3390 }, /climb-down/i, () => q.lvl() === 0);
    await q.walk('ba door out walk', [{ x: baDoor.x, z: baDoor.z, tol: 0 }]);
    await q.step('ba door out', () => q.opLoc(q.locAt(baDoor.x, baDoor.z) ?? baDoor, 1), () => (q.pos()?.worldZ ?? 9999) < baDoor.z, 10, 4);

    await q.walk('to curator', [{ x: 3255, z: 3445, tol: 2 }]);
    await q.talk('curator', /^curator$/i, [], () => q.cnt(ID.arravCert) >= 2, { x: 3255, z: 3445 });

    await q.walk('to palace king roald', [{ x: 3212, z: 3468, tol: 1 }]);
    await q.openDoor('palace front roald', 3212, 3470);
    await q.openDoor('roald door', 3219, 3472);
    await q.walk('to king roald', [{ x: 3222, z: 3475, tol: 1 }]);
    await q.talk('king arrav', /^king roald$/i, [], () => questStateOf(q, 'Shield of Arrav') === 'complete', { x: 3222, z: 3476 }, 60, true);
    await q.converse([], () => !q.dialogOpen(), 10);

    // Give 2nd certificate to Alt & start Priest in Peril
    await q.waitUntil(() => sees(q, ALT_NAME), 100);
    await q.s.bot.trade(exact(ALT_NAME), { give: [{ item: /^certificate$/i, amount: 1 }], timeout: 60_000 });
    await altTail;
    altOpen = false;
    await alt.end(questStateOf(alt, 'Shield of Arrav') === 'complete', 'alt arrav done');
    await settle([alt.s], true, 'alt arrav done');
    } else if (q.has(ID.arravCert)) {
        try {
            qAlt = await openQuest({ name: ALT_NAME, cap: 8000, lumbridgeOk: true, keepAlive: true, burst: true, others: () => (qMain ? [qMain.s] : []) });
            const alt = qAlt;
            altOpen = true;
            if (questStateOf(alt, 'Shield of Arrav') !== 'complete') {
                if (!alt.has(ID.arravCert)) {
                    if (alt.inv().length >= 28) {
                        await alt.walk('alt to varrock west bank free slot', [{ x: 3185, z: 3436, tol: 2 }]);
                        await openBankChecked(alt);
                        const dropItem = alt.inv()[0];
                        if (dropItem) await alt.s.bot.depositItem(dropItem, 1);
                        await closeBankChecked(alt);
                    }
                    if (alt.cheb(3222, 3475) > 2) {
                        await alt.walk('alt palace front 2', [{ x: 3212, z: 3468, tol: 1 }]);
                        await alt.openDoor('alt palace front 2', 3212, 3470);
                        await alt.openDoor('alt roald door', 3219, 3472);
                        await alt.walk('alt to king', [{ x: 3222, z: 3475, tol: 1 }]);
                    }
                    const serveCert = alt.s.bot.serveTrades({ from: exact(MAIN_NAME), maxTrades: 1, timeout: 120_000 });
                    if (q.cheb(3222, 3475) > 2) {
                        await q.walk('to palace king roald', [{ x: 3212, z: 3468, tol: 1 }]);
                        await q.openDoor('palace front roald', 3212, 3470);
                        await q.openDoor('roald door', 3219, 3472);
                        await q.walk('to king roald', [{ x: 3222, z: 3475, tol: 1 }]);
                    }
                    await q.waitUntil(() => sees(q, ALT_NAME), 100);
                    await q.s.bot.trade(exact(ALT_NAME), { give: [{ item: /^certificate$/i, amount: 1 }], timeout: 60_000 });
                    await serveCert;
                    if (!alt.has(ID.arravCert)) throw new Error('Alt missing certificate after resume trade');
                }
                await alt.talk('alt king', /^king roald$/i, [], () => questStateOf(alt, 'Shield of Arrav') === 'complete', { x: 3222, z: 3476 }, 60, true);
                await alt.converse([], () => !alt.dialogOpen(), 10);
            }
            altOpen = false;
            await alt.end(questStateOf(alt, 'Shield of Arrav') === 'complete', 'alt arrav done');
            await settle([alt.s], true, 'alt arrav done');
        } catch (e) {
            altOpen = false;
            qAlt = undefined;
            if (/fleet account claim held by swarm|release peer state unknown/i.test(String(e))) {
                console.log(`Mightyrod busy in swarm (${e}); deferring 2nd Shield of Arrav certificate handoff to sweep8-live.ts`);
            } else {
                throw e;
            }
        }
    }

    // Start Priest in Peril at King Roald (bank deferred Certificate first so Roald doesn't consume dialog on Arrav)
    if (questStateOf(q, 'Priest in Peril') === 'not started') {
        if (q.has(ID.arravCert)) {
            await q.walk('to varrock east bank arrav cert', [{ x: 3253, z: 3420, tol: 2 }]);
            await openBankChecked(q);
            const certItem = q.inv().find((i: any) => i.id === ID.arravCert);
            if (certItem) {
                await q.s.bot.depositItem(certItem, certItem.count ?? 1);
                await q.waitUntil(() => !q.has(ID.arravCert), 10);
            }
            await closeBankChecked(q);
        }
        if (q.cheb(3222, 3475) > 3) {
            await q.walk('to palace king roald priest', [{ x: 3212, z: 3468, tol: 1 }]);
            await q.openDoor('palace front roald priest', 3212, 3470);
            await q.openDoor('roald door priest', 3219, 3472);
            await q.walk('to king roald priest', [{ x: 3222, z: 3475, tol: 1 }]);
        }
        await q.talk('roald priest peril', /^king roald$/i, [/^sure\.?$/i], () => questStateOf(q, 'Priest in Peril') === 'started' || q.sawText(/many thanks adventurer/i), { x: 3222, z: 3476 }, 60);
    }

    // 5. Thessalia (14 gp) + Palace Pie dish (3222,3494,0) + Demon Slayer Keys 2 & 3 (while already in Palace!)
    if (questStateOf(q, 'Demon Slayer') === 'not started') {
        await q.walk('to gypsy aris', [{ x: 3203, z: 3424, tol: 2 }]);
        await q.talk('aris', /^gypsy$/i, [/^ok, here you go/i, /very interesting/i, /who's delrith/i, /okay, where is he/i, /what is the magical incantation/i, /okay, thanks/i], () => q.sawText(/rituals to summon delrith/i), { x: 3203, z: 3424 }, 120);
    }

    const clothesList = [
        { nameOrRe: 'White apron', id: ID.whiteApron, amount: 1 },
        { nameOrRe: 'Pink skirt', id: ID.pinkSkirt, amount: 1 },
        { nameOrRe: 'Priest gown', id: ID.priestTop, amount: 1 },
        { nameOrRe: 'Priest gown', id: ID.priestBot, amount: 1 },
    ];
    for (const cid of [ID.whiteApron, ID.pinkSkirt, ID.priestTop, ID.priestBot]) {
        const extras = q.inv().filter((i: any) => i.id === cid).slice(1);
        for (const extra of extras) {
            await q.s.direct({ type: 'dropItem', slot: extra.slot, reason: 'SDK fast drop extra cloth' });
        }
    }
    const fancyAltIds = new Set([ID.pinkSkirt, ID.priestTop, ID.priestBot]);
    const needThessalia = clothesList.filter(c => !q.has(c.id));
    if (needThessalia.length > 0) {
        const onlyFancyNeeded = needThessalia.every(c => fancyAltIds.has(c.id));
        if (onlyFancyNeeded && q.cheb(3281, 3398) <= 10) {
            await q.openDoor('fancy shop door', 3284, 3396);
            await buyShopResilient(q, /^fancy dress shop owner$/i, needThessalia.map(c => ({ nameOrRe: c.nameOrRe, id: c.id, wantTotal: 1, stackable: false })));
            await q.openDoor('fancy shop door out', 3284, 3396);
        } else {
            await q.walk('to thessalia', [{ x: 3204, z: 3417, tol: 2 }]);
            await buyShopResilient(q, /^thessalia$/i, needThessalia.map(c => ({ nameOrRe: c.nameOrRe, id: c.id, wantTotal: 1, stackable: false })));
            const stillNeedFancy = clothesList.filter(c => !q.has(c.id) && fancyAltIds.has(c.id));
            if (stillNeedFancy.length > 0) {
                await q.walk('to fancy clothes owner', [{ x: 3284, z: 3395, tol: 1 }]);
                await q.openDoor('fancy shop door', 3284, 3396);
                await q.walk('inside fancy clothes', [{ x: 3281, z: 3398, tol: 2 }]);
                await buyShopResilient(q, /^fancy dress shop owner$/i, stillNeedFancy.map(c => ({ nameOrRe: c.nameOrRe, id: c.id, wantTotal: 1, stackable: false })));
                await q.openDoor('fancy shop door out', 3284, 3396);
            }
            if (!q.has(ID.whiteApron)) {
                console.log('WARN Thessalia out of White apron (0t restock missed); Sweep 3 picks up 3010,3208,0 spawn');
            }
        }
    }

    // Romeo & Juliet (start at Juliet)
    const toJuliet = async (label: string) => {
        await q.walk(`${label} house`, [{ x: 3161, z: 3441, tol: 1 }]);
        await q.openDoor(`${label} north door`, 3160, 3440);
        await q.climb(`${label} stairs up`, () => q.locAt(3156, 3435), /climb-up/i, () => q.lvl() === 1);
        await q.openDoor(`${label} door up 1`, 3156, 3431);
        await q.openDoor(`${label} door up 2`, 3159, 3427);
    };
    const downJuliet = async (label: string) => {
        await q.openDoor(`${label} door up 2`, 3159, 3427);
        await q.openDoor(`${label} door up 1`, 3156, 3431);
        await q.climb(`${label} stairs down`, () => q.locAt(3156, 3435), /climb-down/i, () => q.lvl() === 0);
        await q.openDoor(`${label} north door`, 3160, 3440);
        await q.dash(`${label} out`, 3161, 3441, 1);
    };
    if (questStateOf(q, 'Romeo & Juliet') !== 'complete') {
        await toJuliet('juliet 1');
        await q.talk('juliet 1', /^juliet$/i, [/i guess i could find him/i, /certainly, i will do so/i], () => q.has(ID.julietMsg), { x: 3158, z: 3425 });
        await downJuliet('romeo 1');
        await q.walk('to romeo', [{ x: 3211, z: 3425, tol: 3 }]);
        await q.talk('romeo 1', /^romeo$/i, [], () => !q.has(ID.julietMsg), { x: 3211, z: 3425 });
        await q.walk('to lawrence', [{ x: 3254, z: 3475, tol: 3 }]);
        await q.talk('lawrence', /^father lawrence$/i, [], () => q.sawText(/tell him i sent you|need a cadava potion/i), { x: 3254, z: 3475 });
        await q.walk('to apothecary', [{ x: 3195, z: 3405, tol: 2 }]);
        await q.talk('apothecary 1', /^apothecary$/i, [], () => q.sawText(/bring them here when you have them/i), { x: 3195, z: 3404 });
        await q.talk('apothecary 2', /^apothecary$/i, [], () => q.has(ID.cadavaPotion), { x: 3195, z: 3404 });
        await toJuliet('juliet 2');
        await q.talk('juliet 2', /^juliet$/i, [], () => !q.has(ID.cadavaPotion), { x: 3158, z: 3425 });
        await downJuliet('romeo 2');
        await q.walk('to romeo finish', [{ x: 3211, z: 3425, tol: 3 }]);
        await q.talk('romeo 2', /^romeo$/i, [], () => questStateOf(q, 'Romeo & Juliet') === 'complete', { x: 3211, z: 3425 }, 60, true);
        await q.converse([], () => !q.dialogOpen(), 10);
    }

    // 6. Demon Slayer Keys 2 & 3 + Palace Pie Dish + Gertrude's Cat (to S2)
    const stairs = (x: number, zz: number, re: RegExp) => () => q.findLoc(l => Math.abs(l.x - x) <= 1 && Math.abs(l.z - zz) <= 1 && (l.optionsWithIndex ?? []).some((o: any) => re.test(o.text)));
    const gertrudeNotStarted = questStateOf(q, "Gertrude's Cat") === 'not started';
    if (!q.has(ID.key2) && gertrudeNotStarted) {
        await q.walk('to prysin', [{ x: 3211, z: 3460, tol: 2 }, { x: 3207, z: 3472, tol: 1 }]);
        await q.openDoor('prysin door', 3206, 3472);
        await q.talk('prysin 1', /^sir prysin$/i, [/gypsy aris said/i, /i need to find silverlight/i, /he's back/i, /so give me the keys/i, /where can i find captain rovin/i, /better go key hunting/i], () => q.sawText(/gave the other to the wizard traiborn/i), { x: 3204, z: 3473 }, 80);
        await q.openDoor('prysin door out', 3206, 3472);

        await q.walk('to west stairs', [{ x: 3203, z: 3495, tol: 1 }]);
        await q.climb('west stairs 1', stairs(3202, 3497, /climb-up/i), /climb-up/i, () => q.lvl() === 1);
        await q.climb('west stairs 2', stairs(3202, 3497, /climb-up/i), /climb-up/i, () => q.lvl() === 2);
        await q.talk('rovin', /^captain rovin$/i, [/yes,? i know,? but this is important/i, /demon who wants to invade/i], () => q.has(ID.key2), { x: 3204, z: 3496 }, 80);
        await q.climb('west stairs down 2', stairs(3202, 3497, /climb-down/i), /climb-down/i, () => q.lvl() === 1);
        await q.climb('west stairs down 1', stairs(3202, 3497, /climb-down/i), /climb-down/i, () => q.lvl() === 0);
    }

    // Kitchen Pie dish + upstairs Bucket -> sink -> drain -> manhole Key 3
    if (!q.has(ID.pieDish) && gertrudeNotStarted) {
        await q.walk('to kitchen door', [{ x: 3223, z: 3490, tol: 0 }]);
        await q.openDoor('kitchen door', 3223, 3491);
        await pickupAllowed('pickup pie dish', ID.pieDish);
    }
    if (!q.has(ID.key3) && gertrudeNotStarted) {
        if (!q.has(ID.bucket)) {
            await q.dash('to east stairs', 3220, 3495, 1);
            await q.climb('east stairs up', stairs(3218, 3496, /climb-up/i), /climb-up/i, () => q.lvl() === 1);
            await q.openDoor('bucket room door', 3221, 3496);
            await pickupAllowed('pickup bucket', ID.bucket);
            await q.openDoor('bucket room door out', 3221, 3496);
            await q.climb('east stairs down', stairs(3219, 3496, /climb-down/i), /climb-down/i, () => q.lvl() === 0);
        }
        await q.dash('to sink', 3223, 3494, 1);
        await q.openDoor('sink door', 3224, 3493);
        const palaceSink = () => q.locAt(3224, 3494) ?? { id: 874, x: 3224, z: 3494 };
        await q.step('fill bucket', () => q.useOnLoc(ID.bucket, palaceSink()), () => q.has(ID.bucketWater), 10, 4);
        await q.step('pour drain', () => q.useOnLoc(ID.bucketWater, q.locAt(3225, 3495) ?? { id: 2843, x: 3225, z: 3495 }), () => !q.has(ID.bucketWater), 10, 4);
        // Reuse Palace Sink right here for Soft clay + Aggie's Bucket of water (skips 3162->3238 Varrock Fountain backtrack)
        if (q.has(ID.clay) && !q.has(ID.softClay)) {
            await q.step('fill bucket sink clay', () => q.useOnLoc(ID.bucket, palaceSink()), () => q.has(ID.bucketWater), 10, 4);
            await q.step('soften clay sink', () => q.useOnItem(ID.bucketWater, ID.clay), () => q.has(ID.softClay), 5, 3);
        }
        if (!q.has(ID.bucketWater)) {
            await q.step('refill bucket sink', () => q.useOnLoc(ID.bucket, palaceSink()), () => q.has(ID.bucketWater), 10, 4);
        }
        await q.walk('to manhole', [{ x: 3237, z: 3459, tol: 1 }]);
        const manholeOpen = () => !!q.findLoc(l => l.x === 3237 && l.z === 3458 && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text)));
        await q.step('open manhole', () => q.opLoc(q.locAt(3237, 3458) ?? { id: 881, x: 3237, z: 3458 }, 1), () => manholeOpen() || (q.pos()?.worldZ ?? 0) > 9000, 8, 4);
        await q.climb('sewer down', stairs(3237, 3458, /climb-down/i), /climb-down/i, () => (q.pos()?.worldZ ?? 0) > 9000);
        await q.walk('to key 3', [{ x: 3225, z: 9897, tol: 1 }]);
        await pickupAllowed('pickup key 3', ID.key3);
        await q.walk('to sewer ladder up', [{ x: 3237, z: 9859, tol: 1 }]);
        await q.climb('sewer up', stairs(3237, 9858, /climb-up/i), /climb-up/i, () => (q.pos()?.worldZ ?? 0) < 9000);
    }

    // Light 1x Logs at Varrock West Wall (3162,3421) BEFORE Gertrude/Shilop/Pot/Bank so the 100-200t Firemaking burn overlaps passively!
    const chopAndLightForAshes = async () => {
        if (q.has(ID.ashes)) return;
        await q.walk('chop 1 log for ashes', [{ x: 3162, z: 3421, tol: 2 }]);
        for (let i = 0; i < 20 && !q.has(ID.logs); i++) {
            await q.guard('chop log for ashes');
            const t = q.findLoc(l => /^tree$/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /chop/i.test(o.text)));
            if (t) {
                await q.s.direct({ type: 'interactLoc', x: t.x, z: t.z, locId: t.id, optionIndex: q.opIndex(t, /chop/i) || 1, reason: 'SDK fast log ashes' });
                await q.waitUntil(() => q.has(ID.logs), 10);
            } else {
                await waitTicks(q.s, 1);
            }
        }
        if (!q.has(ID.logs)) throw new Error('Failed to chop 1x Logs for Ashes at 3162,3421');
        const burnPos = q.pos();
        if (burnPos) s2LootGuard.recordSelfTile(burnPos.worldX, burnPos.worldZ, q.lvl(), q.T(), ID.ashes);
        const burnRes = await q.s.bot.burnLogs(/^logs$/i);
        if (!burnRes.success && q.has(ID.logs)) {
            await q.step('light log', () => q.useOnItem(ID.tinderbox, ID.logs), () => !q.has(ID.logs), 20, 4);
        }
        const postBurnPos = q.pos();
        if (postBurnPos) s2LootGuard.recordSelfTile(postBurnPos.worldX, postBurnPos.worldZ, q.lvl(), q.T(), ID.ashes);
    };

    if (gertrudeNotStarted && !q.has(ID.ashes)) {
        await chopAndLightForAshes();
    }

    // Gertrude's Cat to Stage 2
    if (gertrudeNotStarted) {
        await q.walk('to gertrude', [{ x: 3151, z: 3413, tol: 2 }]);
        await q.openDoor('gertrude door', 3150, 3412);
        await q.talk('gertrude 1', /^gertrude$/i, [/i suppose i could/i], () => q.sawText(/shilop and wilough/i), { x: 3151, z: 3410 });
        await q.openDoor('gertrude door out', 3150, 3412);
        await q.walk('to shilop', [{ x: 3221, z: 3434, tol: 3 }]);
        const paidShilop = () => q.sawText(/broken fence/i);
        for (let tries = 0; tries < 8 && !paidShilop(); tries++) {
            await q.guard('shilop');
            const s = q.npc(/^shilop$/i), w = q.npc(/^wilough$/i);
            if (!s || !w || Math.max(Math.abs(s.x - w.x), Math.abs(s.z - w.z)) > 2) { await waitTicks(q.s, 1); tries--; continue; }
            await q.talkTo(s.distance <= w.distance ? s : w);
            await q.waitUntil(() => q.dialogOpen(), 12);
            let shut = 0;
            await q.converse([/what will make you tell me/i, /okay then, i'll pay/i], () => { shut = q.dialogOpen() ? 0 : shut + 1; return (paidShilop() && shut >= 2) || shut >= 3; }, 80);
        }
    }

    // 7. Varrock West Re-Bank + Pot + Collect Overlapped Ashes -> Mill flour + Fred Onions -> Ernest the Chicken -> Draynor Hub -> Sedridor
    // Bank surplus first if inventory >= 27 slots (so pickup spare pot never fails at 28/28), then pick spare Pot (3232,3399,0, door 3234,3396)
    let bankedVarrockWest = false;
    const bankVarrockWestBeforeErnest = async () => {
        if (bankedVarrockWest) return;
        await q.walk('to varrock west bank', [{ x: 3185, z: 3436, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([ID.notes, ID.ballWool, ID.clay, ID.softClay, ID.redberries, ID.pot, ID.bucket, ID.bucketWater, ID.pinkSkirt, ID.coins, ID.axe, ID.tinderbox, ID.bread, ID.shrimp]));
        const bankBread = (q.st()?.bank?.items ?? []).find((b: any) => b.id === ID.bread);
        if (bankBread && q.cnt(ID.bread) < 3) {
            await q.s.bot.withdrawItem(bankBread, Math.min(3 - q.cnt(ID.bread), bankBread.count));
            await waitTicks(q.s, 2);
        }
        await closeBankChecked(q);
        bankedVarrockWest = true;
    };

    if (!q.has(ID.pot)) {
        if (q.inv().length >= 27) {
            await bankVarrockWestBeforeErnest();
        }
        await q.walk('to varrock pot door', [{ x: 3234, z: 3395, tol: 1 }]);
        await q.openDoor('varrock pot door', 3234, 3396);
        await q.walk('to varrock pot', [{ x: 3232, z: 3399, tol: 1 }]);
        await pickupAllowed('pickup spare pot', ID.pot);
        await q.openDoor('varrock pot door out', 3234, 3396);
    }

    // Ensure surplus is banked at Varrock West Bank (3185,3436) so we have 15+ free slots before chopping/Ernest (keep Bread/Shrimp against Manor Skeletons!)
    await bankVarrockWestBeforeErnest();

    // Collect overlapped Ashes at 3162,3421 (or light now if skipped earlier)
    await q.walk('collect ashes at varrock west wall', [{ x: 3162, z: 3421, tol: 2 }]);
    if (!await pickupSafeGroundItem(q, s2LootGuard, [ID.ashes], { maxDistance: 8, timeoutTicks: 4 })) {
        const hasFireNearby = (q.st()?.nearbyLocs ?? []).some((l: any) => /fire/i.test(l.name ?? '') && l.distance <= 8);
        if (!hasFireNearby) await chopAndLightForAshes();
        for (let t = 0; t < 220 && !q.has(ID.ashes); t += 2) {
            if (await pickupSafeGroundItem(q, s2LootGuard, [ID.ashes], { maxDistance: 8, timeoutTicks: 4 })) break;
            await waitTicks(q.s, 2);
        }
    }
    if (!q.has(ID.ashes)) throw new Error('Failed picking up self-lit Ashes at 3162,3421');

    // Fallback: soften clay/fill bucket at Palace Sink if skipped earlier (avoid Varrock Fountain east backtrack)
    if (!q.has(ID.softClay) || !q.has(ID.bucketWater)) {
        await q.walk('to varrock square fountain fallback', [{ x: 3237, z: 3434, tol: 2 }]);
        const fountain = () => q.findLoc(l => l.id === 879 || /fountain/i.test(l.name ?? '')) ?? { id: 879, x: 3238, z: 3434 };
        if (!q.has(ID.bucketWater)) await q.step('fill bucket varrock', () => q.useOnLoc(ID.bucket, fountain()), () => q.has(ID.bucketWater), 15, 4);
        if (q.has(ID.clay) && !q.has(ID.softClay)) {
            await q.step('soften clay', () => q.useOnItem(ID.bucketWater, ID.clay), () => q.has(ID.softClay), 5, 3);
            await q.step('refill bucket', () => q.useOnLoc(ID.bucket, fountain()), () => q.has(ID.bucketWater), 15, 4);
        }
    }

    // Stock Pot of flour (Mill Lane Mill) + 2x Onion (Fred's Farm) BEFORE Draynor Manor so Manor exits directly into Draynor Village!
    recordDiscrepancy(
        SWEEP,
        'Sweep 2 Aggie Skin Paste Missing Pot of Flour (aggie.rs2:26)',
        'Guide L165 lists Empty pot + Bucket of water + Ashes (omitting Pot of flour)',
        'aggie.rs2:26 requires pot_flour (not pot_empty) for Skin paste; must keep/mill Pot of flour in Sweep 1 or mill spare Pot at Windmill before Aggie',
        'bug',
        q.T(),
    );
    if (!q.has(ID.potFlour)) {
        await q.walk('to wheat gate ernest', [{ x: 3161, z: 3290, tol: 1 }]);
        await q.openDoor('wheat gate ernest', 3161, 3291);
        await q.walk('to wheat ernest', [{ x: 3155, z: 3300, tol: 2 }]);
        await q.step('pick wheat 2', () => {
            const w = q.findLoc(l => /wheat/i.test(l.name) && (l.optionsWithIndex ?? []).some((o: any) => /pick/i.test(o.text)));
            return w ? q.opLoc(w, q.opIndex(w, /pick/i)) : q.waitTicks(1);
        }, () => q.has(ID.grain), 15, 4);
        await q.walk('to windmill 2', [{ x: 3166, z: 3304, tol: 1 }]);
        await q.openDoor('windmill door 2', 3166, 3303);
        await q.climb('mill 2 L0->L1', () => q.findLoc(l => /ladder/i.test(l.name) && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => q.lvl() === 1);
        await q.climb('mill 2 L1->L2', () => q.findLoc(l => /ladder/i.test(l.name) && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => q.lvl() === 2);
        await q.step('fill hopper 2', () => q.useOnLoc(ID.grain, q.findLoc(l => /hopper/i.test(l.name) && !/controls|lever/i.test(l.name))), () => !q.has(ID.grain), 15, 4);
        const chute0 = q.msgCount(/slides down the chute/i);
        await q.step('operate hopper 2', () => q.opLoc(q.findLoc(l => /hopper controls|lever/i.test(l.name)), 1), () => q.msgCount(/slides down the chute/i) > chute0, 15, 4);
        await q.climb('mill 2 L2->L1', () => q.findLoc(l => /ladder/i.test(l.name) && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))), /climb-down/i, () => q.lvl() === 1);
        await q.climb('mill 2 L1->L0', () => q.findLoc(l => /ladder/i.test(l.name) && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))), /climb-down/i, () => q.lvl() === 0);
        await q.step('empty flour bin 2', () => q.opLoc(q.findLoc(l => /flour bin/i.test(l.name)), 1), () => q.has(ID.potFlour), 15, 4);
    }
    if (q.cnt(ID.onion) < 2) {
        await q.walk('to fred onions', [{ x: 3189, z: 3267, tol: 2 }]);
        while (q.cnt(ID.onion) < 2) {
            const on = q.findLoc(l => /onion/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /pick/i.test(o.text)));
            if (on) {
                const before = q.cnt(ID.onion);
                await q.opLoc(on, q.opIndex(on, /pick/i));
                await q.waitUntil(() => q.cnt(ID.onion) > before, 10);
            } else {
                await waitTicks(q.s, 2);
            }
        }
    }

    // 8. Ernest the Chicken (Draynor Manor)
    await q.walk('to veronica', [{ x: 3110, z: 3330, tol: 2 }]);
    await q.talk('veronica', /^veronica$/i, [/sounds like a quest/i], () => q.sawText(/very grateful/i), { x: 3110, z: 3330 });
    await q.walk('to manor front door', [{ x: 3108, z: 3352, tol: 0 }]);
    await q.step('manor front door', () => q.opLoc({ id: 134, x: 3108, z: 3353 }, 1), () => (q.pos()?.worldZ ?? 0) >= 3354, 10, 4);

    // Pickup Spade (3120,3359,0) & Bronze med helm (3122,3360,0) in East Room
    await q.openDoor('manor east door', 3111, 3358);
    await q.walk('to east room spawns', [{ x: 3120, z: 3359, tol: 1 }]);
    await pickupSafeGroundItem(q, s2LootGuard, [ID.spade], {
        extraAllowlist: [{ id: ID.spade, x: 3120, z: 3359, level: 0 }],
        timeoutTicks: 25,
    });
    if (!q.has(ID.spade)) throw new Error('Failed picking up Manor Spade');
    await pickupSafeGroundItem(q, s2LootGuard, [ID.medHelm], {
        extraAllowlist: [{ id: ID.medHelm, x: 3122, z: 3360, level: 0 }],
        timeoutTicks: 25,
    });
    if (!q.has(ID.medHelm)) throw new Error('Failed picking up Manor Bronze med helm');
    await q.openDoor('manor east door out', 3111, 3358);

    // West room L0 Poison (3097,3366,0) via hall (3109,3358) -> corridor (3106,3368) -> (3101,3371) -> (3099,3366)
    await q.openDoor('manor hall door 1', 3109, 3358);
    await q.walk('to corridor door', [{ x: 3106, z: 3367, tol: 0 }]);
    await q.openDoor('manor corridor door 1', 3106, 3368);
    await q.walk('to nw door', [{ x: 3101, z: 3370, tol: 1 }]);
    await q.openDoor('manor nw door', 3101, 3371);
    await q.walk('to poison door', [{ x: 3100, z: 3366, tol: 0 }]);
    await q.openDoor('manor poison door', 3099, 3366);
    await q.walk('to poison', [{ x: 3097, z: 3366, tol: 1 }]);
    if (!q.has(ID.poison)) await pickupAllowed('pickup poison', ID.poison);

    // Stairs up to L1 -> SW room Fish food (3108,3356,1)
    await q.walk('to poison door out', [{ x: 3099, z: 3366, tol: 0 }]);
    await q.openDoor('manor poison door out', 3099, 3366);
    await q.walk('to nw door out', [{ x: 3101, z: 3371, tol: 0 }]);
    await q.openDoor('manor nw door out', 3101, 3371);
    await q.walk('to corridor door out', [{ x: 3106, z: 3369, tol: 0 }]);
    await q.openDoor('manor corridor door out', 3106, 3368);
    await q.walk('to manor stairs L0', [{ x: 3108, z: 3362, tol: 1 }]);
    await q.climb('manor stairs L0->L1', () => q.locAt(3108, 3363), /climb-up/i, () => q.lvl() === 1);
    await q.walk('to fish food', [{ x: 3108, z: 3356, tol: 1 }]);
    if (!q.has(ID.fishFood)) await pickupAllowed('pickup fish food', ID.fishFood);
    await q.step('poison fish food', () => q.useOnItem(ID.poison, ID.fishFood), () => q.has(ID.poisonedFood), 5, 3);
    await q.walk('to manor stairs L1', [{ x: 3108, z: 3362, tol: 1 }]);
    await q.climb('manor stairs L1->L0', () => q.locAt(3108, 3364) ?? q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))), /climb-down/i, () => q.lvl() === 0);

    // Exit east manor door (loc 136 at 3123,3360) -> Fountain (3087,3334) -> Compost (3084,3360) -> Re-enter front door
    await q.walk('to manor east exit', [{ x: 3122, z: 3360, tol: 0 }]);
    await q.openDoor('manor east exit', 3123, 3360);
    await q.walk('to fountain', [{ x: 3088, z: 3336, tol: 2 }]);
    const poured = () => q.msgCount(/then die and float/i) > 0;
    await q.step('pour fountain', () => q.useOnLoc(ID.poisonedFood, { id: 153, x: 3087, z: 3334 }), poured, 10, 4);
    await q.step('search fountain', () => q.opLoc({ id: 153, x: 3087, z: 3334 }, 1), () => q.dialogOpen() || q.has(ID.gauge), 8, 4);
    await q.converse([], () => q.has(ID.gauge) && !q.dialogOpen(), 15);
    await q.walk('to compost', [{ x: 3085, z: 3360, tol: 1 }]);
    await q.step('dig compost', () => q.useOnLoc(ID.spade, { id: 152, x: 3084, z: 3360 }), () => q.has(ID.closetKey), 12, 4);

    // Re-enter manor -> Closet Rubber tube -> Bookcase -> 23-step basement Oil can -> Oddenstein
    await q.walk('to manor front door 2', [{ x: 3108, z: 3352, tol: 0 }]);
    await q.step('manor front door 2', () => q.opLoc({ id: 134, x: 3108, z: 3353 }, 1), () => (q.pos()?.worldZ ?? 0) >= 3354, 10, 4);
    await setPfm(true);
    await q.openDoor('hall door', 3109, 3358);
    const closet = { id: 131, x: 3107, z: 3367 };
    await q.step('closet in', () => q.useOnLoc(ID.closetKey, closet), () => (q.pos()?.worldX ?? 0) >= 3108 && (q.pos()?.worldZ ?? 0) >= 3365, 15, 4);
    if (!q.has(ID.tube)) await pickupAllowed('pickup tube', ID.tube, 25);
    await q.step('closet out', () => q.useOnLoc(ID.closetKey, closet), () => (q.pos()?.worldX ?? 9999) <= 3107 && (q.pos()?.worldZ ?? 0) >= 3365, 15, 4);

    await q.walk('to bookcase', [{ x: 3098, z: 3358, tol: 0 }]);
    await q.step('bookcase', () => q.opLoc({ id: 155, x: 3097, z: 3358 }, 1), () => (q.pos()?.worldX ?? 9999) <= 3096, 10, 4);
    await q.climb('basement down', () => q.locAt(3092, 3362) ?? { id: 133, x: 3092, z: 3362 }, /climb/i, () => (q.pos()?.worldZ ?? 0) > 9000);
    await setPfm(false);

    const LEVER: Record<string, Loc> = {
        A: { id: 146, x: 3108, z: 9745 }, B: { id: 147, x: 3118, z: 9752 }, C: { id: 148, x: 3112, z: 9760 },
        D: { id: 149, x: 3108, z: 9767 }, E: { id: 150, x: 3097, z: 9767 }, F: { id: 151, x: 3096, z: 9765 },
    };
    const DOOR: Record<string, Loc> = {
        '1to2': { id: 137, x: 3105, z: 9765 }, '2to3': { id: 138, x: 3100, z: 9765 }, '4to5': { id: 139, x: 3105, z: 9760 },
        '5to6': { id: 140, x: 3100, z: 9760 }, '8to9': { id: 141, x: 3100, z: 9755 }, '2to5': { id: 142, x: 3102, z: 9763 },
        '3to6': { id: 143, x: 3097, z: 9763 }, '4to7': { id: 144, x: 3108, z: 9758 }, '5to8': { id: 145, x: 3102, z: 9758 },
    };
    const room = (x: number, z: number): string => {
        if (z < 9758) return x >= 3100 ? 'S' : 'R9';
        if (x >= 3105) return 'CA';
        if (z >= 9763) return x >= 3100 ? 'R2' : 'R3';
        return x >= 3100 ? 'R5' : 'R6';
    };
    const SIDES: Record<string, [string, string]> = {
        '1to2': ['CA', 'R2'], '2to3': ['R2', 'R3'], '4to5': ['CA', 'R5'], '5to6': ['R5', 'R6'], '8to9': ['S', 'R9'],
        '2to5': ['R2', 'R5'], '3to6': ['R3', 'R6'], '4to7': ['CA', 'S'], '5to8': ['R5', 'S'],
    };
    const ROUTE: Array<[string, string]> = [
        ['lever', 'B'], ['lever', 'A'], ['door', '4to7'], ['lever', 'D'], ['door', '4to5'], ['door', '5to8'],
        ['lever', 'A'], ['lever', 'B'], ['door', '5to8'], ['door', '5to6'], ['door', '3to6'], ['lever', 'F'],
        ['lever', 'E'], ['door', '2to3'], ['door', '1to2'], ['lever', 'C'], ['door', '1to2'], ['door', '2to3'],
        ['lever', 'E'], ['door', '2to3'], ['door', '2to5'], ['door', '5to8'], ['door', '8to9'],
    ];
    const pulls = () => q.msgCount(/you pull lever/i);
    for (const [kind, key] of ROUTE) {
        if (kind === 'lever') {
            const n0 = pulls();
            await q.step(`lever ${key}`, () => q.opLoc(LEVER[key]!, 1), () => pulls() > n0, 15, 4);
        } else {
            const [a, b] = SIDES[key]!;
            const to = room(q.pos()!.worldX, q.pos()!.worldZ) === a ? b : a;
            await q.step(`door ${key} -> ${to}`, () => q.opLoc(DOOR[key]!, 1), () => room(q.pos()!.worldX, q.pos()!.worldZ) === to, 15, 4);
        }
    }
    if (!q.has(ID.oilCan)) await pickupAllowed('pickup oil can', ID.oilCan, 25);
    await q.step('door 8to9 back', () => q.opLoc(DOOR['8to9']!, 1), () => room(q.pos()!.worldX, q.pos()!.worldZ) === 'S', 15, 4);
    await q.climb('basement up', () => q.locAt(3117, 9754) ?? { id: 132, x: 3117, z: 9754 }, /climb/i, () => (q.pos()?.worldZ ?? 0) < 9000);
    await q.step('lever out', () => q.opLoc({ id: 160, x: 3096, z: 3357 }, 1), () => (q.pos()?.worldX ?? 0) >= 3098, 10, 4);
    await setPfm(true);
    await q.walk('to stairs 0', [{ x: 3108, z: 3362, tol: 1 }]);
    await q.climb('stairs 0->1', () => q.locAt(3108, 3363) ?? { id: 1730, x: 3108, z: 3363 }, /climb/i, () => q.lvl() === 1);
    await setPfm(false);
    await q.walk('to spiral stairs', [{ x: 3104, z: 3361, tol: 1 }]);
    await q.climb('stairs 1->2', () => q.locAt(3104, 3362) ?? { id: 1738, x: 3104, z: 3362 }, /climb/i, () => q.lvl() === 2);
    await q.openDoor('lab door', 3108, 3364);
    await q.talk('oddenstein 1', /^professor oddenstein$/i, [/looking for a guy called ernest/i, /change him back this instant/i], () => q.sawText(/missing the pressure gauge/i), { x: 3110, z: 3367 }, 60);
    await q.talk('oddenstein 2', /^professor oddenstein$/i, [], () => questStateOf(q, 'Ernest the Chicken') === 'complete', { x: 3110, z: 3367 }, 60, true);
    await q.converse([], () => !q.dialogOpen(), 15);

    // Exit Draynor Manor: L2 lab door -> spiral stairs L2->L1 (1740 at 3105,3363; approach north 3105,3364) -> main stairs L1->L0 -> East exit door (136 at 3123,3360)
    await q.openDoor('lab door out', 3108, 3364);
    await q.walk('to manor stairs L2', [{ x: 3105, z: 3364, tol: 0 }]);
    await q.climb('manor L2->L1', () => q.locAt(3105, 3363) ?? q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-down|down/i.test(o.text))), /climb-down|down/i, () => q.lvl() === 1);
    await q.walk('to manor stairs L1 out', [{ x: 3105, z: 3366, tol: 1 }, { x: 3108, z: 3366, tol: 0 }]);
    await q.climb('manor L1->L0 2', () => q.locAt(3108, 3364) ?? q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-down|down/i.test(o.text))), /climb-down|down/i, () => q.lvl() === 0);
    await setPfm(true);
    await q.openDoor('manor east door 2', 3111, 3358);
    await q.walk('to manor east exit 2', [{ x: 3122, z: 3360, tol: 0 }]);
    await q.openDoor('manor east exit 2', 3123, 3360);
    await setPfm(false);

    // 10. Draynor Village Hub: Cheese (3084,3261), Morgan + 2x Garlic (3096,3268,1), Aggie (Skin paste + Yellow dye), Ned (Plain wig + Rope), Blonde wig, Leela, Lady Keli (Key print)
    await q.walk('to aggie door', [{ x: 3089, z: 3258, tol: 1 }]);
    await q.openDoor('aggie/cheese door', 3088, 3258);
    await q.walk('to cheese', [{ x: 3084, z: 3261, tol: 1 }]);
    if (!q.has(ID.cheese)) await pickupAllowed('pickup cheese', ID.cheese);

    // Aggie (Skin paste + Yellow dye)
    await q.talk('aggie paste', /^aggie$/i, [/make skin paste/i, /mix me some skin paste/i], () => q.has(ID.skinPaste), { x: 3086, z: 3258 }, 60);
    await q.step('aggie yellow dye', () => {
        const aggie = q.npc(/^aggie$/i);
        return aggie ? q.useOnNpc(ID.onion, aggie) : q.waitTicks(1);
    }, () => q.has(ID.yellowDye) || q.dialogOpen(), 15, 4);
    await q.converse([], () => q.has(ID.yellowDye) && !q.dialogOpen(), 15);
    await q.openDoor('aggie door out', 3088, 3258);

    // Morgan + 2x Garlic (upstairs cupboard 3096,3268,1)
    await q.walk('to morgan', [{ x: 3098, z: 3267, tol: 1 }]);
    await q.openDoor('morgan door', 3098, 3266);
    await q.talk('morgan', /^morgan$/i, [/up for an adventure/i], () => questStateOf(q, 'Vampire Slayer') === 'started', { x: 3098, z: 3268 });
    await q.climb('morgan stairs up', () => q.locAt(3100, 3267, /stair/i) ?? q.findLoc(l => /stair/i.test(l.name ?? '')), /climb-up/i, () => q.lvl() === 1);
    while (q.cnt(ID.garlic) < 2) {
        const shut = q.findLoc(l => /cupboard/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /^open$/i.test(o.text)));
        if (shut) { await q.opLoc(shut, q.opIndex(shut, /^open$/i)); await waitTicks(q.s, 2); }
        const open = q.findLoc(l => /cupboard/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /^search$/i.test(o.text)));
        if (open) {
            const before = q.cnt(ID.garlic);
            await q.opLoc(open, q.opIndex(open, /^search$/i));
            await q.waitUntil(() => q.cnt(ID.garlic) > before, 10);
        } else {
            await waitTicks(q.s, 2);
        }
    }
    await q.climb('morgan stairs down', () => q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))), /climb-down/i, () => q.lvl() === 0);
    await q.openDoor('morgan door out', 3098, 3266);

    // Ned (Plain wig + Rope) -> Blonde wig
    await q.walk('to ned', [{ x: 3101, z: 3258, tol: 1 }]);
    await q.openDoor('ned door', 3101, 3258);
    await q.talk('ned wig', /^ned$/i, [/other things from wool/i, /some sort of wig/i, /please, make me a wig/i], () => q.has(ID.plainWig), { x: 3100, z: 3258 }, 60);
    await q.talk('ned rope', /^ned$/i, [/would like some rope/i, /please sell me some rope/i], () => q.has(ID.rope), { x: 3100, z: 3258 }, 60);
    await q.openDoor('ned door out', 3101, 3258);
    }

    // Bank Wig/Paste/Cheese/Garlic/Rope/etc. at Draynor Bank (keep softClay + notes + coins + bread) so Jail Guards/hp-floor can never eat Cheese!
    if (!draynorLateReady || (!q.has(ID.keyPrint) && !q.has(ID.softClay)) || (questStateOf(q, 'Rune Mysteries Quest') !== 'complete' && !q.has(ID.notes))) {
        const bankTarget = draynorLateReady && (q.pos()?.worldZ ?? 0) > 3340
            ? { x: 3185, z: 3436, tol: 2 }
            : { x: 3092, z: 3243, tol: 2 };
        let dyedOnWalk = false;
        await walkWithWeave(
            q,
            () => q.walk('to bank pre keli', [bankTarget]),
            async () => {
                if (!dyedOnWalk && q.has(ID.yellowDye) && q.has(ID.plainWig) && !q.has(ID.blondWig)) {
                    dyedOnWalk = true;
                    await q.useOnItem(ID.yellowDye, ID.plainWig);
                }
            },
        );
        if (q.has(ID.yellowDye) && q.has(ID.plainWig) && !q.has(ID.blondWig)) {
            await q.step('dye wig', () => q.useOnItem(ID.yellowDye, ID.plainWig), () => q.has(ID.blondWig), 5, 3);
        }
        await openBankChecked(q);
        if (draynorLateReady) {
            const bankItems: any[] = q.st()?.bank?.items ?? [];
            const bankHas = (id: number) => bankItems.some((b: any) => b.id === id && b.count > 0);
            const needKeyPrint = !q.has(ID.keyPrint) && questStateOf(q, 'Prince Ali Rescue') !== 'complete';
            const needSoftClay = needKeyPrint && !q.has(ID.softClay);
            const needNotes = questStateOf(q, 'Rune Mysteries Quest') !== 'complete' && !q.has(ID.notes);
            const needList: Array<{ id: number; amount: number }> = [];
            if (needSoftClay && bankHas(ID.softClay)) {
                needList.push({ id: ID.softClay, amount: 1 });
            } else if (needSoftClay) {
                const bestPick2 = bestOwnedPickaxeId(q) ?? ID.pickaxe;
                if (!q.has(ID.clay) && bankHas(ID.clay)) needList.push({ id: ID.clay, amount: 1 });
                else if (!q.has(ID.clay) && !hasAnyOwnedPickaxe(q, { includeBank: false }) && bankHas(bestPick2)) needList.push({ id: bestPick2, amount: 1 });
                if (!q.has(ID.bucketWater)) {
                    if (bankHas(ID.bucketWater)) needList.push({ id: ID.bucketWater, amount: 1 });
                    else if (!q.has(ID.bucket) && bankHas(ID.bucket)) needList.push({ id: ID.bucket, amount: 1 });
                }
            }
            if (needNotes && bankHas(ID.notes)) needList.push({ id: ID.notes, amount: 1 });
            if (!q.has(ID.bread) && bankHas(ID.bread)) needList.push({ id: ID.bread, amount: 1 });
            console.log(`NOTE sweep2 late-recovery needSoftClay=${needSoftClay} needNotes=${needNotes} withdraw=${JSON.stringify(needList)} bankCount=${bankItems.length}`);
            if (needList.length > 0) await withdrawIds(q, needList);
            await closeBankChecked(q);
            if (needSoftClay && !q.has(ID.softClay)) {
                if (!q.has(ID.clay)) {
                    await q.walk('to sw mine clay recovery', [{ x: 3180, z: 3371, tol: 2 }]);
                    for (let i = 0; i < 20 && !q.has(ID.clay); i++) {
                        const rock = q.findLoc(l => l.id === 2108 || l.id === 2109);
                        if (rock) {
                            await q.opLoc(rock, 1);
                            await q.waitUntil(() => q.has(ID.clay), 8);
                        } else {
                            await waitTicks(q.s, 2);
                        }
                    }
                    if (!q.has(ID.clay)) throw new Error('Failed to mine 1x Clay during recovery');
                }
                if (!q.has(ID.bucket) && !q.has(ID.bucketWater)) {
                    const findStairs = (x: number, zz: number, re: RegExp) => () =>
                        q.findLoc(l => Math.abs(l.x - x) <= 1 && Math.abs(l.z - zz) <= 1 && (l.optionsWithIndex ?? []).some((o: any) => re.test(o.text)));
                    await q.walk('to palace front bucket rec', [{ x: 3212, z: 3468, tol: 1 }]);
                    await q.openDoor('palace front bucket rec', 3212, 3470);
                    await q.walk('to east stairs bucket rec', [{ x: 3220, z: 3495, tol: 1 }]);
                    await q.climb('east stairs up bucket rec', findStairs(3218, 3496, /climb-up/i), /climb-up/i, () => q.lvl() === 1);
                    await q.openDoor('bucket room door rec', 3221, 3496);
                    if (!q.has(ID.bucket)) await pickupAllowed('pickup bucket rec', ID.bucket);
                    await q.openDoor('bucket room door out rec', 3221, 3496);
                    await q.climb('east stairs down bucket rec', findStairs(3219, 3496, /climb-down/i), /climb-down/i, () => q.lvl() === 0);
                    await q.walk('out palace front bucket rec', [{ x: 3212, z: 3471, tol: 1 }]);
                    await q.openDoor('palace front out bucket rec', 3212, 3470);
                }
                if (!q.has(ID.bucketWater)) {
                    await q.walk('to varrock fountain recovery', [{ x: 3237, z: 3434, tol: 2 }]);
                    const fountain = () => q.findLoc(l => l.id === 879 || /fountain/i.test(l.name ?? '')) ?? { id: 879, x: 3238, z: 3434 };
                    await q.step('fill bucket varrock recovery', () => q.useOnLoc(ID.bucket, fountain()), () => q.has(ID.bucketWater), 15, 4);
                }
                await q.step('soften clay recovery', () => q.useOnItem(ID.bucketWater, ID.clay), () => q.has(ID.softClay), 5, 3);
            }
            if (needNotes && !q.has(ID.notes)) {
                await q.walk('to aubury recovery', [{ x: 3253, z: 3398, tol: 1 }]);
                await q.openDoor('aubury door', 3253, 3399);
                await q.talk('aubury recovery', /^aubury$/i, [], () => q.has(ID.notes), { x: 3253, z: 3402 }, 60);
                await q.openDoor('aubury door out', 3253, 3399);
            }
            if (hasAnyOwnedPickaxe(q, { includeBank: false }) || q.has(ID.bucket) || q.has(ID.bucketWater)) {
                await q.walk('to draynor bank post recovery', [{ x: 3092, z: 3243, tol: 2 }]);
                await openBankChecked(q);
                await depositAllExceptIds(q, new Set([ID.softClay, ID.notes, ID.coins, ID.bread]));
                await closeBankChecked(q);
            }
        } else {
            await depositAllExceptIds(q, new Set([ID.softClay, ID.notes, ID.coins, ID.bread]));
            await closeBankChecked(q);
        }
    }

    // Lady Keli (3128,3244, jail door 3128,3246) — recharge Prayer if low, then turn PFM ON BEFORE approaching jail guards!
    if (!q.has(ID.keyPrint) && questStateOf(q, 'Prince Ali Rescue') !== 'complete') {
        if ((q.st()?.prayers?.prayerPoints ?? 0) < 25) {
            await rechargePrayerOptimal(q, { fallbackAltar: { id: 409, x: 3243, z: 3205, standX: 3243, standZ: 3206 } });
        }
        await setPfm(true);
        const inJailBounds = (x: number, z: number) => x >= 3122 && x <= 3130 && z >= 3240 && z <= 3246;
        const insideJailCell = () => {
            const p = q.pos();
            return !!p && inJailBounds(p.worldX, p.worldZ);
        };
        const guardInside = () => (q.st()?.nearbyNpcs ?? []).find(
            (n: any) => /^jail guard$/i.test(n.name) && inJailBounds(n.x, n.z),
        );
        const closeJailDoor = async () => {
            const d = q.findLoc(l => Math.abs(l.x - 3128) <= 1 && Math.abs(l.z - 3246) <= 1 && (l.optionsWithIndex ?? []).some((o: any) => /^close$/i.test(o.text)));
            if (d) {
                await q.opLoc(d, q.opIndex(d, /^close$/i));
                await waitTicks(q.s, 2);
            }
        };
        await q.walk('to jail approach', [{ x: 3128, z: 3247, tol: 1 }]);
        for (let attempt = 0; attempt < 8 && !q.has(ID.keyPrint); attempt++) {
            let keli = q.npc(/^lady keli$/i);
            if (!keli) {
                await q.openDoor('jail door find keli', 3128, 3246);
                await q.walk('inside jail find keli', [{ x: 3128, z: 3244, tol: 1 }]);
                keli = q.npc(/^lady keli$/i);
            }
            if (!keli) {
                await waitTicks(q.s, 2);
                continue;
            }
            const keliIn = inJailBounds(keli.x, keli.z);
            if (keliIn) {
                if (!insideJailCell()) {
                    await q.openDoor('jail door', 3128, 3246);
                    await q.walk('inside jail cell', [{ x: 3128, z: 3244, tol: 1 }]);
                }
                await closeJailDoor();
                if (guardInside()) {
                    await q.walk('jail door lure step', [{ x: 3128, z: 3245, tol: 0 }]);
                    await q.openDoor('jail door lure out', 3128, 3246);
                    await q.walk('lure guard out', [{ x: 3128, z: 3252, tol: 1 }]);
                    await q.waitUntil(() => !guardInside(), 8);
                    continue;
                }
            } else {
                if (insideJailCell()) {
                    await q.walk('jail door exit to keli', [{ x: 3128, z: 3245, tol: 0 }]);
                    await q.openDoor('jail door out to keli', 3128, 3246);
                }
                await q.walk('walk to outside keli', [{ x: keli.x, z: keli.z, tol: 1 }]);
            }
            keli = q.npc(/^lady keli$/i) ?? keli;
            if (keli.reachable === false) {
                await q.openDoor('jail door retry', 3128, 3246);
                await q.walk('keli reach retry', [{ x: keli.x, z: keli.z, tol: 1 }]);
                keli = q.npc(/^lady keli$/i) ?? keli;
            }
            const tr: any = await q.talkTo(keli);
            if (tr && tr.success === false) console.log(`WARN talk keli: ${tr.reason ?? ''} ${tr.message ?? ''}`);
            await q.waitUntil(() => q.dialogOpen() && !!q.npc(/^lady keli$/i) && q.cheb(q.npc(/^lady keli$/i).x, q.npc(/^lady keli$/i).z) <= 1, 15);
            if (!q.dialogOpen()) {
                const m: any = q.npc(/^lady keli$/i);
                const p = q.pos();
                console.log(`WARN keli no dialog: npc=${m?.x},${m?.z} reach=${m?.reachable} me=${p?.worldX},${p?.worldZ}`);
                continue;
            }
            let shut = 0;
            await q.converse([/you are famous in runescape/i, /latest plan/i, /will not try to get him out/i, /could i see the key/i, /touch the key/i], () => {
                shut = q.dialogOpen() ? 0 : shut + 1;
                return q.has(ID.keyPrint) || shut >= 3;
            }, 80);
            if (!q.has(ID.keyPrint)) {
                const pages = (q.st()?.recentDialogs ?? []).slice(-2).map((d: any) => (d.text ?? []).join(' ').slice(0, 60)).join(' | ');
                const gs = (q.st()?.nearbyNpcs ?? []).filter((n: any) => /^jail guard$/i.test(n.name)).map((n: any) => `${n.x},${n.z}`).join(';');
                console.log(`WARN keli dialog ended without keyPrint (softClay=${q.cnt(ID.softClay)}, t=${q.T()}, guards=[${gs}], pages=${pages})`);
            }
        }
        if (!q.has(ID.keyPrint)) {
            if (insideJailCell()) {
                await q.walk('jail door exit step fail', [{ x: 3128, z: 3245, tol: 0 }]);
                await q.openDoor('jail door out fail', 3128, 3246);
            }
            await q.walk('clear jail guards fail', [{ x: 3092, z: 3243, tol: 2 }]);
            await safeEscapeCombat(q.s).catch(() => {});
            await setPfm(false);
            throw new Error('keli key print');
        }
        if (insideJailCell()) {
            await q.walk('jail door exit step', [{ x: 3128, z: 3245, tol: 0 }]);
            await q.openDoor('jail door out', 3128, 3246);
        }
        await q.walk('clear jail guards', [{ x: 3112, z: 3210, tol: 2 }]);
        await setPfm(false);
    }

    // 11. Wizards' Tower -> Sedridor finish Rune Mysteries
    if (questStateOf(q, 'Rune Mysteries Quest') !== 'complete') {
    await q.walk('to wizards tower finish rm', [{ x: 3109, z: 3167, tol: 1 }]);
    await q.openDoor('tower north door', 3109, 3166);
    await q.dash('tower hall', 3108, 3164, 1);
    await q.openDoor('tower inner door', 3107, 3162);
    await q.climb('tower ladder down', () => q.locAt(3104, 3162), /climb-down/i, () => (q.pos()?.worldZ ?? 0) > 9000);
    await q.dash('sedridor door', 3108, 9570, 1);
    await q.openDoor('sedridor door open', 3108, 9570);
    await q.talk('sedridor finish', /^sedridor$/i, [], () => questStateOf(q, 'Rune Mysteries Quest') === 'complete', { x: 3103, z: 9571 }, 60, true);
    await q.converse([], () => !q.dialogOpen(), 15);
    await q.openDoor('sedridor door exit', 3108, 9570);
    await q.dash('to tower ladder up', 3104, 9576, 1);
    await q.climb('tower ladder up', () => q.locAt(3103, 9576), /climb-up|climb/i, () => (q.pos()?.worldZ ?? 0) < 9000);
    await q.openDoor('tower inner out', 3107, 3162);
    await q.openDoor('tower outer out', 3109, 3166);
    }

    logCheckpoint(q, SWEEP, tracker, {
        expectedQp: 14,
        expectedCompleted: [
            "Cook's Assistant", 'Sheep Shearer', 'The Restless Ghost',
            'Rune Mysteries Quest', 'Romeo & Juliet', 'Shield of Arrav', 'Ernest the Chicken',
        ],
        expectedStarted: ['Lost City', 'Prince Ali Rescue', 'Demon Slayer', 'Priest in Peril', 'Vampire Slayer', "Gertrude's Cat"],
        expectedMinLevels: { Prayer: 47, Cooking: 30, Crafting: 25, Woodcutting: 17, Fletching: 10, Thieving: 10, Hitpoints: 10 },
    });

    await safeEndQuest(q, true, `Sweep 2 complete ticks=${q.T()}`);
} catch (e) {
    recordDiscrepancy(SWEEP, 'Sweep 2 Execution Error', 'Clean completion', String(e), 'bug', qMain?.T() ?? qAlt?.T() ?? 0);
    const failQ = qMain ?? qAlt;
    if (failQ) {
        await safeEscapeCombat(failQ.s).catch(() => {});
        const extra = [qMain?.s, qAlt?.s].filter((s): s is NonNullable<typeof s> => Boolean(s) && s !== failQ.s);
        await safeFailQuest(failQ, String(e), extra);
    }
}

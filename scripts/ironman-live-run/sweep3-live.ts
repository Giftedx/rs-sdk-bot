// Strict Ironman live run, quest sweep 3 (standalone script): its receipt passes at 21 quest points or more
// (stage-receipt.ts).

import { waitTicks } from '../../packages/core/src/ticks';
import { openQuest } from '../../scripts/generated/quest-lib';
import {
    bestOwnedPickaxeId,
    buyAcrossShopsFallback,
    buyShopResilient,
    createOwnKillLootGuard,
    createPrayerFlicker,
    fastKillAndLoot,
    fastMineRock,
    fastThieveKnight,
    hasAnyOwnedPickaxe,
    installSafeProcessHooks,
    isPlayerTargetingNpc,
    PICKAXE_IDS,
    pickupSafeGroundItem,
    rechargePrayerOptimal,
    safeEndQuest,
    safeEscapeCombat,
    safeFailQuest,
} from './live-safety';
import {
    attachTracker,
    closeBankChecked,
    depositAllExceptIds,
    equipById,
    itemId,
    logCheckpoint,
    openBankChecked,
    questStateOf,
    recordDiscrepancy,
    skillLvl,
    withdrawIds,
} from '../ironman-live-test/audit-helpers';

const SWEEP = 3;
const MAIN_NAME = process.argv[2]!;

const ID = {
    coins: itemId('coins'),
    axe: itemId('bronze_axe'),
    pickaxe: itemId('bronze_pickaxe'),
    spade: itemId('spade'),
    tinderbox: itemId('tinderbox'),
    knife: itemId('knife'),
    sword: itemId('bronze_sword'),
    shield: itemId('wooden_shield'),
    shortbow: itemId('shortbow'),
    bronzeArrow: itemId('bronze_arrow'),
    ironArrow: itemId('iron_arrow'),
    crossbow: itemId('crossbow'),
    bolt: itemId('bolt'),
    bronzeArrowheads: itemId('bronze_arrowheads'),
    headlessArrow: itemId('headless_arrow'),
    arrowShaft: itemId('arrow_shaft'),
    feather: itemId('feather'),
    whiteApron: itemId('white_apron'),
    bronzeBar: itemId('bronze_bar'),
    hammer: itemId('hammer'),
    onion: itemId('onion'),
    redberries: itemId('redberries'),
    eyeNewt: itemId('eye_of_newt'),
    sardine: itemId('raw_sardine'),
    chocolate: itemId('chocolate_bar'),
    potFlour: itemId('pot_flour'),
    rawBeef: itemId('raw_beef'),
    cookedMeat: itemId('cooked_meat'),
    burntMeat: itemId('burnt_meat'),
    rawChicken: itemId('raw_chicken'),
    rawRat: itemId('raw_rat_meat'),
    rawBear: itemId('raw_bear_meat'),
    ratTail: 300,
    snapeGrass: itemId('snape_grass'),
    rum: 431,
    banana: itemId('banana'),
    chestKey: 432,
    redBead: 1470,
    yellowBead: 1472,
    blackBead: 1474,
    whiteBead: 1476,
    clay: itemId('clay'),
    copper: itemId('copper_ore'),
    tin: itemId('tin_ore'),
    iron: itemId('iron_ore'),
    woadLeaf: itemId('woadleaf'),
    ironChain: itemId('iron_chainbody'),
    goblinMail: 288,
    orangeMail: 286,
    blueMail: 287,
    pestle: itemId('pestle_and_mortar'),
    redDye: itemId('reddye'),
    yellowDye: itemId('yellowdye'),
    blueDye: itemId('bluedye'),
    orangeDye: itemId('orangedye'),
    bones: itemId('bones'),
    key1: 2399,
    bread: itemId('bread'),
    shrimp: itemId('shrimp'),
    air: itemId('airrune'),
    fire: itemId('firerune'),
    water: itemId('waterrune'),
    earth: itemId('earthrune'),
    mind: itemId('mindrune'),
    law: itemId('lawrune'),
};

const BEADS = [ID.redBead, ID.yellowBead, ID.blackBead, ID.whiteBead];
const ENCH = [522, 523, 524, 525];

const q = await openQuest({ name: MAIN_NAME, cap: 26000, lumbridgeOk: true, eatAt: 8, food: [ID.banana, ID.bread], keepAlive: true, burst: true });
installSafeProcessHooks(() => [q.s], { watchAbortFlag: true });
const tracker = attachTracker(q);
const s3Guard = createOwnKillLootGuard();

try {
    // Utility: toggle/flick Protect from Melee safely in combat loops (same-tick off+on stops prayer drain!)
    const pfmFlick = createPrayerFlicker(14);
    const pfmOn = () => !!q.st()?.prayers?.activePrayers?.[14];
    const pfmSet = async (want: boolean) => {
        if (pfmOn() === want) return;
        if (want && (q.st()?.prayers?.prayerPoints ?? 0) <= 0) return;
        await q.step(`pfm ${want ? 'on' : 'off'}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: 14, reason: 'SDK' }), () => pfmOn() === want, 4, 3);
    };
    const startPfmFlick = async () => {
        pfmFlick.reset();
        await pfmSet(true);
        const off = q.s.onTick(() => {
            if ((q.st()?.prayers?.prayerPoints ?? 0) > 0) {
                void pfmFlick.tick(q, true);
            }
        });
        return async () => { off(); await pfmSet(false); };
    };
    const killOneAndLoot = async (label: string, npcRe: RegExp, dropId: number, usePfm = false, maxTicks = 600) => {
        const stopFlick = usePfm ? await startPfmFlick() : undefined;
        const startCount = q.cnt(dropId);
        try {
            await fastKillAndLoot(q, {
                label,
                guard: s3Guard,
                npcFilter: n => npcRe.test(n.name ?? ''),
                lootIds: [dropId],
                done: () => q.cnt(dropId) > startCount,
                maxLootDist: 12,
                maxTicks,
                onBeforeTick: async budget => {
                    if (q.hp() <= 14 && q.has(ID.banana) && budget.consume(1)) {
                        const ban = q.inv().find((x: any) => x.id === ID.banana);
                        if (ban) await q.s.direct({ type: 'useInventoryItem', slot: ban.slot, optionIndex: 1, reason: 'SDK combat eat' });
                    }
                    const eq = q.st()?.equipment ?? [];
                    const usingXbow = eq.some((e: any) => e?.id === ID.crossbow);
                    const usingBow = eq.some((e: any) => e?.id === ID.shortbow);
                    const hasBowAmmo = [ID.bronzeArrow, ID.ironArrow].some(id => q.has(id) || eq.some((e: any) => e?.id === id));
                    const hasXbowAmmo = q.has(ID.bolt) || eq.some((e: any) => e?.id === ID.bolt);
                    const hasValidAmmo = usingXbow ? hasXbowAmmo : usingBow ? hasBowAmmo : true;
                    if (!hasValidAmmo && q.has(ID.sword)) {
                        await equipById(q, ID.sword);
                    }
                },
            });
            if (q.cnt(dropId) === startCount) throw new Error(`${label} failed to loot item ${dropId}`);
        } finally {
            if (stopFlick) await stopFlick();
        }
    };

    // 1. Draynor Bank Hub: Phase 3A light pack (Coins, White apron, Shortbow + Bronze arrows equipped, Sword, Bread x2)
    // Keeping only ~5/28 slots leaves plenty of room for 10x Banana + Karamjan rum + 4x Imp Beads!
    const pStart = q.pos();
    if (pStart && pStart.level === 0 && pStart.worldX >= 3008 && pStart.worldX < 3012 && pStart.worldZ >= 3202 && pStart.worldZ <= 3211) {
        await q.dash('to wydin back exit', 3011, 3204, 0);
        await q.step('wydin back escape', () => q.opLoc(q.locAt(3012, 3204) ?? { id: 2069, x: 3012, z: 3204 }, 1), () => (q.pos()?.worldX ?? 0) >= 3012, 10, 4);
    }
    const doricSmithDone = () => questStateOf(q, "Doric's Quest") === 'complete' && skillLvl(q, 'Smithing') >= 15;
    const faladorPreSwapReady = () => doricSmithDone() || (
        questStateOf(q, "Black Knight's Fortress") === 'started'
        && questStateOf(q, "The Knight's Sword") === 'started'
        && q.cnt(ID.woadLeaf) >= 2
        && q.has(ID.hammer)
        && q.has(ID.rawBeef)
        && q.cnt(ID.clay) >= 6
        && q.cnt(ID.copper) >= 4
    );
    const rimmingtonReady = () => faladorPreSwapReady() || (questStateOf(q, "Witch's Potion") === 'complete' && q.has(ID.rawRat) && q.cnt(ID.snapeGrass) >= 2);
    const alreadyHasRumOrKey = () => q.has(ID.rum) || q.has(ID.chestKey) || rimmingtonReady();
    if (!alreadyHasRumOrKey()) {
    await q.walk('to draynor bank s3', [{ x: 3092, z: 3243, tol: 2 }]);
    await openBankChecked(q);
    await depositAllExceptIds(q, new Set([ID.coins, ID.whiteApron, ID.sword, ID.shortbow, ID.bronzeArrow, ID.bread]));
    const b3a: any[] = q.st()?.bank?.items ?? [];
    const withdrawUpTo = async (id: number, targetAmt: number) => {
        const have = q.cnt(id);
        if (have >= targetAmt) return;
        const entry = b3a.find((b: any) => b.id === id);
        if (entry && entry.count > 0) {
            const take = Math.min(targetAmt - have, entry.count);
            await q.s.bot.withdrawItem(entry, take);
            await q.waitUntil(() => q.cnt(id) >= have + take, 10);
        }
    };
    await withdrawUpTo(ID.coins, 100000);
    await withdrawUpTo(ID.whiteApron, 1);
    await withdrawUpTo(ID.sword, 1);
    await withdrawUpTo(ID.shortbow, 1);
    await withdrawUpTo(ID.bronzeArrow, 999);
    await withdrawUpTo(ID.bread, 2);
    await closeBankChecked(q);
    await equipById(q, ID.sword);
    if (q.has(ID.bronzeArrow)) await equipById(q, ID.bronzeArrow);

    const cabbageId = itemId('cabbage');
    if (q.cnt(ID.coins) < 750) {
        recordDiscrepancy(
            SWEEP,
            'Sweep 3 Entry Coins Recovery (Farmer Pickpocket)',
            'Guide/Sweep 3 expects ~700+ gp carried from Sweep 2',
            `IrnBru entered with ${q.cnt(ID.coins)} gp (lost on Draynor Jail death); pickpocketing Farmer (3035,3296, 9 gp/pick) to 750 gp`,
            'bug',
            q.T(),
        );
        await q.walk('to farmer gp recovery', [{ x: 3035, z: 3296, tol: 2 }]);
        await fastThieveKnight(q, {
            targetGp: 750,
            npcRe: /^farmer$/i,
            knightArea: { x: 3035, z: 3296 },
            foodIds: [cabbageId, ID.banana, ID.bread],
            eatAt: 7,
            maxTicks: 1400,
            onNeedFood: async () => {
                await q.walk('to cabbage field', [{ x: 3052, z: 3290, tol: 2 }]);
                for (let j = 0; j < 15 && q.cnt(cabbageId) < 5; j++) {
                    const cLoc = q.findLoc(l => /^cabbage$/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /pick/i.test(o.text)));
                    if (cLoc) {
                        const beforeCab = q.cnt(cabbageId);
                        await q.s.direct({ type: 'interactLoc', x: cLoc.x, z: cLoc.z, locId: cLoc.id, optionIndex: q.opIndex(cLoc, /pick/i) || 1, reason: 'SDK pick cabbage' });
                        await q.waitUntil(() => q.cnt(cabbageId) > beforeCab, 4);
                    } else break;
                }
                await q.walk('back to farmer gp recovery', [{ x: 3035, z: 3296, tol: 2 }]);
            },
        });
        if (q.cnt(ID.coins) < 750) throw new Error(`Farmer GP recovery short (${q.cnt(ID.coins)} gp)`);
    }
    }

    // Note: 6x Bronze bar smelted/smithed yields 1,875 XP >= 1,860 XP (Lvl 15 Smithing under Player.ts:81-89).

    // 2. Port Sarim Hub: Rusty Anchor (Goblin Dip S1) -> Redbeard Frank -> Wydin hire -> Sail to Karamja
    if (questStateOf(q, 'Goblin Diplomacy') === 'not started') {
        await q.walk('to rusty anchor', [{ x: 3045, z: 3257, tol: 2 }]);
        await q.talk('gobdip bartender', /^bartender$/i, [/not very busy/i], () => questStateOf(q, 'Goblin Diplomacy') === 'started', { x: 3045, z: 3257 });
    }

    if (questStateOf(q, "Pirate's Treasure") === 'not started') {
        await q.walk('to redbeard', [{ x: 3053, z: 3250, tol: 2 }]);
        await q.talk('redbeard 1', /^redbeard frank$/i, [/in search of treasure/i], () => questStateOf(q, "Pirate's Treasure") === 'started', { x: 3053, z: 3250 });
    }

    if (!alreadyHasRumOrKey()) {
    await q.walk('to wydin hire', [{ x: 3014, z: 3205, tol: 1 }]);
    await q.talk('wydin job', /^wydin$/i, [/can i get a job here/i, /no, it's a complete mess/i], () => q.sawText(/you're hired|something to do/i), { x: 3014, z: 3205 });

    // Sail to Karamja -> Zambo Rum + Luthas 10x Banana crate -> Karamja Volcano 8-Imp Cluster -> Customs -> Wydin Crate -> Redbeard Chest key
    const disembark = async (label: string) => {
        for (let i = 0; i < 6 && q.lvl() !== 0; i++) {
            await q.guard(label);
            if (q.dialogOpen()) { await q.converse([], () => !q.dialogOpen(), 4); continue; }
            const plank = q.findLoc(l => /^gangplank$/i.test(l.name ?? ''));
            if (!plank) { await waitTicks(q.s, 2); continue; }
            await q.opLoc(plank, q.opIndex(plank, /cross/i));
            await q.waitUntil(() => q.lvl() === 0, 10);
        }
        if (q.lvl() !== 0) throw new Error(`Failed disembark ${label}`);
    };
    await q.walk('to port sarim dock', [{ x: 3028, z: 3218, tol: 2 }]);
    await q.talk('sail musa', /^(seaman (lorris|thresnor)|captain tobias)$/i, [/^yes please/i], () => q.lvl() === 1 && q.near(2956, 3143, 8), { x: 3028, z: 3218 }, 40, true);
    await q.converse([], () => !q.dialogOpen(), 10);
    await disembark('musa dock');

    await q.walk('to zambo', [{ x: 2925, z: 3143, tol: 2 }]);
    await buyShopResilient(q, /^zambo$/i, [{ nameOrRe: /karamjan rum/i, id: ID.rum, wantTotal: 1, stackable: false }]);
    if (!q.has(ID.rum)) throw new Error('Zambo Karamja rum purchase failed');

    const LUTHAS = { x: 2939, z: 3154 };
    await q.walk('to luthas', [{ x: 2939, z: 3154, tol: 2 }]);
    await q.talk('luthas job', /^luthas$/i, [/offer me employment/i], () => q.sawText(/pay you 30 gold/i), LUTHAS, 40);

    const emptyBanana = new Set<string>();
    for (let i = 0; i < 60 && q.cnt(ID.banana) < 10; i++) {
        await q.guard('pick bananas');
        const t = (q.st()?.nearbyLocs ?? [])
            .filter((l: any) => /^banana tree$/i.test(l.name ?? '') && !emptyBanana.has(`${l.x},${l.z}`))
            .sort((a: any, b: any) => a.distance - b.distance)[0];
        if (!t) { await q.walk('to banana trees', [{ x: 2925, z: 3160, tol: 3 }]); continue; }
        const n0 = q.cnt(ID.banana);
        await q.opLoc(t, 1);
        if (!(await q.waitUntil(() => q.cnt(ID.banana) > n0, 6))) emptyBanana.add(`${t.x},${t.z}`);
    }
    if (q.cnt(ID.banana) < 10) throw new Error(`Only picked ${q.cnt(ID.banana)}/10 bananas`);

    const CRATE = { id: 2072, x: 2943, z: 3151 };
    await q.walk('to banana crate', [{ x: CRATE.x - 1, z: CRATE.z, tol: 1 }]);
    await q.step('rum in crate', () => q.useOnLoc(ID.rum, q.locAt(CRATE.x, CRATE.z) ?? CRATE), () => !q.has(ID.rum), 8, 4);
    await q.converse([], () => !q.dialogOpen(), 6);
    for (let i = 0; i < 40 && q.has(ID.banana); i++) {
        if (q.dialogOpen()) { const d: any = q.s.sdk.getDialog(); if (!d.isWaiting) await q.s.sdk.sendClickDialog(0); await waitTicks(q.s, 1); continue; }
        const n0 = q.cnt(ID.banana);
        await q.useOnLoc(ID.banana, q.locAt(CRATE.x, CRATE.z) ?? CRATE);
        await q.waitUntil(() => q.cnt(ID.banana) < n0, 4);
    }
    await q.converse([], () => !q.dialogOpen(), 6);
    await q.talk('luthas ship', /^luthas$/i, [/i'll be on my way/i], () => q.sawText(/here's your payment/i), LUTHAS, 40);

    // Pick 4x spare Banana as cheap HP food across Giant rat / Hobgoblin Peninsula / Taverley
    for (let i = 0; i < 16 && q.cnt(ID.banana) < 4; i++) {
        const t = (q.st()?.nearbyLocs ?? [])
            .filter((l: any) => /^banana tree$/i.test(l.name ?? '') && !emptyBanana.has(`${l.x},${l.z}`))
            .sort((a: any, b: any) => a.distance - b.distance)[0];
        if (!t) { await q.walk('to extra bananas', [{ x: 2925, z: 3160, tol: 3 }]); continue; }
        const n0 = q.cnt(ID.banana);
        await q.opLoc(t, 1);
        if (!(await q.waitUntil(() => q.cnt(ID.banana) > n0, 6))) emptyBanana.add(`${t.x},${t.z}`);
    }

    await q.walk('to karamja customs', [{ x: 2953, z: 3147, tol: 2 }]);
    await q.talk('sail sarim', /^customs officer$/i, [/journey on this ship/i, /search away/i, /^ok\.?$/i], () => q.lvl() === 1 && q.near(3032, 3217, 8), { x: 2954, z: 3147 }, 60, true);
    await q.converse([], () => !q.dialogOpen(), 10);
    await disembark('sarim dock');

    if (!q.has(ID.whiteApron) && !(q.st()?.equipment ?? []).some((e: any) => e?.id === ID.whiteApron)) {
        await q.walk('to sarim white apron spawn', [{ x: 3010, z: 3208, tol: 2 }]);
        await pickupSafeGroundItem(q, s3Guard, [ID.whiteApron], {
            extraAllowlist: [{ id: ID.whiteApron, x: 3010, z: 3208 }],
            maxDistance: 10,
            timeoutTicks: 15,
        });
    }
    await equipById(q, ID.whiteApron);
    const WYDIN_DOOR = { id: 2069, x: 3012, z: 3204 };
    const GROCERY = { id: 2071, x: 3009, z: 3207 };
    await q.walk('to wydin back door', [{ x: WYDIN_DOOR.x, z: WYDIN_DOOR.z, tol: 0 }]);
    await q.step('wydin back in', () => q.opLoc(q.locAt(WYDIN_DOOR.x, WYDIN_DOOR.z) ?? WYDIN_DOOR, 1), () => (q.pos()?.worldX ?? 9999) < WYDIN_DOOR.x, 10, 4);
    for (let i = 0; i < 4 && !q.has(ID.rum); i++) {
        await q.opLoc(q.locAt(GROCERY.x, GROCERY.z) ?? GROCERY, 1);
        await q.waitUntil(() => q.has(ID.rum) || q.dialogOpen(), 12);
        await q.converse([/^no$/i], () => !q.dialogOpen(), 10);
    }
    if (!q.has(ID.rum)) throw new Error('Failed to recover rum from grocery crate');
    await q.step('wydin back out', () => q.opLoc(q.locAt(WYDIN_DOOR.x, WYDIN_DOOR.z) ?? WYDIN_DOOR, 1), () => (q.pos()?.worldX ?? 0) >= WYDIN_DOOR.x, 10, 4);
    }

    if (!rimmingtonReady()) {
    const needWydin = [
        ...(q.has(ID.chocolate) ? [] : [{ nameOrRe: 'Chocolate bar', id: ID.chocolate, wantTotal: 1 }]),
        ...(q.has(ID.potFlour) ? [] : [{ nameOrRe: 'Pot of flour', id: ID.potFlour, wantTotal: 1 }]),
        ...(q.has(ID.rawBeef) ? [] : [{ nameOrRe: 'Raw beef', id: ID.rawBeef, wantTotal: 1 }]),
        ...(q.has(ID.rawChicken) ? [] : [{ nameOrRe: 'Raw chicken', id: ID.rawChicken, wantTotal: 1 }]),
    ];
    if (needWydin.length > 0) {
        await q.walk('to wydin buy', [{ x: 3014, z: 3205, tol: 1 }]);
        await buyShopResilient(q, /^wydin$/i, needWydin);
        if (!q.has(ID.chocolate) || !q.has(ID.potFlour) || !q.has(ID.rawBeef) || !q.has(ID.rawChicken)) {
            throw new Error(`Wydin missing items: choc=${q.has(ID.chocolate)} flour=${q.has(ID.potFlour)} beef=${q.has(ID.rawBeef)} chick=${q.has(ID.rawChicken)}`);
        }
    }
    if (!q.has(ID.sardine)) {
        await q.walk('to gerrant', [{ x: 3013, z: 3225, tol: 2 }]);
        await buyShopResilient(q, /^gerrant$/i, [
            { nameOrRe: 'Raw sardine', id: ID.sardine, wantTotal: 1 },
        ]);
        if (!q.has(ID.sardine)) throw new Error('Gerrant Raw sardine purchase failed');
    }
    const buyRunesOptional = async (label: string, npcRe: RegExp, target: { x: number; z: number }) => {
        const wantRunes = [
            ...(q.cnt(ID.fire) < 30 ? [{ id: ID.fire, wantTotal: 30, stackable: true }] : []),
            ...(q.cnt(ID.air) < 25 ? [{ id: ID.air, wantTotal: 25, stackable: true }] : []),
            ...(q.cnt(ID.mind) < 25 ? [{ id: ID.mind, wantTotal: 25, stackable: true }] : []),
        ];
        if (wantRunes.length === 0) return;
        await q.walk(`to ${label}`, [{ x: target.x, z: target.z, tol: 2 }]);
        await buyShopResilient(q, npcRe, wantRunes);
    };
    if (q.cnt(ID.eyeNewt) < 1) {
        await q.walk('to betty', [{ x: 3013, z: 3259, tol: 2 }]);
        await buyShopResilient(q, /^betty$/i, [
            { nameOrRe: 'Eye of newt', id: ID.eyeNewt, wantTotal: 1, stackable: false },
        ]);
        if (q.cnt(ID.eyeNewt) < 1) throw new Error(`Betty Eye of newt=${q.cnt(ID.eyeNewt)}/1`);
    }
    await buyRunesOptional('betty runes', /^betty$/i, { x: 3013, z: 3259 });
    recordDiscrepancy(
        SWEEP,
        'Sweep 3/4 Pre-Mage-Bank Strike Runes at Betty (Guide L190/L209/L216)',
        'Guide buys only 5x Eye of newt at Betty and sends 1/1/1 melee into Hazeel Cult Alomone and Biohazard Sick Mourner before visiting Lundail',
        'Betty stocks Air/Fire/Mind runes (port_sarim.inv:42-46, 3-4 gp each); buying 25x Air, 30x Fire, 25x Mind (~255 gp) enables fast Fire Strike kills on Alomone and Sick Mourner',
        'route',
        q.T(),
    );

    await q.walk('to redbeard 2', [{ x: 3053, z: 3250, tol: 2 }]);
    await q.talk('redbeard 2', /^redbeard frank$/i, [/ok thanks, i'll go and get it/i], () => q.has(ID.chestKey), { x: 3053, z: 3250 }, 60);

    // Draynor Bank Phase 3B Swap: store Beads/Chest key/Sardine/Chocolate bar/Chicken/Apron/Runes/Bread -> take ONLY Rimmington/Mine/Hetty gear (<= 10/28 slots so all 18 Rimmington ores fit!)
    await q.walk('to draynor bank phase 3b', [{ x: 3092, z: 3243, tol: 2 }]);
    await openBankChecked(q);
    await depositAllExceptIds(q, new Set([ID.coins, ...PICKAXE_IDS, ID.eyeNewt, ID.rawBeef, ID.banana]));
    const invBan3b = q.inv().filter((x: any) => x.id === ID.banana);
    for (let k = 0; k < invBan3b.length && q.cnt(ID.banana) > 2; k++) {
        await q.s.bot.depositItem(invBan3b[k], 1);
    }
    const invNewt3b = q.inv().filter((x: any) => x.id === ID.eyeNewt);
    for (let k = 0; k < invNewt3b.length && q.cnt(ID.eyeNewt) > 1; k++) {
        await q.s.bot.depositItem(invNewt3b[k], 1);
    }
    const hasEqOrInv = (id: number) => q.has(id) || (q.st()?.equipment ?? []).some((e: any) => e?.id === id);
    const bestPick3b = bestOwnedPickaxeId(q) ?? ID.pickaxe;
    if (!hasAnyOwnedPickaxe(q, { includeBank: false })) await withdrawIds(q, [{ id: bestPick3b, amount: 1 }]);
    if (!hasEqOrInv(ID.sword)) await withdrawIds(q, [{ id: ID.sword, amount: 1 }]);
    if (!q.has(ID.eyeNewt)) await withdrawIds(q, [{ id: ID.eyeNewt, amount: 1 }]);
    if (!q.has(ID.rawBeef)) await withdrawIds(q, [{ id: ID.rawBeef, amount: 1 }]);
    await closeBankChecked(q);
    if (!(q.st()?.equipment ?? []).some((e: any) => e?.id === ID.sword) && q.has(ID.sword)) {
        await equipById(q, ID.sword);
    }
    if (q.inv().length > 10) {
        recordDiscrepancy(
            SWEEP,
            'Rimmington Mine 18-Ore Inventory Slot Budget (Guide L192)',
            'Guide expects Witch Potion + Snape grass + 18 Rimmington ores (6 Clay, 6 Copper, 2 Tin, 4 Iron) to fit in one trip without specifying a hard carry-slot limit',
            `Entering Rimmington with ${q.inv().length} slots hits 28/28 mid-Iron; must enter Rimmington Mine with <= 10/28 slots occupied`,
            'detail',
            q.T(),
        );
    }

    // 3. Rimmington: Witch's Potion (1x Onion Hetty, Burnt meat, Rat tail) -> Giant rat -> 2x Snape grass -> 18 Ores at Rimmington Mine
    await q.walk('to rimmington onions', [{ x: 2949, z: 3251, tol: 2 }]);
    while (q.cnt(ID.onion) < 1) {
        const on = q.findLoc(l => /onion/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /pick/i.test(o.text)));
        if (on) {
            const c0 = q.cnt(ID.onion);
            await q.opLoc(on, q.opIndex(on, /pick/i));
            await q.waitUntil(() => q.cnt(ID.onion) > c0, 10);
        } else {
            await waitTicks(q.s, 2);
        }
    }

    // Burnt meat on Rimmington Range (2960,3212)
    await q.walk('to rimmington range', [{ x: 2960, z: 3212, tol: 2 }]);
    const range = () => q.findLoc(l => /range/i.test(l.name ?? ''));
    if (!q.has(ID.burntMeat)) {
        if (!q.has(ID.cookedMeat) && q.has(ID.rawBeef)) {
            await q.step('cook beef 1', () => q.useOnLoc(ID.rawBeef, range()), () => q.has(ID.cookedMeat) || q.has(ID.burntMeat), 15, 4);
            if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 6);
        }
        if (q.has(ID.cookedMeat)) {
            await q.step('cook beef 2 burn', () => q.useOnLoc(ID.cookedMeat, range()), () => q.has(ID.burntMeat), 15, 4);
            if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 6);
        }
    }
    if (!q.has(ID.burntMeat)) throw new Error('Failed to burn meat on Rimmington range');

    // Hetty start + Rat tail + Cauldron
    await q.walk('to hetty', [{ x: 2964, z: 3206, tol: 1 }]);
    await q.openDoor('hetty door', 2965, 3206);
    await q.talk('hetty 1', /^hetty$/i, [/in search of a quest/i, /yes help me become one/i], () => questStateOf(q, "Witch's Potion") === 'started', { x: 2968, z: 3206 });
    await q.openDoor('hetty door out', 2965, 3206);

    await q.walk('to rat house', [{ x: 2956, z: 3206, tol: 0 }]);
    await q.openDoor('rat door', 2956, 3205);
    await killOneAndLoot('hetty rat tail', /^rat$/i, ID.ratTail, false);
    await q.openDoor('rat door out', 2956, 3205);

    await q.openDoor('hetty door in 2', 2965, 3206);
    await q.talk('hetty 2', /^hetty$/i, [], () => !q.has(ID.ratTail), { x: 2968, z: 3206 });
    await q.step('drink cauldron', () => q.opLoc({ id: 2024, x: 2967, z: 3205 }, 1), () => questStateOf(q, "Witch's Potion") === 'complete', 12, 4);
    await q.converse([], () => !q.dialogOpen(), 10);
    await q.openDoor('hetty door out 2', 2965, 3206);

    // Giant rat -> Raw rat meat at Port Sarim south peninsula (2995,3191 / 2999,3194; note 2931,3249 is locked inside Melzar's Maze!)
    await q.walk('to giant rats', [{ x: 2995, z: 3191, tol: 3 }]);
    await killOneAndLoot('giant rat meat', /^giant rat$/i, ID.rawRat, true, 600);

    // Hobgoblin Peninsula -> 2x Snape grass (2906,3297 / 2917,3274); PFM flick MUST activate before entering Hobgoblin aggro
    const stopSnapeFlick = await startPfmFlick();
    try {
        await q.walk('to snape grass', [{ x: 2916, z: 3274, tol: 2 }]);
        for (let i = 0; i < 40 && q.cnt(ID.snapeGrass) < 2; i++) {
            await q.guard('snape grass');
            const picked = await pickupSafeGroundItem(q, s3Guard, [ID.snapeGrass], {
                extraAllowlist: [
                    { id: ID.snapeGrass, x: 2906, z: 3297 },
                    { id: ID.snapeGrass, x: 2917, z: 3274 },
                ],
                maxDistance: 16,
                timeoutTicks: 8,
            });
            if (!picked) {
                await q.walk('snape west', [{ x: i % 2 === 0 ? 2906 : 2917, z: i % 2 === 0 ? 3297 : 3274, tol: 2 }]);
            }
            await waitTicks(q.s, 1);
        }
    } finally {
        await stopSnapeFlick();
    }
    if (q.cnt(ID.snapeGrass) < 2) throw new Error(`Only collected ${q.cnt(ID.snapeGrass)}/2 snape grass`);
    }

    if (!faladorPreSwapReady()) {
    // Rimmington Mine: 6x Clay (2108/2109), 6x Copper (2090/2091), 2x Tin (2094/2095), 4x Iron (2092/2093)
    const trace = (msg: string) => console.log(`[S3][t=${q.T()}] ${msg} pos=${q.pos()?.worldX},${q.pos()?.worldZ},${q.pos()?.level} dlg=${q.dialogOpen()} xpM=${q.xp('Mining')} xpS=${q.xp('Smithing')}`);
    trace('start rimmington mine');
    await q.walk('to rimmington mine', [{ x: 2977, z: 3242, tol: 2 }]);
    const mineRocks = async (label: string, itemIdTarget: number, rockIds: number[], wantCount: number) => {
        if (q.inv().length >= 28 && q.cnt(itemIdTarget) < wantCount) {
            const foodDrop = q.inv().find((x: any) => x.id === ID.banana || x.id === ID.bread);
            if (foodDrop) {
                const nInv = q.inv().length;
                await q.s.direct({ type: 'useInventoryItem', slot: foodDrop.slot, optionIndex: 1, reason: 'SDK mine eat' });
                await q.waitUntil(() => q.inv().length < nInv, 6);
            }
            if (q.inv().length >= 28) {
                throw new Error(`Inventory full (${q.inv().length}/28) during mine(${label}): ${q.inv().map((x: any) => x.id).join(',')}`);
            }
        }
        await fastMineRock(q, {
            label,
            rockFilter: l => rockIds.includes(l.id),
            oreId: itemIdTarget,
            done: () => q.cnt(itemIdTarget) >= wantCount,
            maxTicks: 900,
        });
        if (q.cnt(itemIdTarget) < wantCount) throw new Error(`Failed mining ${label}: got ${q.cnt(itemIdTarget)}/${wantCount}`);
        trace(`mined ${label} x${q.cnt(itemIdTarget)} inv=${q.inv().length}/28`);
    };
    await mineRocks('clay', ID.clay, [2108, 2109], 6);
    await mineRocks('copper', ID.copper, [2090, 2091], 6);
    await mineRocks('tin', ID.tin, [2094, 2095], 2);
    await mineRocks('iron', ID.iron, [2092, 2093], 4);

    // 4-5. Falador Hub (bank SnapeGrass/Pickaxe/RawRat first to avoid 28/28 deadlock before Furnace/Wayne/Cow!):
    // Bank Drop-1 -> Furnace (2x Bronze bar) -> Gen Store (Hammer) -> Sir Amik -> Squire -> Wayne -> Cow (Raw beef) -> Wyson -> Bank Swap-2 -> Doric
    recordDiscrepancy(
        SWEEP,
        'Rimmington Mine -> Falador Slot Ordering before Cow/Wayne (Guide L192-193)',
        'Guide exits Rimmington Mine with 18 ores + Pickaxe + Snape grass + Raw rat + food (~27-28/28 slots) and assumes room for Wayne Iron chainbody + Cow Raw beef + Wyson Woad leaves before banking',
        'Rimmington Mine ends at 28/28 slots; must visit Falador East Bank (or smelt 2 Bronze bars) BEFORE looting Cow Raw beef / buying Iron chainbody / buying Woad leaves',
        'route',
        q.T(),
    );
    await q.walk('to falador east bank drop', [{ x: 3013, z: 3355, tol: 2 }]);
    await openBankChecked(q);
    await depositAllExceptIds(q, new Set([ID.coins, ID.clay, ID.copper, ID.tin, ID.bronzeBar, ID.banana]));
    const invIron = q.inv().filter((x: any) => x.id === ID.iron);
    for (let k = 0; k < invIron.length && q.cnt(ID.iron) > 2; k++) {
        await q.s.bot.depositItem(invIron[k], 1);
    }
    await closeBankChecked(q);

    // Smelt 2x Bronze bar at Falador Furnace (2975,3369)
    await q.walk('to falador furnace', [{ x: 2975, z: 3369, tol: 2 }]);
    for (let i = 0; i < 6 && q.has(ID.tin) && q.has(ID.copper); i++) {
        const b0 = q.cnt(ID.bronzeBar);
        await q.step(`smelt bar ${i}`, () => q.useOnLoc(ID.copper, q.findLoc(l => /furnace/i.test(l.name ?? '')) ?? { id: 11666, x: 2975, z: 3369 }), () => q.cnt(ID.bronzeBar) > b0, 12, 3);
    }
    trace('done furnace');

    // Buy 1x Hammer at Falador General Store (2957,3389) with Rimmington/furnace-spawn fallback
    if (!q.has(ID.hammer)) {
        await buyAcrossShopsFallback(q, [
            { npc: /^shop keeper$/i, walkTo: async () => { await q.walk('to falador gen store', [{ x: 2957, z: 3389, tol: 2 }]); } },
            { npc: /^shop keeper$/i, walkTo: async () => { await q.walk('to rimmington gen store', [{ x: 2948, z: 3214, tol: 2 }]); } },
        ], [{ nameOrRe: 'Hammer', id: ID.hammer, wantTotal: 1, stackable: false }]);
    }
    if (!q.has(ID.hammer)) throw new Error('Failed to acquire Hammer for Doric anvil');

    // Sir Amik Varze (Black Knight's Fortress S1, 2960,3336,2)
    const stairsUp = (x: number, zz: number) => () => q.findLoc(l => Math.abs(l.x - x) <= 1 && Math.abs(l.z - zz) <= 1 && (l.optionsWithIndex ?? []).some((o: any) => /climb-up|^climb$/i.test(o.text)));
    const stairsDown = (x: number, zz: number) => () => q.findLoc(l => Math.abs(l.x - x) <= 1 && Math.abs(l.z - zz) <= 1 && (l.optionsWithIndex ?? []).some((o: any) => /climb-down|^climb$/i.test(o.text)));
    await q.walk('to castle stairs 0', [{ x: 2955, z: 3338, tol: 1 }]);
    await q.climb('castle L0->L1', stairsUp(2954, 3338), /climb-up|^climb$/i, () => q.lvl() === 1);
    await q.walk('to castle stairs 1', [{ x: 2960, z: 3338, tol: 1 }]);
    await q.climb('castle L1->L2', stairsUp(2960, 3338), /climb-up|^climb$/i, () => q.lvl() === 2);
    await q.openDoor('amik door', 2959, 3334);
    await q.talk('sir amik 1', /^sir amik varze$/i, [/i seek a quest/i, /laugh in the face of danger/i, /give it a go then/i], () => questStateOf(q, "Black Knight's Fortress") === 'started', { x: 2960, z: 3336 }, 60);
    trace('done sir amik');
    await q.openDoor('amik door out', 2959, 3334);
    await q.walk('to castle stairs down 2', [{ x: 2960, z: 3338, tol: 1 }]);
    await q.climb('castle L2->L1', stairsDown(2960, 3338), /climb-down|^climb$/i, () => q.lvl() === 1);
    await q.walk('to castle stairs down 1', [{ x: 2955, z: 3338, tol: 1 }]);
    await q.climb('castle L1->L0', stairsDown(2954, 3338), /climb-down|^climb$/i, () => q.lvl() === 0);

    // Squire (Knight's Sword S1) & Wayne (Iron chainbody)
    await q.walk('to squire', [{ x: 2977, z: 3342, tol: 2 }]);
    await q.talk('squire 1', /^squire$/i, [/how is life as a squire/i, /i can make a new sword/i, /would these dwarves make another/i, /i'll give it a go/i], () => questStateOf(q, "The Knight's Sword") === 'started', { x: 2977, z: 3342 }, 60);
    await buyAcrossShopsFallback(q, [
        { npc: /^wayne$/i, walkTo: async () => { await q.walk('to wayne falador', [{ x: 2972, z: 3312, tol: 2 }]); } },
        { npc: /^horvik$/i, walkTo: async () => { await q.walk('to horvik varrock', [{ x: 3229, z: 3436, tol: 2 }]); } },
    ], [{ nameOrRe: 'Iron chainbody', id: ID.ironChain, wantTotal: 1, stackable: false }]);
    if (!q.has(ID.ironChain)) throw new Error('Failed buying Iron chainbody (Wayne/Horvik)');

    // Falador South Cow -> 1x Raw beef
    trace('to cows');
    await q.walk('to falador south cows', [{ x: 3030, z: 3305, tol: 2 }]);
    await q.openDoor('cow gate', 3030, 3313).catch(() => {});
    if (!q.has(ID.rawBeef)) await killOneAndLoot('cow raw beef', /^cow$/i, ID.rawBeef, false);
    trace('done cow');

    // Wyson -> 2x Woad leaf (20 gp)
    await q.walk('to wyson', [{ x: 3027, z: 3379, tol: 2 }]);
    await q.talk('wyson woad', /^wyson the gardener$/i, [/looking for woad leaves/i, /how about 20 coins/i], () => q.cnt(ID.woadLeaf) >= 2, { x: 3027, z: 3379 }, 40);
    }

    // Falador East Bank Swap-2: store Iron chainbody (kept until Sweep 5 BKF), withdraw Bronze bars + Raw chicken + Raw rat + 2x Iron!
    if (!doricSmithDone()) {
    await q.walk('to falador east bank swap', [{ x: 3013, z: 3355, tol: 2 }]);
    await openBankChecked(q);
    await depositAllExceptIds(q, new Set([ID.coins, ID.clay, ID.copper, ID.iron, ID.bronzeBar, ID.hammer, ID.woadLeaf, ID.rawBeef, ID.banana]));
    const bankBarsAvail = ((q.st()?.bank?.items ?? []).find((x: any) => x.id === ID.bronzeBar)?.count ?? 0);
    if (q.cnt(ID.bronzeBar) < 6 && bankBarsAvail > 0) {
        await withdrawIds(q, [{ id: ID.bronzeBar, amount: Math.min(6, q.cnt(ID.bronzeBar) + bankBarsAvail) }]);
    }
    await withdrawIds(q, [
        { id: ID.rawChicken, amount: 1 },
        { id: ID.rawRat, amount: 1 },
        { id: ID.iron, amount: 2 },
    ]);
    await closeBankChecked(q);
    if (q.cnt(ID.bronzeBar) < 6) throw new Error(`Need 6x Bronze bar for Lvl 15 Smithing; have ${q.cnt(ID.bronzeBar)}`);

    // 6. Doric's Quest + MB#1 Smithing 1->15 (6x Bronze bar = 1,875 XP >= 1,860) -> Bear Meat -> Goblin Village (3x Goblin mail)
    await q.walk('to doric door', [{ x: 2948, z: 3450, tol: 1 }]);
    await q.openDoor('doric door', 2949, 3450);
    await q.talk('doric 1', /^doric$/i, [/wanted to use your anvils/i, /yes, i will get you materials/i], () => q.sawText(/certainly, i will get them|6 clay, and 4 copper/i), { x: 2952, z: 3451 });
    await q.talk('doric 2', /^doric$/i, [], () => questStateOf(q, "Doric's Quest") === 'complete', { x: 2952, z: 3451 }, 40, true);
    await q.converse([], () => !q.dialogOpen(), 10);
    await q.s.direct({ type: 'closeModal', reason: 'SDK' });
    await waitTicks(q.s, 2);

    // MB#1: Smith Bronze bars -> Bronze daggers at Doric's anvil (component 1119, op 3 = Make-10, slot 0)
    await q.walk('to doric anvil', [{ x: 2951, z: 3451, tol: 1 }]);
    const anvil = () => q.findLoc(l => /^anvil$/i.test(l.name ?? ''));
    for (let i = 0; i < 15 && skillLvl(q, 'Smithing') < 15 && q.has(ID.bronzeBar); i++) {
        if (q.dialogOpen()) { await q.s.direct({ type: 'closeModal', reason: 'SDK' }); await waitTicks(q.s, 1); continue; }
        const iface: any = (q.st() as any)?.interface;
        if (!iface?.isOpen) {
            await q.useOnLoc(ID.bronzeBar, anvil());
            await q.waitUntil(() => !!((q.st() as any)?.interface?.isOpen), 8);
            continue;
        }
        const b0 = q.cnt(ID.bronzeBar);
        await q.s.direct({ type: 'clickComponentWithOption', componentId: 1119, optionIndex: 3, slot: 0, reason: 'SDK Make-10' });
        let lastBars = b0;
        for (let w = 0; w < 24 && skillLvl(q, 'Smithing') < 15 && q.has(ID.bronzeBar); w++) {
            await waitTicks(q.s, 1);
            if (q.dialogOpen()) break;
            if (q.cnt(ID.bronzeBar) < lastBars) lastBars = q.cnt(ID.bronzeBar);
            else if (w >= 6 && q.cnt(ID.bronzeBar) === lastBars) break;
        }
    }
    await q.s.direct({ type: 'closeModal', reason: 'SDK' });
    if (skillLvl(q, 'Smithing') < 15) throw new Error(`Expected Smithing >= 15, got ${skillLvl(q, 'Smithing')} (${q.xp('Smithing')} XP)`);
    await q.openDoor('doric door out', 2949, 3450);

    // Bear at 2965,3465 (Protect from Melee 4-tick flick!) -> Raw bear meat
    await q.walk('to doric/goblin bear', [{ x: 2965, z: 3466, tol: 2 }]);
    await killOneAndLoot('bear meat', /^bear$/i, ID.rawBear, true, 800);
    }

    let aggieDone = q.has(ID.blueMail) && q.has(ID.orangeMail);
    let preImpBanked = false;
    if (doricSmithDone() && questStateOf(q, 'Druidic Ritual') === 'complete' && !aggieDone) {
        const pChk = q.pos();
        const bankTarget = pChk && pChk.worldX > 3150 && pChk.worldZ > 3350
            ? { x: 3253, z: 3420 }
            : { x: 3092, z: 3243 };
        await q.walk('to bank resume aggie check', [{ x: bankTarget.x, z: bankTarget.z, tol: 2 }]);
        await openBankChecked(q);
        const bChk: any[] = q.st()?.bank?.items ?? [];
        const hasOrBank = (id: number) => q.has(id) || bChk.some((b: any) => b.id === id && b.count > 0);
        aggieDone = hasOrBank(ID.blueMail) && hasOrBank(ID.orangeMail);
        if (aggieDone) {
            await depositAllExceptIds(q, new Set([ID.coins, ID.shortbow, ID.crossbow, ID.bronzeArrow, ID.ironArrow, ID.bolt, ID.sword, ID.bread, ...BEADS]));
            const bAfter: any[] = q.st()?.bank?.items ?? bChk;
            for (const [id, amt] of [[ID.coins, 100000], [ID.shortbow, 1], [ID.bronzeArrow, 999], [ID.ironArrow, 999], [ID.bolt, 999], [ID.sword, 1], [ID.bread, 2], ...BEADS.map(b => [b, 1])] as const) {
                const have = q.cnt(id);
                if (have >= amt) continue;
                const entry = bAfter.find((x: any) => x.id === id);
                if (entry && entry.count > 0) {
                    await q.s.bot.withdrawItem(entry, Math.min(amt - have, entry.count));
                    await waitTicks(q.s, 2);
                }
            }
            preImpBanked = true;
        }
        await closeBankChecked(q);
        if (q.has(ID.sword) && !(q.st()?.equipment ?? []).some((e: any) => e?.id === ID.sword)) {
            await equipById(q, ID.sword);
        }
    }

    if (!aggieDone && doricSmithDone() && (questStateOf(q, 'Druidic Ritual') !== 'complete' || (!q.has(ID.blueMail) && !q.has(ID.orangeMail)))) {
        if (q.cnt(ID.coins) < 250) {
            await q.walk('to farmer gp resume', [{ x: 3035, z: 3296, tol: 2 }]);
            await fastThieveKnight(q, {
                targetGp: 250,
                npcRe: /^farmer$/i,
                knightArea: { x: 3035, z: 3296 },
                foodIds: [itemId('cabbage'), ID.banana, ID.bread],
                eatAt: 7,
                maxTicks: 300,
            });
            if (q.cnt(ID.coins) < 250) throw new Error(`Farmer GP resume short (${q.cnt(ID.coins)} gp)`);
        }

        let hasHammerAnywhere = q.has(ID.hammer);
        if (q.cnt(ID.goblinMail) < 3 || (questStateOf(q, 'Druidic Ritual') !== 'complete' && (!q.has(ID.rawBeef) || !q.has(ID.rawChicken) || !q.has(ID.rawRat) || !q.has(ID.rawBear)))) {
            await q.walk('to draynor bank resume s3', [{ x: 3092, z: 3243, tol: 2 }]);
            await openBankChecked(q);
            const bRes: any[] = q.st()?.bank?.items ?? [];
            hasHammerAnywhere = hasHammerAnywhere || bRes.some((b: any) => b.id === ID.hammer && b.count > 0);
            const takeUpTo = async (id: number, want: number) => {
                const have = q.cnt(id);
                if (have >= want) return;
                const entry = bRes.find((b: any) => b.id === id);
                if (entry && entry.count > 0) {
                    const take = Math.min(want - have, entry.count);
                    await q.s.bot.withdrawItem(entry, take);
                    await waitTicks(q.s, 2);
                }
            };
            await takeUpTo(ID.coins, 100000);
            await takeUpTo(ID.goblinMail, 3);
            await takeUpTo(ID.banana, 2);
            await takeUpTo(ID.woadLeaf, 2);
            await takeUpTo(ID.rawBeef, 1);
            await takeUpTo(ID.rawChicken, 1);
            await takeUpTo(ID.rawRat, 1);
            await takeUpTo(ID.rawBear, 1);
            await closeBankChecked(q);
            if (q.has(ID.sword) && !(q.st()?.equipment ?? []).some((e: any) => e?.id === ID.sword)) {
                await equipById(q, ID.sword);
            }
        }

        if (questStateOf(q, 'Druidic Ritual') !== 'complete') {
            const missWydin = [
                ...(q.has(ID.rawBeef) ? [] : [{ nameOrRe: 'Raw beef', id: ID.rawBeef, amount: 1 }]),
                ...(q.has(ID.rawChicken) ? [] : [{ nameOrRe: 'Raw chicken', id: ID.rawChicken, amount: 1 }]),
            ];
            if (missWydin.length > 0) {
                await q.walk('to wydin resume s3', [{ x: 3014, z: 3205, tol: 1 }]);
                await buyShopResilient(q, /^wydin$/i, missWydin.map(m => ({ ...m, wantTotal: m.amount })));
            }
            if (!q.has(ID.rawRat)) {
                await q.walk('to giant rats resume s3', [{ x: 2995, z: 3191, tol: 3 }]);
                await killOneAndLoot('giant rat meat', /^giant rat$/i, ID.rawRat, true, 600);
            }
        }
        if (!q.has(ID.blueMail) && q.cnt(ID.woadLeaf) < 2) {
            await q.walk('to wyson resume s3', [{ x: 3027, z: 3379, tol: 2 }]);
            await q.talk('wyson woad resume', /^wyson the gardener$/i, [/looking for woad leaves/i, /how about 20 coins/i], () => q.cnt(ID.woadLeaf) >= 2, { x: 3027, z: 3379 }, 40);
        }
        if (!hasHammerAnywhere) {
            await buyAcrossShopsFallback(q, [
                { npc: /^shop keeper$/i, walkTo: async () => { await q.walk('to falador gen store', [{ x: 2957, z: 3389, tol: 2 }]); } },
                { npc: /^shop keeper$/i, walkTo: async () => { await q.walk('to rimmington gen store', [{ x: 2948, z: 3214, tol: 2 }]); } },
            ], [{ nameOrRe: 'Hammer', id: ID.hammer, wantTotal: 1, stackable: false }]);
        }
        if (questStateOf(q, 'Druidic Ritual') !== 'complete' && !q.has(ID.rawBear)) {
            await q.walk('to doric/goblin bear resume', [{ x: 2965, z: 3466, tol: 2 }]);
            await killOneAndLoot('bear meat', /^bear$/i, ID.rawBear, true, 800);
        }
    }

    // Goblin Village -> 3x Goblin mail (doors 2957,3509 and 2958,3509)
    if (!aggieDone && q.cnt(ID.goblinMail) < 3) {
        if (skillLvl(q, 'Strength') < 15) {
            await q.s.sdk.sendSetCombatStyle(1).catch(() => {});
        }
        try {
            await q.walk('to goblin village', [{ x: 2957, z: 3507, tol: 1 }]);
            await q.openDoor('goblin hut l', 2957, 3509);
            await q.openDoor('goblin hut r', 2958, 3509);
            while (q.cnt(ID.goblinMail) < 3) {
                await q.walk('goblin pen', [{ x: 2956, z: 3500, tol: 3 }]);
                await killOneAndLoot('goblin mail', /^goblin$/i, ID.goblinMail, false, 8000);
            }
        } catch (e) {
            await q.walk('goblin escape', [{ x: 2956, z: 3468, tol: 2 }]).catch(() => {});
            throw e;
        }
    }

    // 7. Taverley Druidic Ritual: Kaqemeex -> Sanfew -> Jatix -> Cauldron -> Sanfew -> Kaqemeex
    if (questStateOf(q, 'Druidic Ritual') !== 'complete') {
    (q.s.sdk as any).blockDoorTemporarily?.(0, 2901, 3473, 180_000);
    if (questStateOf(q, 'Druidic Ritual') !== 'started') {
        await q.walk('to kaqemeex', [{ x: 2924, z: 3485, tol: 2 }]);
        await q.talk('kaqemeex 1', /^kaqemeex$/i, [/search of a quest/i, /will try and help/i], () => questStateOf(q, 'Druidic Ritual') === 'started', { x: 2924, z: 3486 });
    }

    if (!q.has(ID.pestle)) {
        await q.walk('to jatix', [{ x: 2897, z: 3428, tol: 2 }]);
        await buyShopResilient(q, /^jatix$/i, [{ nameOrRe: 'Pestle and mortar', id: ID.pestle, wantTotal: 1 }]);
        if (!q.has(ID.pestle)) throw new Error('Jatix Pestle and mortar purchase failed');
    }

    await q.walk('to sanfew stairs', [{ x: 2898, z: 3427, tol: 1 }]);
    await q.climb('sanfew stairs up', () => q.locAt(2898, 3428), /climb-up/i, () => q.lvl() === 1);
    await q.talk('sanfew 1', /^sanfew$/i, [/sent to help purify/i, /i'll do that then/i], () => q.sawText(/thank you very much|do that then/i), { x: 2897, z: 3426 });
    await q.climb('sanfew stairs down', () => q.locAt(2898, 3428), /climb-down/i, () => q.lvl() === 0);

    // Taverley Dungeon -> Prison door (3x open with Protect from Melee); recharge at optimal altar if Prayer < 15
    if ((q.st()?.prayers?.prayerPoints ?? 47) < 15) {
        await rechargePrayerOptimal(q, { fallbackAltar: { id: 2640, x: 3051, z: 3498, level: 1, standX: 3051, standZ: 3497 } });
    }
    await q.walk('to taverley ladder', [{ x: 2885, z: 3398, tol: 1 }]);
    await q.climb('taverley ladder down', () => q.locAt(2884, 3397), /climb-down/i, () => (q.pos()?.worldZ ?? 0) > 9000);
    const stopTavFlick = await startPfmFlick();
    try {
        await q.walk('to cauldron door', [{ x: 2888, z: 9831, tol: 0 }]);
        for (let i = 0; i < 12 && (q.pos()?.worldX ?? 0) < 2889; i++) {
            const wakes0 = q.msgCount(/comes to life/i);
            const d = q.findLoc(l => (l.id === 2143 || l.id === 2144) && l.x === 2889);
            await q.opLoc(d ?? { id: 2143, x: 2889, z: 9831 }, q.opIndex(d, /open/i));
            await q.waitUntil(() => (q.pos()?.worldX ?? 0) >= 2889 || q.msgCount(/comes to life/i) > wakes0, 6);
        }
        if ((q.pos()?.worldX ?? 0) < 2889) throw new Error('Failed prison door in Taverley Dungeon');

        const CAULDRON = { id: 2142, x: 2893, z: 9831 };
        for (const [k, rawId] of [ID.rawBeef, ID.rawRat, ID.rawBear, ID.rawChicken].entries()) {
            const enchId = ENCH[k]!;
            await q.step(`dip meat ${rawId}`, () => q.useOnLoc(rawId, CAULDRON), () => q.has(enchId), 8, 5);
        }
        for (let i = 0; i < 6 && (q.pos()?.worldX ?? 0) >= 2889; i++) {
            const d = q.findLoc(l => (l.id === 2143 || l.id === 2144) && l.x === 2889);
            await q.opLoc(d ?? { id: 2143, x: 2889, z: 9831 }, q.opIndex(d, /open/i));
            await q.waitUntil(() => (q.pos()?.worldX ?? 0) < 2889, 6);
        }
        await q.walk('to taverley ladder up', [{ x: 2884, z: 9798, tol: 1 }]);
        await q.climb('taverley ladder up', () => q.locAt(2884, 9797), /climb-up/i, () => (q.pos()?.worldZ ?? 0) < 9000);
    } finally {
        await stopTavFlick();
    }

    await q.walk('back sanfew', [{ x: 2898, z: 3427, tol: 1 }]);
    await q.climb('sanfew stairs up 2', () => q.locAt(2898, 3428), /climb-up/i, () => q.lvl() === 1);
    await q.talk('sanfew 2', /^sanfew$/i, [], () => ENCH.every(id => !q.has(id)), { x: 2897, z: 3426 });
    await q.climb('sanfew stairs down 2', () => q.locAt(2898, 3428), /climb-down/i, () => q.lvl() === 0);

    await q.walk('back kaqemeex', [{ x: 2924, z: 3485, tol: 2 }]);
    await q.talk('kaqemeex 2', /^kaqemeex$/i, [], () => questStateOf(q, 'Druidic Ritual') === 'complete', { x: 2924, z: 3486 }, 40, true);
    await q.s.direct({ type: 'closeModal', reason: 'SDK' });
    }

    // 8. Draynor Bank (grab 3x Redberries + any banked Onions for Aggie) -> Aggie Dyes -> 24+1 Bones -> Wizards' Tower
    if (!aggieDone) {
    await q.walk('to draynor bank pre-aggie', [{ x: 3092, z: 3243, tol: 2 }]);
    await openBankChecked(q);
    await depositAllExceptIds(q, new Set([ID.coins, ID.goblinMail, ID.woadLeaf, ID.bones]));
    await withdrawIds(q, [{ id: ID.redberries, amount: 3 }]);
    const bankOnion = (q.st()?.bank?.items ?? []).find((b: any) => b.id === ID.onion);
    if (bankOnion && q.cnt(ID.onion) < 2) {
        await q.s.bot.withdrawItem(bankOnion, Math.min(2 - q.cnt(ID.onion), bankOnion.count));
        await waitTicks(q.s, 2);
    }
    await closeBankChecked(q);

    // If bank had < 2 Onions (we only banked 1 Onion in Sweep 2), pick up to 2 Onions at Fred's Farm (3189,3267)!
    if (q.cnt(ID.onion) < 2) {
        await q.walk('to fred onions s3', [{ x: 3189, z: 3267, tol: 2 }]);
        while (q.cnt(ID.onion) < 2) {
            const on = q.findLoc(l => /onion/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /pick/i.test(o.text)));
            if (on) {
                const c0 = q.cnt(ID.onion);
                await q.opLoc(on, q.opIndex(on, /pick/i));
                await q.waitUntil(() => q.cnt(ID.onion) > c0, 10);
            } else {
                await waitTicks(q.s, 2);
            }
        }
    }

    await q.walk('to aggie s3', [{ x: 3089, z: 3258, tol: 1 }]);
    await q.openDoor('aggie door s3', 3088, 3258);
    const aggieDye = async (label: string, ingredient: number, dyeId: number) => {
        await q.step(label, () => {
            const a = q.npc(/^aggie$/i);
            return a ? q.useOnNpc(ingredient, a) : q.waitTicks(1);
        }, () => q.has(dyeId) || q.dialogOpen(), 12, 4);
        await q.converse([], () => q.has(dyeId) && !q.dialogOpen(), 15);
    };
    await aggieDye('blue dye', ID.woadLeaf, ID.blueDye);
    await aggieDye('red dye', ID.redberries, ID.redDye);
    await aggieDye('yellow dye', ID.onion, ID.yellowDye);
    await q.step('mix orange dye', () => q.useOnItem(ID.redDye, ID.yellowDye), () => q.has(ID.orangeDye), 5, 3);
    await q.step('dye blue mail', () => q.useOnItem(ID.blueDye, ID.goblinMail), () => q.has(ID.blueMail), 5, 3);
    await q.step('dye orange mail', () => q.useOnItem(ID.orangeDye, ID.goblinMail), () => q.has(ID.orangeMail), 5, 3);
    await q.openDoor('aggie door s3 out', 3088, 3258);
    }

    // Phase 3C: Peaceful Imp Catcher hunt (South/West Falador & Draynor) for 4x Beads + Lvl 15+ Ranged
    // Avoids Karamja Volcano single-combat aggressive lvl-14 Scorpions interrupting Imp targets.
    recordDiscrepancy(
        SWEEP,
        'Imp Catcher Peaceful Spawns vs Karamja Volcano Scorpions (Guide L191)',
        'Guide L191 hunts Imps around South Falador/Rimmington',
        'Karamja Volcano has 8 Imp spawns in single-combat alongside aggressive lvl-14 Scorpions that hijack combat ("already under attack"); South/West Falador (3011,3314 / 3009,3307 / 2947,3329) and Draynor (3073,3250) yield peaceful 4-Bead kills safely',
        'route',
        q.T(),
    );
    if (!preImpBanked) {
        await q.walk('to draynor bank pre-imp', [{ x: 3092, z: 3243, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([ID.coins, ID.shortbow, ID.crossbow, ID.bronzeArrow, ID.ironArrow, ID.bolt, ID.sword, ID.bread, ...BEADS]));
        const bImp: any[] = q.st()?.bank?.items ?? [];
        for (const [id, amt] of [[ID.coins, 100000], [ID.shortbow, 1], [ID.bronzeArrow, 999], [ID.ironArrow, 999], [ID.bolt, 999], [ID.sword, 1], [ID.bread, 2], ...BEADS.map(b => [b, 1])] as const) {
            const have = q.cnt(id);
            if (have >= amt) continue;
            const entry = bImp.find((x: any) => x.id === id);
            if (entry && entry.count > 0) {
                await q.s.bot.withdrawItem(entry, Math.min(amt - have, entry.count));
                await waitTicks(q.s, 2);
            }
        }
        await closeBankChecked(q);
    }
    const BOW_AMMO = [ID.bronzeArrow, ID.ironArrow];
    const ALL_AMMO = [ID.bronzeArrow, ID.ironArrow, ID.bolt];
    const eqHas = (id: number) => (q.st()?.equipment ?? []).some((e: any) => e?.id === id);
    const ammoCount = () => ALL_AMMO.reduce((sum, id) => sum + q.cnt(id) + ((q.st()?.equipment ?? []).find((e: any) => e?.id === id)?.count ?? 0), 0);
    if (ammoCount() < 30 && skillLvl(q, 'Ranged') < 15) {
        recordDiscrepancy(
            SWEEP,
            'Starter 25 Bronze Arrows Insufficient for 4 Beads + 15 Ranged (Guide L191)',
            'Guide relies solely on 25 starter Bronze arrows to hit Lvl 15 Ranged (2,411 XP) while farming 4x Imp Beads',
            `Only ${ammoCount()} Ranged ammo available; restocking at Lowe Varrock Archery (3232,3423) with Iron arrow / Crossbow+Bolt / self-smith fallbacks`,
            'bug',
            q.T(),
        );
        await q.walk('to lowe arrows', [{ x: 3232, z: 3423, tol: 2 }]);
        if (!q.st()?.shop?.isOpen) {
            await q.s.bot.openShop(/^lowe$/i).catch(() => {});
            await q.waitUntil(() => !!q.st()?.shop?.isOpen, 15);
        }
        const shopItems: any[] = q.st()?.shop?.shopItems ?? [];
        const bronzeShop = shopItems.find((i: any) => i.id === ID.bronzeArrow && (i.count ?? 0) > 0);
        if (bronzeShop) {
            const n = Math.min(100, bronzeShop.count, Math.max(1, Math.floor(q.cnt(ID.coins) / 2)));
            await q.s.bot.buyFromShop(bronzeShop, n).catch(() => {});
            await waitTicks(q.s, 2);
        }
        if (ammoCount() < 30) {
            const ironShop = (q.st()?.shop?.shopItems ?? shopItems).find((i: any) => i.id === ID.ironArrow && (i.count ?? 0) > 0);
            if (ironShop) {
                const n = Math.min(80, ironShop.count, Math.max(1, Math.floor(q.cnt(ID.coins) / 5)));
                recordDiscrepancy(
                    SWEEP,
                    'Lowe Bronze Arrow Stock=0 Fallback to Iron Arrows',
                    'Guide/route buys Bronze arrows (882) at Lowe',
                    `Shared server Bronze arrow stock=0; buying ${n}x Iron arrow (884, levelrequire=1) instead`,
                    'route',
                    q.T(),
                );
                await q.s.bot.buyFromShop(ironShop, n).catch(() => {});
                await waitTicks(q.s, 2);
            }
        }
        if (ammoCount() < 20) {
            const liveShop: any[] = q.st()?.shop?.shopItems ?? shopItems;
            const cbowShop = liveShop.find((i: any) => i.id === ID.crossbow && (i.count ?? 0) > 0);
            const boltShop = liveShop.find((i: any) => i.id === ID.bolt && (i.count ?? 0) >= 20);
            if ((q.has(ID.crossbow) || cbowShop) && boltShop) {
                if (!q.has(ID.crossbow) && cbowShop) {
                    await q.s.bot.buyFromShop(cbowShop, 1).catch(() => {});
                    await waitTicks(q.s, 2);
                }
                const nBolts = Math.min(40, boltShop.count, Math.max(1, Math.floor(q.cnt(ID.coins) / 4)));
                await q.s.bot.buyFromShop(boltShop, nBolts).catch(() => {});
                await waitTicks(q.s, 2);
            }
        }
        if (q.st()?.shop?.isOpen) {
            await q.s.bot.closeShop(5000).catch(() => {});
            await q.waitUntil(() => !q.st()?.shop?.isOpen, 10);
        }

        if (ammoCount() < 20) {
            // Fallback 4: Smith 30x Bronze arrowtips from 2x Copper + 2x Tin & fletch with banked Headless arrows / Arrow shafts
            await q.walk('to varrock west bank ammo craft', [{ x: 3185, z: 3436, tol: 2 }]);
            await openBankChecked(q);
            const bCraft: any[] = q.st()?.bank?.items ?? [];
            const bestPick3c = bestOwnedPickaxeId(q) ?? ID.pickaxe;
            for (const [id, want] of [[bestPick3c, 1], [ID.hammer, 1], [ID.headlessArrow, 30], [ID.arrowShaft, 30]] as const) {
                const have = q.cnt(id);
                if (have >= want) continue;
                const ent = bCraft.find((x: any) => x.id === id);
                if (ent && ent.count > 0) {
                    await q.s.bot.withdrawItem(ent, Math.min(want - have, ent.count));
                    await waitTicks(q.s, 2);
                }
            }
            await closeBankChecked(q);

            await q.walk('to lumbridge swamp mine ammo', [{ x: 3228, z: 3148, tol: 3 }]);
            const mineAmmoOre = async (oreId: number, rocks: number[], want: number) => {
                for (let i = 0; i < 60 && q.cnt(oreId) < want; i++) {
                    await q.guard('ammo ore');
                    const r = q.findLoc(l => rocks.includes(l.id));
                    if (r) {
                        const c0 = q.cnt(oreId);
                        await q.opLoc(r, 1);
                        await q.waitUntil(() => q.cnt(oreId) > c0 || q.findLoc(x => x.x === r.x && x.z === r.z)?.id !== r.id, 25);
                    } else await waitTicks(q.s, 2);
                }
            };
            await mineAmmoOre(ID.copper, [2090, 2091], 2);
            await mineAmmoOre(ID.tin, [2094, 2095], 2);

            await q.walk('to lumbridge furnace ammo', [{ x: 3226, z: 3254, tol: 2 }]);
            for (let i = 0; i < 6 && q.has(ID.copper) && q.has(ID.tin); i++) {
                const b0 = q.cnt(ID.bronzeBar);
                await q.step(`smelt ammo bar ${i}`, () => q.useOnLoc(ID.copper, q.findLoc(l => /furnace/i.test(l.name ?? '')) ?? { id: 11666, x: 3226, z: 3254 }), () => q.cnt(ID.bronzeBar) > b0, 12, 3);
            }

            await q.walk('to varrock anvil ammo', [{ x: 3188, z: 3426, tol: 1 }]);
            const vAnvil = () => q.findLoc(l => /^anvil$/i.test(l.name ?? ''));
            for (let i = 0; i < 15 && q.has(ID.bronzeBar); i++) {
                if (q.dialogOpen()) { await q.s.direct({ type: 'closeModal', reason: 'SDK' }); await waitTicks(q.s, 1); continue; }
                const iface: any = (q.st() as any)?.interface;
                if (!iface?.isOpen) {
                    await q.useOnLoc(ID.bronzeBar, vAnvil());
                    await q.waitUntil(() => !!((q.st() as any)?.interface?.isOpen), 8);
                    continue;
                }
                const t0 = q.cnt(ID.bronzeArrowheads);
                await q.s.direct({ type: 'clickComponentWithOption', componentId: 1123, optionIndex: 1, slot: 1, reason: 'SDK' });
                await q.waitUntil(() => q.cnt(ID.bronzeArrowheads) > t0 || q.dialogOpen(), 10);
            }
            await q.s.direct({ type: 'closeModal', reason: 'SDK' });

            if (q.cnt(ID.headlessArrow) < 30 && q.has(ID.arrowShaft)) {
                await q.walk('to gerrant feathers ammo', [{ x: 3013, z: 3225, tol: 2 }]);
                await buyShopResilient(q, /^gerrant$/i, [{ nameOrRe: 'Feather', id: ID.feather, wantTotal: 30, stackable: true }]);
                for (let i = 0; i < 6 && q.has(ID.feather) && q.has(ID.arrowShaft); i++) {
                    await q.useOnItem(ID.feather, ID.arrowShaft);
                    await waitTicks(q.s, 2);
                }
            }
            for (let i = 0; i < 6 && q.has(ID.bronzeArrowheads) && q.has(ID.headlessArrow); i++) {
                await q.useOnItem(ID.bronzeArrowheads, ID.headlessArrow);
                await waitTicks(q.s, 2);
            }
            await q.walk('to draynor bank deposit ammo tools', [{ x: 3092, z: 3243, tol: 2 }]);
            await openBankChecked(q);
            await depositAllExceptIds(q, new Set([ID.coins, ID.shortbow, ID.bronzeArrow, ID.ironArrow, ID.bolt, ID.sword, ID.bread, ...BEADS]));
            await closeBankChecked(q);
        }
        if (ammoCount() < 10) throw new Error(`Failed Ranged ammo acquisition (ammo=${ammoCount()})`);
    }
    const hasBowAmmoNow = () => BOW_AMMO.some(id => q.has(id) || eqHas(id));
    const hasBoltNow = () => q.has(ID.bolt) || eqHas(ID.bolt);
    const canUseBowInit = hasBowAmmoNow() && (q.has(ID.shortbow) || eqHas(ID.shortbow));
    const useCrossbow = !canUseBowInit && hasBoltNow() && (q.has(ID.crossbow) || eqHas(ID.crossbow));
    const equipCompatAmmo = async (xbow: boolean) => {
        const compatIds = xbow ? [ID.bolt] : BOW_AMMO;
        for (const aId of compatIds) {
            if (q.has(aId) && !eqHas(aId)) {
                const arr = q.inv().find((i: any) => i.id === aId);
                if (arr) {
                    await q.s.bot.equipItem(arr).catch(() => {});
                    await q.waitUntil(() => eqHas(aId) || !q.has(aId), 4);
                    break;
                }
            }
        }
    };
    const hasArrowsInit = ALL_AMMO.some(id => q.has(id) || eqHas(id));
    if (skillLvl(q, 'Ranged') < 15 && hasArrowsInit) {
        const wId = useCrossbow ? ID.crossbow : ID.shortbow;
        if (q.has(wId) && !eqHas(wId)) await equipById(q, wId);
        await equipCompatAmmo(useCrossbow);
    }
    console.log(`[S3][imp init t=${q.T()}] ammo=${ALL_AMMO.map(id => `${id}:${q.cnt(id) + ((q.st()?.equipment ?? []).find((e: any) => e?.id === id)?.count ?? 0)}`).join(',')} useCrossbow=${useCrossbow}`);
    if (q.st()?.autoRetaliateEnabled !== false) {
        await q.s.direct({ type: 'clickComponent', componentId: 151, reason: 'SDK' }).catch(() => {});
    }

    const IMP_SPOTS = [{ x: 3013, z: 3312 }, { x: 3022, z: 3312 }, { x: 3009, z: 3306 }];
    let dryAmmoTicks = 0;
    await q.walk('to peaceful imps', [{ x: IMP_SPOTS[0]!.x, z: IMP_SPOTS[0]!.z, tol: 3 }]);
    await fastKillAndLoot(q, {
        label: 'imp-catch-s3',
        guard: s3Guard,
        npcFilter: n => /^imp$/i.test(n.name ?? '') && n.reachable !== false && n.distance <= 26,
        lootIds: [...BEADS, ...ALL_AMMO],
        stackableIds: new Set(ALL_AMMO),
        done: () => BEADS.every(b => q.has(b)) && skillLvl(q, 'Ranged') >= 15,
        recenter: { x: 3013, z: 3312, radius: 10 },
        maxLootDist: 16,
        maxTicks: 9000,
        onBeforeTick: async () => {
            const wantRanged = skillLvl(q, 'Ranged') < 15;
            const canBow = (q.has(ID.shortbow) || eqHas(ID.shortbow)) && hasBowAmmoNow();
            const canXbow = (q.has(ID.crossbow) || eqHas(ID.crossbow)) && hasBoltNow();
            const hasCompatRanged = canBow || canXbow;
            if (wantRanged && hasCompatRanged) {
                dryAmmoTicks = 0;
                const targetXbow = !canBow && canXbow;
                const targetWep = targetXbow ? ID.crossbow : ID.shortbow;
                if (!eqHas(targetWep) && q.has(targetWep)) await equipById(q, targetWep);
                await equipCompatAmmo(targetXbow);
            } else {
                const holdingBow = eqHas(ID.shortbow) || eqHas(ID.crossbow);
                if (holdingBow && q.has(ID.sword)) await equipById(q, ID.sword);
                if (wantRanged && !hasCompatRanged) dryAmmoTicks++;
                if (BEADS.every(b => q.has(b)) && wantRanged && !hasCompatRanged && dryAmmoTicks >= 12) {
                    throw new Error(`Ran out of compatible Ranged ammo at Ranged=${skillLvl(q, 'Ranged')} (<15) after collecting all Imp beads`);
                }
            }
        },
    });
    if (BEADS.some(b => !q.has(b))) throw new Error(`Missing imp beads: ${BEADS.map(b => `${b}=${q.has(b)}`).join(',')}`);
    await equipById(q, ID.sword);

    // Ensure 24 Bones + 4x Beads from bank (28/28, leaving coins in bank so 24 unnoted Bones fit!)
    await q.walk('to draynor bank s3 final', [{ x: 3092, z: 3243, tol: 2 }]);
    await openBankChecked(q);
    await depositAllExceptIds(q, new Set([ID.bones, ...BEADS]));
    const missBeads = BEADS.filter(id => !q.has(id));
    if (missBeads.length > 0) await withdrawIds(q, missBeads.map(id => ({ id, amount: 1 })));
    const bankBones = (q.st()?.bank?.items ?? []).find((b: any) => b.id === ID.bones);
    if (bankBones && q.cnt(ID.bones) < 24) {
        await q.s.bot.withdrawItem(bankBones, Math.min(24 - q.cnt(ID.bones), bankBones.count));
        await waitTicks(q.s, 2);
    }
    await closeBankChecked(q);

    // Farm remaining Bones up to 24 inside Fred's Chicken pen (gate at 3188,3279 -> pen center 3187,3277) -> quick 1-hit kills!
    if (q.cnt(ID.bones) < 24) {
        await q.walk('to chicken gate', [{ x: 3188, z: 3281, tol: 1 }]);
        await q.openDoor('fred chicken gate', 3188, 3279);
        await q.openDoor('fred chicken gate2', 3189, 3279);
        await q.walk('inside chicken pen', [{ x: 3187, z: 3277, tol: 1 }]);
        while (q.cnt(ID.bones) < 24) {
            const hasReachableChicken = (q.st()?.nearbyNpcs ?? []).some((n: any) => /^chicken$/i.test(n.name ?? '') && n.reachable !== false && n.distance <= 10);
            if (!hasReachableChicken) {
                await q.openDoor('fred chicken gate reopen', 3188, 3279);
                await q.openDoor('fred chicken gate2 reopen', 3189, 3279);
                await q.walk('inside chicken pen retry', [{ x: 3187, z: 3277, tol: 1 }]);
            }
            await killOneAndLoot('chicken bone', /^chicken$/i, ID.bones, false);
        }
        await q.walk('chicken gate out', [{ x: 3188, z: 3278, tol: 1 }]);
        await q.openDoor('fred chicken gate out', 3188, 3279);
        await q.openDoor('fred chicken gate2 out', 3189, 3279);
    }

    // Bank anything extra so inv holds 4x Beads + 24x Bones (=28) and deposit coins
    if (q.inv().length >= 28 && q.cnt(ID.bones) > 23 && !BEADS.every(b => q.has(b))) {
        await q.walk('to draynor bank drop coins', [{ x: 3092, z: 3243, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([...BEADS, ID.bones]));
        await closeBankChecked(q);
    }

    // Wizards' Tower: Mizgog (Imp Catcher -> Lvl 48 Magic) + Traiborn (24 Bones + 1 Skeleton/Chicken Bone -> Demon Slayer Key 1)
    await q.walk('to wtower s3', [{ x: 3109, z: 3168, tol: 1 }]);
    await q.openDoor('wt door s3', 3109, 3166);
    await q.dash('wt hall s3', 3108, 3164, 1);
    await q.openDoor('wt inner door s3', 3107, 3162);
    await q.dash('wt stairs s3', 3105, 3161, 1);
    const wtStairs = (re: RegExp) => () => q.findLoc(l => Math.abs(l.x - 3103) <= 1 && Math.abs(l.z - 3159) <= 1 && (l.optionsWithIndex ?? []).some((o: any) => re.test(o.text)));
    await q.climb('wt L0->L1', wtStairs(/climb-up/i), /climb-up/i, () => q.lvl() === 1);
    await q.climb('wt L1->L2', wtStairs(/climb-up/i), /climb-up/i, () => q.lvl() === 2);
    await q.openDoor('mizgog door', 3108, 3162);
    await q.talk('mizgog 1', /^wizard mizgog$/i, [/^give me a quest!$/i, /give me a quest please/i], () => questStateOf(q, 'Imp Catcher') === 'started', { x: 3104, z: 3163 });
    await q.talk('mizgog 2', /^wizard mizgog$/i, [], () => questStateOf(q, 'Imp Catcher') === 'complete', { x: 3104, z: 3163 }, 40, true);
    await q.converse([], () => !q.dialogOpen(), 10);
    await q.s.direct({ type: 'closeModal', reason: 'SDK' });
    await waitTicks(q.s, 1);
    await q.openDoor('mizgog door out', 3108, 3162);

    // Go to L1 Traiborn (3112,3162,1, door 3109,3162) -> hand 24 Bones
    await q.climb('wt L2->L1', wtStairs(/climb-down/i), /climb-down/i, () => q.lvl() === 1);
    await q.openDoor('traiborn door s3', 3109, 3162);
    await q.talk('traiborn 1', /^traiborn$/i, [/key given to you by sir prysin/i, /got any keys knocking around/i, /get the bones for you/i], () => q.sawText(/when i've got some bones/i), { x: 3112, z: 3162 }, 80);
    await q.talk('traiborn 24 bones', /^traiborn$/i, [], () => q.sawText(/give 'em here/i), { x: 3112, z: 3162 }, 20, true);
    await q.converse([], () => q.has(ID.key1) || (!q.has(ID.bones) && !q.dialogOpen()), 150);

    if (!q.has(ID.key1)) {
        // Grab 1 last bone right outside Wizards' Tower (Giant rat / Goblin ~3136,3210) -> hand to Traiborn!
        await q.openDoor('traiborn door out 1', 3109, 3162);
        await q.climb('wt L1->L0 2', wtStairs(/climb-down/i), /climb-down/i, () => q.lvl() === 0);
        await q.openDoor('wt inner out 2', 3107, 3162);
        await q.openDoor('wt outer out 2', 3109, 3166);
        await q.walk('to tower outside 25th bone', [{ x: 3136, z: 3210, tol: 3 }]);
        await killOneAndLoot('tower 25th bone', /^(giant rat|goblin|rat|imp|frog)$/i, ID.bones, false);
        await q.walk('back wtower for 25th bone', [{ x: 3109, z: 3168, tol: 1 }]);
        await q.openDoor('wt door s3 2', 3109, 3166);
        await q.dash('wt hall s3 2', 3108, 3164, 1);
        await q.openDoor('wt inner door s3 2', 3107, 3162);
        await q.dash('wt stairs s3 2', 3105, 3161, 1);
        await q.climb('wt L0->L1 2', wtStairs(/climb-up/i), /climb-up/i, () => q.lvl() === 1);
        await q.openDoor('traiborn door s3 2', 3109, 3162);
        await q.talk('traiborn last bone', /^traiborn$/i, [], () => q.sawText(/give 'em here/i), { x: 3112, z: 3162 }, 40, true);
        await q.converse([], () => q.has(ID.key1), 80);
    }

    logCheckpoint(q, SWEEP, tracker, {
        expectedQp: 21,
        expectedCompleted: [
            "Cook's Assistant", 'Sheep Shearer', 'The Restless Ghost',
            'Rune Mysteries Quest', 'Romeo & Juliet', 'Shield of Arrav', 'Ernest the Chicken',
            "Witch's Potion", "Doric's Quest", 'Druidic Ritual', 'Imp Catcher',
        ],
        expectedStarted: [
            'Lost City', 'Prince Ali Rescue', 'Demon Slayer', 'Priest in Peril',
            'Vampire Slayer', "Gertrude's Cat", "Pirate's Treasure", "The Knight's Sword",
            "Black Knight's Fortress", 'Goblin Diplomacy',
        ],
        expectedMinLevels: {
            Magic: 48, Mining: 52, Prayer: 47, Cooking: 30, Herblore: 28,
            Crafting: 22, Ranged: 15, Smithing: 15, Woodcutting: 11, Fletching: 10,
        },
    });

    await safeEndQuest(q, true, `Sweep 3 complete ticks=${q.T()}`);
} catch (e) {
    recordDiscrepancy(SWEEP, 'Sweep 3 Execution Error', 'Clean completion', String(e), 'bug', q.T());
    await safeEscapeCombat(q.s);
    await safeFailQuest(q, String(e));
}

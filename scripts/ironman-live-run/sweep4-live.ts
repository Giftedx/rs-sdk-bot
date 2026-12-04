// Strict Ironman live run, quest sweep 4 (standalone script): its receipt passes at 34 quest points or more
// (stage-receipt.ts).

import { waitTicks } from '../../packages/core/src/ticks';
import { componentId } from '../../packages/core/src/logout';
import { loadPathfinding } from '../../packages/core/src/pathcache';
import { openQuest, type Loc } from '../../scripts/generated/quest-lib';
import {
    batchProcess5PerTick,
    buyAcrossShopsFallback,
    buyShopResilient,
    createOwnKillLootGuard,
    createPrayerFlicker,
    fastThieveKnight,
    installSafeProcessHooks,
    pickupSafeGroundItem,
    rechargePrayerOptimal,
    safeEndQuest,
    safeEscapeCombat,
    safeFailQuest,
    safeTeleWithStaff,
    runecraftRunePack,
    SHARP_SLASH_WEAPONS,
    WILDY_LUNDAIL_COIN_CAP,
} from './live-safety';
import { runWaterfall } from '../../scripts/generated/waterfall';
import { runDwarfCannon } from '../../scripts/generated/dwarfcannon';
import { runQuestArena } from '../../scripts/generated/quest-arena';
import { runQuestTree } from '../../scripts/generated/quest-tree';
import { mazeWalkWaypoints } from '../../scripts/combat-quest-specialists';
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

const SWEEP = 4;
const MAIN_NAME = process.argv[2]!;

const ID = {
    coins: itemId('coins'),
    axe: itemId('bronze_axe'),
    pickaxe: itemId('bronze_pickaxe'),
    spade: itemId('spade'),
    knife: itemId('knife'),
    sword: itemId('bronze_sword'),
    shortbow: itemId('shortbow'),
    bronzeArrow: itemId('bronze_arrow'),
    pestle: itemId('pestle_and_mortar'),
    chocolate: itemId('chocolate_bar'),
    dust: 1975, // chocolate_dust
    snape: itemId('snape_grass'),
    bucket: itemId('bucket_empty'),
    water: itemId('bucket_water'),
    milk: itemId('bucket_milk'),
    jug: itemId('jug_empty'),
    jugWater: itemId('jug_water'),
    potFlour: itemId('pot_flour'),
    dwellberries: 2126,
    rope: 954,
    logs: 1511,
    silk: 950,
    cake: 1891,
    cake23: 1893,
    cakeSlice: 1895,
    bread: itemId('bread'),
    cabbage: itemId('cabbage'),
    plank: 960,
    barcrawlCard: 455,
    pendantLucien: 86,
    staffFire: itemId('staff_of_fire'),
    staffAir: itemId('staff_of_air'),
    battlestaff: itemId('battlestaff'),
    amuletAccuracy: 1478,
    // Runes
    air: itemId('airrune'),
    waterR: itemId('waterrune'),
    earth: itemId('earthrune'),
    fire: itemId('firerune'),
    mind: itemId('mindrune'),
    chaos: itemId('chaosrune'),
    death: itemId('deathrune'),
    cosmic: itemId('cosmicrune'),
    nature: itemId('naturerune'),
    law: itemId('lawrune'),
    // Hazeel Cult
    hazeelArmour: 2405,
    // Clock Tower
    cogWhite: 20,
    cogBlack: 21,
    cogBlue: 22,
    cogRed: 23,
    ratPoison: 24,
    // Monk's Friend
    blanket: 90,
    // Sheep Herder
    feed: 279,
    prod: 278,
    plagueJacket: 284,
    plagueTrousers: 285,
    // Plague City
    chocMilk: 1977,
    cure: 1504,
    gasMask: 1506,
    picture: 1510,
    book: 1509,
    note: 1508,
    warrant: 1503,
    plagueKey: 1507,
    ardyScroll: 1505,
    // Biohazard
    doctorGown: 430,
    birdFeed: 422,
    pigeons: 424,
    rottenApple: 1984,
    mournerKey: 423,
    distillator: 420,
    // Waterfall rewards
    diamond: 1601,
    goldBar: 2357,
    pebble: 294,
    // Dwarf Cannon
    mould: 4,
    notesCannon: 3,
    toolkit: 1,
    // Tree Gnome Village
    gnomeAmulet: 589,
};

const q = await openQuest({
    name: MAIN_NAME,
    cap: 45000,
    eatAt: 6,
    food: [ID.cake, ID.cake23, ID.cakeSlice, ID.bread, 1901],
    reservedFood: { [ID.cake]: 1 },
    keepAlive: true,
    burst: true,
});
installSafeProcessHooks(() => [q.s], { watchAbortFlag: true });
const tracker = attachTracker(q);
const s4Guard = createOwnKillLootGuard();
q.s.onTick(() => s4Guard.observe(q.st(), q.T()));

try {
    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    const lvl = () => q.lvl();
    const worn = (id: number) => (q.st()?.equipment ?? []).some((e: any) => e?.id === id);
    const wear = async (id: number) => {
        if (worn(id)) return;
        const item = q.inv().find((i: any) => i.id === id);
        if (!item) throw new Error(`Missing item to wear: ${id}`);
        const op = (item.optionsWithIndex ?? []).find((o: any) => /wear|wield/i.test(o.text))?.opIndex ?? 2;
        await q.step(`wear ${id}`, () => q.s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: op, reason: 'SDK' }), () => worn(id), 4, 3);
    };
    const pfmFlick = createPrayerFlicker(14);
    const pfmOn = () => !!q.st()?.prayers?.activePrayers?.[14];
    const prayerPts = () => q.st()?.prayers?.prayerPoints ?? 0;
    const setPfm = async (on: boolean) => {
        if (pfmOn() === on || (on && prayerPts() <= 0)) return;
        await q.step(`pfm ${on ? 'on' : 'off'}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: 14, reason: 'SDK' }), () => pfmOn() === on, 4, 3);
    };
    const startPfmFlick = async () => {
        pfmFlick.reset();
        await setPfm(true);
        const off = q.s.onTick(() => {
            if (prayerPts() > 0) void pfmFlick.tick(q, true);
        });
        return async () => { off(); await setPfm(false); };
    };
    const rechargeMonasteryAltar = async () => {
        await rechargePrayerOptimal(q, { fallbackAltar: { id: 409, x: 2604, z: 3208, standX: 2604, standZ: 3209 } });
    };
    const ground = (id: number): any => {
        const nowT = q.T();
        s4Guard.observe(q.st(), nowT);
        return s4Guard.findSafeLoot(q.st(), [id], nowT, { maxDistance: 20 });
    };
    const pickup = (label: string, id: number, ticks = 15, tries = 5) =>
        q.step(label, () => pickupSafeGroundItem(q, s4Guard, [id], { maxDistance: 20, timeoutTicks: 8 }), () => q.has(id), ticks, tries);
    const closeDlg = async () => { if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 10); };
    const dlg = (): string => { const d: any = q.s.sdk.getDialog(); return d?.isOpen ? [d.text ?? '', ...(d.allComponents ?? []).map((c: any) => c.text ?? '')].join(' ') : ''; };
    const fillWaterAt = async (label: string, itemIdTarget: number, outId: number, fallbackFountain = true) => {
        if (fallbackFountain && !q.near(2640, 3311, 4)) {
            await q.walk(`${label} fountain`, [{ x: 2640, z: 3312, tol: 2 }]);
        }
        const findWater = () => q.findLoc(l => /fountain|sink|well|pump|tap/i.test(l.name ?? '') && (l as any).reachable !== false) ?? (fallbackFountain ? { id: 879, x: 2640, z: 3311 } : null);
        const beforeCount = q.cnt(outId);
        await q.step(label, () => {
            const w = findWater();
            return w ? q.useOnLoc(itemIdTarget, w) : q.waitTicks(1);
        }, () => q.cnt(outId) > beforeCount, 15, 4);
    };
    const pickCombatSpell = () => {
        const lvlMag = skillLvl(q, 'Magic');
        const hasAir = worn(ID.staffAir) || q.cnt(ID.air) >= 3;
        const hasFire = worn(ID.staffFire) || q.cnt(ID.fire) >= 4;
        if (lvlMag >= 35 && q.cnt(ID.chaos) >= 1 && (worn(ID.staffFire) || q.cnt(ID.fire) >= 4) && (worn(ID.staffAir) || q.cnt(ID.air) >= 3)) {
            return 'magic:fire_bolt';
        }
        if (lvlMag >= 13 && (worn(ID.staffFire) || q.cnt(ID.fire) >= 3) && (worn(ID.staffAir) || q.cnt(ID.air) >= 2) && q.cnt(ID.mind) >= 1) {
            return 'magic:fire_strike';
        }
        if ((worn(ID.staffAir) || q.cnt(ID.air) >= 1) && q.cnt(ID.mind) >= 1) {
            return 'magic:wind_strike';
        }
        void hasAir; void hasFire;
        return null;
    };
    const castCombatSpell = async (npcIndex: number) => {
        const spellName = pickCombatSpell();
        if (!spellName) return null;
        return q.s.direct({ type: 'spellOnNpc', npcIndex, spellComponent: componentId(spellName), reason: 'SDK' });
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
        if (foodCountTotal() < targetTotal) {
            const hadCoins = q.cnt(ID.coins);
            const bankCoins = q.st()?.bank?.items?.find((b: any) => b.id === ID.coins);
            if (hadCoins < 300 && bankCoins && bankCoins.count > 0) {
                const take = Math.min(400, bankCoins.count);
                await q.s.bot.withdrawItem(bankCoins, take);
                await q.waitUntil(() => q.cnt(ID.coins) >= hadCoins + take, 10);
            }
            if (q.cnt(ID.coins) >= 12) {
                await closeBankChecked(q);
                await q.walk('to baker shop restock', [{ x: 2654, z: 3311, tol: 2 }]);
                for (const [buyId, nameOrRe] of [
                    [ID.cake, /^cake$/i],
                    [ID.bread, /^bread$/i],
                    [1901, /^chocolate slice$/i],
                ] as const) {
                    const need = targetTotal - foodCountTotal();
                    if (need <= 0) break;
                    await buyShopResilient(q, /^baker$/i, [
                        { id: buyId, nameOrRe, wantTotal: q.cnt(buyId) + need, stackable: false },
                    ]);
                }
                await q.walk('return to ardy south bank', [{ x: 2655, z: 3283, tol: 2 }]);
                await openBankChecked(q);
                if (hadCoins === 0 && q.has(ID.coins)) {
                    const ci = q.inv().find((x: any) => x.id === ID.coins);
                    if (ci) { await q.s.bot.depositItem(ci, -1); await q.waitUntil(() => !q.has(ID.coins), 10); }
                }
            }
        }
    };

    const availBank = (id: number) => q.st()?.bank?.items?.find((b: any) => b.id === id)?.count ?? 0;
    const eatTo = async (minHp: number) => {
        const targetHp = Math.min(minHp, skillLvl(q, 'Hitpoints'));
        for (let e = 0; e < 10 && q.hp() < targetHp; e++) {
            const ed = q.inv().find((x: any) => x.id === ID.bread || x.id === 1901 || x.id === ID.cake || x.id === ID.cake23 || x.id === ID.cakeSlice);
            if (!ed) break;
            await q.s.direct({ type: 'useInventoryItem', slot: ed.slot, optionIndex: 1, reason: 'SDK' });
            await waitTicks(q.s, 3);
        }
    };
    const setPfMagic = async (on: boolean) => {
        if (skillLvl(q, 'Prayer') < 37) return;
        const cur = !!q.st()?.prayers?.activePrayers?.[12];
        if (cur === on || (on && prayerPts() <= 0)) return;
        await q.step(`pfmagic ${on ? 'on' : 'off'}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: 12, reason: 'SDK' }), () => !!q.st()?.prayers?.activePrayers?.[12] === on, 4, 3);
    };
    const slashWebThrough = async (label: string, wx: number, wz: number, tx: number, tz: number, arriveCheck: () => boolean, weaponId = ID.knife) => {
        for (let i = 0; i < 24 && !arriveCheck(); i++) {
            await q.guard(label);
            const web = q.findLoc(l => /web/i.test(l.name ?? '') && Math.abs(l.x - wx) <= 1 && Math.abs(l.z - wz) <= 1 && (l.optionsWithIndex ?? []).some((o: any) => /slash/i.test(o.text)));
            if (web) {
                if (weaponId !== ID.knife && worn(weaponId)) {
                    const slashOp = (web.optionsWithIndex ?? []).find((o: any) => /slash/i.test(o.text))?.opIndex ?? 1;
                    await q.opLoc(web, slashOp);
                } else {
                    await q.useOnLoc(weaponId, web);
                }
                await q.waitUntil(() => !q.findLoc(l => l.id === web.id && l.x === web.x && l.z === web.z), 6);
            } else {
                await q.s.direct({ type: 'walkTo', x: tx, z: tz, running: true, reason: 'SDK' });
                await q.waitUntil(arriveCheck, 8);
            }
        }
        if (!arriveCheck()) throw new Error(`${label} failed at ${x()},${z()}`);
    };

    const skipToVarrockDetour = questStateOf(q, 'Waterfall Quest') === 'complete'
        && questStateOf(q, 'Sheep Herder') === 'complete'
        && questStateOf(q, 'Dwarf Cannon') === 'started';

    if (!skipToVarrockDetour) {
    // =========================================================================
    // 1. Exit Wizards' Tower -> Draynor Bank Prep -> White Wolf Mtn -> Arhein (5x Bucket) -> McGrubor's -> East Ardougne Cows
    // =========================================================================
    if (z() > 3150 && z() < 3175 && x() >= 3100 && x() <= 3120) {
        if (lvl() === 1) {
            await q.openDoor('traiborn door out s4', 3109, 3162).catch(() => {});
            await q.climb('wt L1->L0 s4', () => q.findLoc(l => Math.abs(l.x - 3103) <= 1 && Math.abs(l.z - 3159) <= 1 && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))), /climb-down/i, () => lvl() === 0);
        }
        await q.openDoor('wt inner out s4', 3107, 3162).catch(() => {});
        await q.openDoor('wt outer out s4', 3109, 3166).catch(() => {});
    }

    const s4PackReady = () => q.cnt(ID.coins) >= 150
        && q.has(ID.knife) && q.has(ID.spade) && q.has(ID.axe)
        && (q.has(ID.chocolate) || q.has(ID.dust))
        && q.has(ID.snape) && q.has(ID.rope);
    if (!s4PackReady()) {
    await q.walk('to draynor bank s4', [{ x: 3092, z: 3243, tol: 2 }]);
    await openBankChecked(q);
    await depositAllExceptIds(q, new Set([ID.coins, ID.knife, ID.spade, ID.axe, ID.pestle, ID.chocolate, ID.snape, ID.rope, ID.sword, ID.air, ID.fire, ID.mind, ID.bread]));
    const bankCount = (id: number) => (q.st()?.bank?.items ?? []).find((b: any) => b.id === id)?.count ?? 0;
    if (q.cnt(ID.coins) + bankCount(ID.coins) < 150) {
        if (bankCount(ID.coins) > 0) await withdrawIds(q, [{ id: ID.coins, amount: q.cnt(ID.coins) + bankCount(ID.coins) }]);
        await closeBankChecked(q);
        recordDiscrepancy(
            SWEEP,
            'Sweep 4 Entry GP Recovery (Farmer Pickpocket)',
            'Guide/Sweep 4 expects >= 150 gp in Draynor Bank at entry',
            `Only ${q.cnt(ID.coins)} gp available after Lowe crossbow+bolt fallback in Sweep 3; pickpocketing Farmer (3035,3296) to 150 gp`,
            'bug',
            q.T(),
        );
        await q.walk('to farmer gp s4', [{ x: 3035, z: 3296, tol: 2 }]);
        await fastThieveKnight(q, {
            targetGp: 150,
            knightArea: { x: 3035, z: 3296 },
            foodIds: [ID.cake, ID.cake23, ID.cakeSlice, ID.bread, 1901],
            npcRe: /^farmer$/i,
            eatAt: 6,
            onNeedFood: async () => false,
            maxTicks: 240,
        });
        if (q.cnt(ID.coins) < 150) throw new Error(`Farmer GP s4 recovery short (${q.cnt(ID.coins)} gp)`);
        await q.walk('back draynor bank s4', [{ x: 3092, z: 3243, tol: 2 }]);
        await openBankChecked(q);
    }
    const wantRunes: Array<{ id: number; amount: number }> = [];
    for (const [rId, rWant] of [[ID.air, 25], [ID.fire, 30], [ID.mind, 25]] as const) {
        const haveTotal = q.cnt(rId) + bankCount(rId);
        if (haveTotal > 0) wantRunes.push({ id: rId, amount: Math.min(rWant, haveTotal) });
    }
    if (wantRunes.length < 3) {
        recordDiscrepancy(
            SWEEP,
            'Sweep 4 Entry Strike Runes Missing (Betty Stock=0 in Sweep 3)',
            'Sweep 3 pre-buys 25x Air, 30x Fire, 25x Mind at Betty for Alomone & Sick Mourner',
            `Shared-server Betty stock=0 left air=${bankCount(ID.air)}, fire=${bankCount(ID.fire)}, mind=${bankCount(ID.mind)}; using available melee (Attack ${skillLvl(q, 'Attack')}, Strength ${skillLvl(q, 'Strength')}) + PFM`,
            'bug',
            q.T(),
        );
    }
    await withdrawIds(q, [
        { id: ID.coins, amount: 150 },
        { id: ID.knife, amount: 1 },
        { id: ID.spade, amount: 1 },
        { id: ID.axe, amount: 1 },
        { id: ID.pestle, amount: 1 },
        { id: ID.chocolate, amount: 1 },
        { id: ID.snape, amount: 1 },
        { id: ID.rope, amount: 1 },
        { id: ID.sword, amount: 1 },
        ...wantRunes,
    ]);
    // Log Sweep 4 container dependency discrepancy (Guide L206 expects Bucket, Jug of water, Bucket of milk in bank)
    const bankItems = q.st()?.bank?.items ?? [];
    const hasBankBucket = bankItems.some((b: any) => b.id === ID.bucket || b.id === ID.water);
    const hasBankJug = bankItems.some((b: any) => b.id === ID.jug || b.id === ID.jugWater);
    if (!hasBankBucket || !hasBankJug) {
        recordDiscrepancy(
            SWEEP,
            'Sweep 4 Entry Missing Bucket / Jug of Water / Bucket of Milk (Guide L206)',
            'Guide L206 assumes Bucket, Jug of water, and Bucket of milk are already held in bank at Sweep 4 entry',
            `Sweep 1 Cook and Sweep 2 Aggie consume Buckets (aggie.rs2:144), and no prior step buys a Jug (hasBucket=${hasBankBucket}, hasJug=${hasBankJug}); buy 5x Bucket at Catherby Arhein (2803,3430), milk East Ardougne Cow (2660,3345), and buy 1x Jug + 1x spare Rope at Khazard General Store (2641,3171)`,
            'bug',
            q.T(),
        );
    }
    await closeBankChecked(q);
    }

    // Grind Chocolate bar -> Chocolate dust right now so Pestle is banked in East Ardougne!
    if (!q.has(ID.dust)) {
        await q.step('grind chocolate', () => q.useOnItem(ID.pestle, ID.chocolate), () => q.has(ID.dust), 6, 3);
    }
    // Walk west via White Wolf Mountain using steady Protect from Melee (keeps exposure.ts protectedMelee=true on every tick)
    if (x() >= 2835) {
        if (prayerPts() < 12 && q.cnt(ID.cabbage) < 18 && foodCountTotal() < 4) {
            await q.walk('to falador cabbage s4', [{ x: 3052, z: 3290, tol: 2 }]);
            for (let i = 0; i < 60 && q.cnt(ID.cabbage) < 18 && q.inv().length < 27; i++) {
                await q.guard('wwm cabbage');
                const cab = q.findLoc(l => /^cabbage$/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /pick/i.test(o.text)));
                if (cab) {
                    const c0 = q.cnt(ID.cabbage);
                    await q.opLoc(cab, q.opIndex(cab, /pick/i));
                    await q.waitUntil(() => q.cnt(ID.cabbage) > c0, 8);
                } else await waitTicks(q.s, 2);
            }
        }
        await q.walk('to white wolf east', [{ x: 2875, z: 3488, tol: 3 }]);
        await setPfm(true);
        try {
            await q.walk('across white wolf mtn', [{ x: 2847, z: 3497, tol: 3 }, { x: 2820, z: 3460, tol: 3 }]);
        } finally {
            await setPfm(false);
        }
    }
    if (q.cnt(ID.cabbage) > 8) {
        await q.walk('to catherby bank drop cabbage', [{ x: 2809, z: 3441, tol: 2 }]);
        await openBankChecked(q);
        const invCabs = q.inv().filter((i: any) => i.id === ID.cabbage);
        for (let k = 0; k < invCabs.length && q.cnt(ID.cabbage) > 8; k++) {
            const c0 = q.cnt(ID.cabbage);
            await q.s.bot.depositItem(invCabs[k], 1);
            await q.waitUntil(() => q.cnt(ID.cabbage) < c0, 6);
        }
        await closeBankChecked(q);
    }

    // Catherby Arhein (2803,3430): buy 5x Bucket (1 for Milk, 4 for Plague City/Clock Tower water -> no sink refill needed!)
    await q.walk('to arhein catherby', [{ x: 2803, z: 3432, tol: 2 }]);
    await buyShopResilient(q, /^arhein$/i, [{ nameOrRe: 'Bucket', id: ID.bucket, wantTotal: 5 }]);
    if (q.cnt(ID.bucket) < 5) throw new Error(`Arhein Bucket purchase short (${q.cnt(ID.bucket)}/5)`);

    // McGrubor's Wood (loose railing 51 at 2662,3500: outside is 2661,3500 -> inside x >= 2662 -> Dwellberries 2126 at 2667,3494)
    await q.walk('to mcgrubors railing', [{ x: 2661, z: 3500, tol: 0 }]);
    const RAIL51 = { id: 51, x: 2662, z: 3500 };
    const stopMcgFlick = await startPfmFlick();
    try {
        await q.step('mcgrubors in', () => q.opLoc(q.locAt(RAIL51.x, RAIL51.z) ?? RAIL51, 1), () => x() >= 2662, 10, 4);
        await q.walk('to dwellberries', [{ x: 2667, z: 3494, tol: 2 }]);
        await pickup('pickup dwellberries', ID.dwellberries, 20, 5);
        await q.walk('to mcgrubors out', [{ x: 2662, z: 3500, tol: 0 }]);
        await q.step('mcgrubors out', () => q.opLoc(q.locAt(RAIL51.x, RAIL51.z) ?? RAIL51, 1), () => x() <= 2661, 10, 4);
    } finally {
        await stopMcgFlick();
    }

    // East Ardougne Cow Field (2660,3345) -> milk 1x Bucket into Bucket of milk (1927)
    await q.walk('to east ardy cows', [{ x: 2660, z: 3345, tol: 3 }]);
    await q.step('milk cow', () => {
        const cow = q.npc(/^cow$/i);
        return cow ? q.useOnNpc(ID.bucket, cow) : q.waitTicks(1);
    }, () => q.has(ID.milk), 15, 5);

    // East Ardougne Fountain (2640,3311) -> fill remaining 4x Bucket -> Bucket of water (1929)
    await q.walk('to ardy fountain', [{ x: 2640, z: 3313, tol: 2 }]);
    for (let i = 0; i < 4 && q.has(ID.bucket); i++) {
        const b0 = q.cnt(ID.water);
        await fillWaterAt(`fill bucket ${i}`, ID.bucket, ID.water, true);
        if (q.cnt(ID.water) <= b0) break;
    }

    // Store Plague City / later tools at East Ardougne South Bank (2655,3283) before Hazeel Cult (leave Pestle/Bread etc. safely stored!)
    await q.walk('to ardy south bank 1', [{ x: 2655, z: 3283, tol: 2 }]);
    await openBankChecked(q);
    await depositAllExceptIds(q, new Set([ID.coins, ID.sword, ID.air, ID.fire, ID.mind, ID.water]));
    // Keep only 1x Bucket of water (Clock Tower) + combat kit + coins during Hazeel Cult
    const invWater = q.inv().filter((i: any) => i.id === ID.water);
    for (let k = 0; k < invWater.length && q.cnt(ID.water) > 1; k++) {
        const w0 = q.cnt(ID.water);
        await q.s.bot.depositItem(invWater[k], 1);
        await q.waitUntil(() => q.cnt(ID.water) < w0, 6);
    }
    await closeBankChecked(q);

    // =========================================================================
    // 2. [Step 1] Hazeel Cult (Good Side -> Lvl 40 Thieving, +2,000 gp)
    // =========================================================================
    const enterCeril = async () => {
        const reachable = () => lvl() === 0 && q.npc(/^ceril carnillean$/i)?.reachable === true;
        if (reachable()) return;
        await q.walk('ceril ext', [{ x: 2565, z: 3271, tol: 0 }]);
        if (reachable()) return;
        await q.openDoor('ceril door', 2565, 3272);
        await q.walk('ceril int', [{ x: 2565, z: 3273, tol: 0 }]);
        if (await q.waitUntil(reachable, 12)) return;
        await q.openDoor('ceril door out', 2565, 3272);
        await q.walk('ceril ext 2', [{ x: 2565, z: 3271, tol: 0 }]);
        await q.waitUntil(reachable, 12);
    };
    await enterCeril();
    await q.talk('ceril start', /^ceril carnillean$/i, [/what's wrong/i, /yes, of course/i], () => q.sawText(/see what i can do|recovering my armour|had any luck yet/i), { x: 2565, z: 3271 }, 80);

    const VALVES = [
        { id: 2845, x: 2572, z: 3263, op: 2 },
        { id: 2844, x: 2562, z: 3247, op: 2 },
        { id: 2846, x: 2585, z: 3245, op: 1 },
        { id: 2847, x: 2597, z: 3263, op: 2 },
        { id: 2848, x: 2609, z: 3243, op: 2 },
    ];
    for (const [idx, v] of VALVES.entries()) {
        await q.walk(`to valve ${idx}`, [{ x: v.x, z: v.z, tol: 2 }]);
        await closeDlg();
        await q.step(`valve ${idx}`, () => q.opLoc(q.locAt(v.x, v.z) ?? v, v.op), () => /large metal valve/i.test(dlg()), 10, 4);
        await closeDlg();
    }
    await q.walk('to hazeel cave', [{ x: 2585, z: 3234, tol: 1 }]);
    await q.step('hazeel cave', () => q.opLoc(q.locAt(2585, 3233) ?? { id: 2852, x: 2585, z: 3233 }, 1), () => z() > 9000, 10, 4);
    if (!q.npc(/^clivet$/i)) await q.waitUntil(() => !!q.npc(/^clivet$/i), 130);
    await q.talk('clivet', /^clivet$/i, [/what do you mean/i, /you're crazy/i], () => q.sawText(/jumps onto the raft/i) || q.msgCount(/never find us/i) > 0, { x: 2566, z: 9683 }, 120);
    await closeDlg();
    await q.step('raft to alomone', () => q.opLoc(q.locAt(2567, 9679) ?? { id: 2849, x: 2567, z: 9679 }, 1), () => q.near(2606, 9692, 4), 12, 4);
    await closeDlg();
    await q.talk('alomone', /^alomone$/i, [], () => q.sawText(/die!!!/i), { x: 2609, z: 9670 }, 40);
    // Kill Alomone via Fire Strike (not 1/1/1 melee!) + 4-tick PFM flick via createPrayerFlicker!
    const stopAlomoneFlick = await startPfmFlick();
    try {
        for (let t = 0; t < 160 && !ground(ID.hazeelArmour); t++) {
            await q.guard('alomone kill');
            s4Guard.observe(q.st(), q.T());
            const a = q.npc(/^alomone$/i);
            if (a) {
                s4Guard.noteAttacked(q.st(), a, q.T());
                if (t % 5 === 0) {
                    if (pickCombatSpell()) await castCombatSpell(a.index);
                    else await q.s.direct({ type: 'interactNpc', npcIndex: a.index, optionIndex: q.opIndex(a, /attack/i) || 2, reason: 'SDK' });
                }
            }
            await waitTicks(q.s, 1);
        }
    } finally {
        await stopAlomoneFlick();
    }
    await pickup('carnillean armour', ID.hazeelArmour, 12, 6);
    await q.walk('to end raft', [{ x: 2606, z: 9692, tol: 1 }]);
    await q.step('raft back', () => q.opLoc(q.locAt(2606, 9693) ?? { id: 2849, x: 2606, z: 9693 }, 1), () => q.near(2567, 9680, 3), 12, 4);
    await closeDlg();
    await q.step('hazeel cave stairs', () => q.opLoc(q.locAt(2570, 9683) ?? { id: 2853, x: 2570, z: 9683 }, 1), () => z() < 9000, 10, 4);
    await q.walk('to carnillean house back', [
        { x: 2577, z: 3231, tol: 2 }, { x: 2565, z: 3233, tol: 2 }, { x: 2560, z: 3248, tol: 2 },
        { x: 2559, z: 3261, tol: 2 }, { x: 2559, z: 3278, tol: 2 }, { x: 2569, z: 3278, tol: 1 }, { x: 2568, z: 3269, tol: 1 },
    ]);
    await q.climb('house stairs up', () => q.findLoc(l => l.x === 2568 && l.z === 3268 && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => lvl() === 1);
    await q.openDoor('ceril up door', 2572, 3268);
    await q.talk('ceril up', /^ceril carnillean$/i, [], () => !q.has(ID.hazeelArmour) && q.sawText(/don't darken my doorstep|smirks at you/i), { x: 2573, z: 3268 }, 80);
    await closeDlg();
    await q.s.direct({ type: 'closeModal', reason: 'SDK' });
    const cup = () => q.findLoc(l => l.x === 2573 && l.z === 3267);
    await q.step('open hazeel cupboard', () => { const k = cup(); return k ? q.opLoc(k, q.opIndex(k, /^open$/i)) : q.waitTicks(1); }, () => (cup()?.optionsWithIndex ?? []).some((o: any) => /search/i.test(o.text)), 8, 4);
    await q.step('search hazeel cupboard', () => { const k = cup(); return k ? q.opLoc(k, q.opIndex(k, /search/i)) : q.waitTicks(1); }, () => q.dialogOpen() || questStateOf(q, 'Hazeel Cult') === 'complete', 8, 4);
    await q.converse([], () => questStateOf(q, 'Hazeel Cult') === 'complete', 120);
    await closeDlg();
    // Exit Carnillean upstairs -> ground floor -> out
    await q.openDoor('ceril up door out', 2572, 3268).catch(() => {});
    await q.climb('house stairs down', () => q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))), /climb-down/i, () => lvl() === 0);
    await q.openDoor('ceril south door exit', 2565, 3272).catch(() => {});

    // =========================================================================
    // 3. [Step 2] Monastery Altar Recharge -> Baker Shop Food -> East Ardougne Guard Pickpocketing (40 -> 48+ Thieving, +1,500+ gp)
    // =========================================================================
    await rechargeMonasteryAltar();
    await q.walk('to ardy bank pre-market', [{ x: 2655, z: 3283, tol: 2 }]);
    await openBankChecked(q);
    await depositAllExceptIds(q, new Set([ID.coins]));
    await withdrawIds(q, [{ id: ID.coins, amount: 600 }]);
    await closeBankChecked(q);

    await q.walk('to baker shop food', [{ x: 2654, z: 3311, tol: 2 }]);
    await buyShopResilient(q, /^baker$/i, [
        { nameOrRe: 'Cake', id: ID.cake, wantTotal: 3 },
        { nameOrRe: 'Bread', id: ID.bread, wantTotal: 10 },
        { nameOrRe: 'Chocolate slice', id: 1901, wantTotal: 8 },
    ]);

    await q.walk('to ardy bank store shop food', [{ x: 2655, z: 3283, tol: 2 }]);
    await openBankChecked(q);
    await depositAllExceptIds(q, new Set([ID.coins]));
    for (const fid of [ID.cake, ID.bread, 1901] as const) {
        const entry = (q.st()?.bank?.items ?? []).find((b: any) => b.id === fid && b.count > 0);
        if (entry) {
            const take = Math.min(entry.count, fid === ID.cake ? 1 : fid === ID.bread ? 10 : 8);
            const c0 = q.cnt(fid);
            await q.s.bot.withdrawItem(entry, take);
            await q.waitUntil(() => q.cnt(fid) >= c0 + take, 10);
        }
    }
    await closeBankChecked(q);

    await q.walk('to ardy guards pickpocket', [{ x: 2659, z: 3309, tol: 3 }]);
    await fastThieveKnight(q, {
        done: () => skillLvl(q, 'Thieving') >= 48 && q.cnt(ID.coins) >= 3950,
        knightArea: { x: 2659, z: 3309 },
        foodIds: [ID.cake, ID.cake23, ID.cakeSlice, ID.bread, 1901],
        npcRe: /^guard$/i,
        eatAt: 25,
        onNeedFood: async () => q.hp() > 18,
        maxTicks: 1800,
    });

    recordDiscrepancy(
        SWEEP,
        'Sweep 4 Silk Merchant 1,000-Tick Stolen Cooldown (Guide L210)',
        'Guide L210 puts stealing 25x Silk and selling to Silk Merchant in the same immediate step',
        'silk_merchant.rs2:2 calls @stall_owner_alert_guards while stolen_from_stall_silk queue (1,000 ticks) is active; must either sell Silk >1,000 ticks later or skip Silk entirely',
        'bug',
        q.T(),
    );
    recordDiscrepancy(
        SWEEP,
        'Ardougne Market Stalls vs Baker Shop + Guard Pickpocketing (Guide L210)',
        'Guide L210 steals 25x Silk and 14x Cake at East Ardougne Market stalls without guard/owner avoidance',
        'stealing.dbrow:33-35 places Guards (2659..2661,3309 & 2664,3318) + Knights (2652,3318) in 5-tile LOS on Silk/West Baker stalls; buying Cake/Bread/Choc Slice at Baker Shop (ardougne_east.inv:24-26, ~510 gp) + pickpocketing Ardougne Guards at Lvl 40 yields 21 foods, 48+ Thieving, and 1,800+ gp with zero stall aggro or cooldown',
        'route',
        q.T(),
    );

    await q.walk('to ardy bank store cakes', [{ x: 2655, z: 3283, tol: 2 }]);
    await openBankChecked(q);
    await depositAllExceptIds(q, new Set([]));
    await withdrawIds(q, [{ id: ID.coins, amount: 150 }, { id: ID.water, amount: 1 }]);
    await withdrawFood(8);
    await closeBankChecked(q);
    // Top up HP (clamped to Hitpoints base level) before Clock Tower
    await eatTo(42);
    if (foodCountTotal() < 4) {
        await openBankChecked(q);
        await withdrawFood(4);
        await closeBankChecked(q);
    }

    // =========================================================================
    // 4. [Step 3A] Clock Tower (Full -> +1 QP, +500 gp)
    // =========================================================================
    const CT = {
        KOJO: { x: 2569, z: 3249 },
        LADDER_TOWER: { id: 1754, x: 2566, z: 3242 },
        LADDER_EAST: { id: 1754, x: 2621, z: 3261 },
        SPINDLE: { red: { id: 29, x: 2568, z: 3243 }, black: { id: 30, x: 2570, z: 9642 }, white: { id: 31, x: 2567, z: 3241 }, blue: { id: 32, x: 2569, z: 3240 } },
        COG_AT: { black: { x: 2613, z: 9639 }, red: { x: 2583, z: 9613 } },
        LEVER: { id: 33, x: 2591, z: 9661 },
        TROUGH: { id: 40, x: 2586, z: 9654 },
        GATE_C: { id: 39, x: 2579, z: 9656 },
        SECRET: { id: 1586, x: 2575, z: 9631 },
    };
    const ctLoc = (l: { id: number; x: number; z: number }) => q.locAt(l.x, l.z) ?? l;
    const ctLadder = (lx: number, lz: number, re: RegExp) => () => q.findLoc(l => l.x === lx && l.z === lz && (l.optionsWithIndex ?? []).some((o: any) => re.test(o.text)));
    const ctStairs = (re: RegExp) => () => q.findLoc(l => Math.abs(l.x - 2572) <= 1 && Math.abs(l.z - 3240) <= 1 && (l.optionsWithIndex ?? []).some((o: any) => re.test(o.text)));
    const ctPlace = (label: string, cog: number, sp: { id: number; x: number; z: number }) => q.step(label, () => q.useOnLoc(cog, ctLoc(sp)), () => !q.has(cog), 12, 4);
    q.blockDoor(0, 2566, 3237);
    const ctIn = async (label: string) => {
        if (q.near(2575, 3250, 3) || x() >= 2575) { await q.walk(`${label} ent`, [{ x: 2575, z: 3250, tol: 0 }]); await q.openDoor(`${label} d1`, 2574, 3250); }
        await q.walk(`${label} mid`, [{ x: 2567, z: 3246, tol: 0 }]);
        await q.openDoor(`${label} d2`, 2567, 3245);
    };
    const ctOut = async (label: string) => {
        await q.walk(`${label} mid out`, [{ x: 2567, z: 3245, tol: 0 }]);
        await q.openDoor(`${label} d2 out`, 2567, 3245);
        await q.walk(`${label} ent out`, [{ x: 2573, z: 3250, tol: 0 }]);
        await q.openDoor(`${label} d1 out`, 2574, 3250);
    };
    await q.walk('to kojo', [{ x: 2569, z: 3249, tol: 2 }]);
    await q.talk('kojo 1', /^brother kojo$/i, [/ok old monk/i], () => q.sawText(/remember to be careful/i), CT.KOJO, 60);
    await ctIn('ct start');
    await q.climb('ct tower down', ctLadder(CT.LADDER_TOWER.x, CT.LADDER_TOWER.z, /climb-down/i), /climb-down/i, () => z() > 9000);
    await q.walk('to black cog', [{ x: 2578, z: 9642, tol: 2 }, { x: 2594, z: 9645, tol: 2 }, { x: 2609, z: 9638, tol: 2 }, { x: 2612, z: 9639, tol: 1 }]);
    const liteClient: any = q.s.client;
    await q.step('water on black cog', () => {
        const slot = q.slot(ID.water);
        if (slot === undefined || !liteClient?.writeOpcode) return q.waitTicks(1);
        liteClient.writeOpcode(55);
        liteClient.out.p2(CT.COG_AT.black.x); liteClient.out.p2(CT.COG_AT.black.z); liteClient.out.p2(ID.cogBlack);
        liteClient.out.p2(ID.water); liteClient.out.p2(slot); liteClient.out.p2(3214);
        return undefined;
    }, () => q.has(ID.bucket) || q.sawText(/pour water over the cog/i), 8, 4);
    await closeDlg();
    await pickup('black cog', ID.cogBlack);
    await q.walk('black back', [{ x: 2601, z: 9638, tol: 2 }, { x: 2594, z: 9645, tol: 2 }, { x: 2578, z: 9642, tol: 2 }, { x: 2571, z: 9643, tol: 1 }]);
    await ctPlace('black spindle', ID.cogBlack, CT.SPINDLE.black);

    await setPfm(true);
    try {
        await q.walk('to red cog', [{ x: 2578, z: 9646, tol: 2 }, { x: 2584, z: 9640, tol: 2 }, { x: 2584, z: 9625, tol: 2 }, { x: 2593, z: 9617, tol: 2 }, { x: 2590, z: 9609, tol: 2 }, { x: 2584, z: 9612, tol: 1 }]);
        await pickup('red cog', ID.cogRed);
        await q.walk('red back', [{ x: 2590, z: 9609, tol: 2 }, { x: 2593, z: 9617, tol: 2 }, { x: 2584, z: 9625, tol: 2 }, { x: 2584, z: 9640, tol: 2 }, { x: 2578, z: 9646, tol: 2 }, { x: 2567, z: 9643, tol: 1 }]);
        await q.climb('ct ladder up red', ctLadder(CT.LADDER_TOWER.x, CT.LADDER_TOWER.z + 6400, /climb-up/i), /climb-up/i, () => z() < 9000);
    } finally {
        await setPfm(false);
    }
    await ctPlace('red spindle', ID.cogRed, CT.SPINDLE.red);

    await q.climb('ct tower down 2', ctLadder(CT.LADDER_TOWER.x, CT.LADDER_TOWER.z, /climb-down/i), /climb-down/i, () => z() > 9000);
    await q.walk('to poison ct', [{ x: 2578, z: 9648, tol: 2 }, { x: 2573, z: 9651, tol: 2 }, { x: 2565, z: 9653, tol: 2 }, { x: 2562, z: 9659, tol: 2 }, { x: 2564, z: 9662, tol: 1 }]);
    await pickup('rat poison', ID.ratPoison);
    await q.walk('to ct lever', [{ x: 2566, z: 9659, tol: 2 }, { x: 2577, z: 9659, tol: 2 }, { x: CT.LEVER.x, z: CT.LEVER.z, tol: 1 }]);
    await q.step('ct lever', () => q.opLoc(ctLoc(CT.LEVER), 1), () => !!q.findLoc(l => l.x === CT.LEVER.x && l.z === CT.LEVER.z && l.id === 35), 8, 4);
    await q.dash('to ct trough', 2588, 9656, 1, 40);
    await q.step('poison trough', () => q.useOnLoc(ID.ratPoison, ctLoc(CT.TROUGH)), () => !q.has(ID.ratPoison), 10, 4);
    await q.walk('to ct rat gate', [{ x: CT.GATE_C.x, z: CT.GATE_C.z, tol: 0 }]);
    await q.step('ct rat gate', async () => { if (q.dialogOpen()) { await closeDlg(); return undefined; } return q.opLoc(ctLoc(CT.GATE_C), 1); }, () => x() <= CT.GATE_C.x - 1, 8, 6);
    await closeDlg();
    await pickup('white cog', ID.cogWhite);
    await q.climb('ct north ladder up', ctLadder(2575, 9655, /climb-up/i), /climb-up/i, () => z() < 9000);
    await q.walk('to ct white tower', [{ x: 2575, z: 3251, tol: 1 }]);
    await ctIn('ct white');
    await q.walk('to ct stairs white', [{ x: 2570, z: 3243, tol: 1 }, { x: 2571, z: 3241, tol: 1 }]);
    await q.climb('ct stairs 0->1', ctStairs(/climb-up/i), /climb-up/i, () => lvl() === 1);
    await q.climb('ct stairs 1->2', ctStairs(/climb-up/i), /climb-up/i, () => lvl() === 2);
    await ctPlace('white spindle', ID.cogWhite, CT.SPINDLE.white);
    await q.climb('ct stairs 2->1', ctStairs(/climb-down/i), /climb-down/i, () => lvl() === 1);
    await q.climb('ct stairs 1->0', ctStairs(/climb-down/i), /climb-down/i, () => lvl() === 0);
    await ctOut('ct blue');
    await q.walk('to ct east ladder', [{ x: 2576, z: 3250, tol: 1 }, { x: 2587, z: 3249, tol: 2 }, { x: 2600, z: 3247, tol: 2 }, { x: 2611, z: 3256, tol: 2 }, { x: 2621, z: 3257, tol: 2 }, { x: CT.LADDER_EAST.x, z: CT.LADDER_EAST.z - 1, tol: 1 }]);
    await q.climb('ct east ladder down', ctLadder(CT.LADDER_EAST.x, CT.LADDER_EAST.z, /climb-down/i), /climb-down/i, () => z() > 9000);
    await q.walk('ct blue tunnel', [
        { x: 2613, z: 9655, tol: 2 }, { x: 2616, z: 9640, tol: 2 }, { x: 2610, z: 9631, tol: 2 },
        { x: 2608, z: 9618, tol: 2 }, { x: 2606, z: 9609, tol: 2 }, { x: 2600, z: 9606, tol: 2 },
        { x: 2590, z: 9601, tol: 2 }, { x: 2580, z: 9601, tol: 2 }, { x: 2580, z: 9615, tol: 2 },
        { x: 2580, z: 9628, tol: 2 }, { x: 2576, z: 9631, tol: 0 },
    ]);
    await q.step('ct push wall', () => q.opLoc(ctLoc(CT.SECRET), q.opIndex(q.locAt(CT.SECRET.x, CT.SECRET.z), /push/i)), () => x() <= CT.SECRET.x, 8, 5);
    await pickup('blue cog', ID.cogBlue);
    await q.climb('ct blue ladder up', ctLadder(2572, 9631, /climb-up/i), /climb-up/i, () => z() < 9000);
    await q.walk('to ct tower 2', [{ x: 2577, z: 3231, tol: 1 }, { x: 2577, z: 3248, tol: 1 }, { x: 2575, z: 3250, tol: 0 }]);
    await ctIn('ct blue put');
    await q.walk('to ct stairs 2', [{ x: 2570, z: 3243, tol: 1 }, { x: 2571, z: 3241, tol: 1 }]);
    await q.climb('ct stairs 0->1 b', ctStairs(/climb-up/i), /climb-up/i, () => lvl() === 1);
    await ctPlace('blue spindle', ID.cogBlue, CT.SPINDLE.blue);
    await q.climb('ct stairs 1->0 b', ctStairs(/climb-down/i), /climb-down/i, () => lvl() === 0);
    await q.walk('to ct middle door end', [{ x: 2567, z: 3244, tol: 0 }]);
    await q.openDoor('ct middle door end', 2567, 3245);
    await q.talk('kojo end', /^brother kojo$/i, [], () => questStateOf(q, 'Clock Tower') === 'complete', CT.KOJO, 40, true);
    await closeDlg();
    await q.openDoor('ct exit door', 2574, 3250).catch(() => {});

    // =========================================================================
    // 5. [Step 3B] Khazard General Store (1x Jug + 1x Rope + 4x Pot of flour) -> Monk's Friend -> Market Fountain (Jug & Bucket)
    // =========================================================================
    await buyAcrossShopsFallback(q, [
        { npc: /^shop keeper$/i, walkTo: async () => { await q.walk('to khazard gen store', [{ x: 2641, z: 3171, tol: 2 }]); } },
        { npc: /^shop keeper$/i, walkTo: async () => { await q.walk('to ardy gen store', [{ x: 2617, z: 3294, tol: 2 }]); } },
    ], [
        { nameOrRe: 'Jug', id: ID.jug, wantTotal: 1, stackable: false },
        { nameOrRe: 'Rope', id: ID.rope, wantTotal: 1, stackable: false },
    ]);
    if (!q.has(ID.jug) || !q.has(ID.rope)) throw new Error(`Khazard/Ardy Store missing Jug=${q.has(ID.jug)} Rope=${q.has(ID.rope)}`);
    if (q.cnt(ID.potFlour) < 4 && q.near(2641, 3171, 15)) {
        await buyShopResilient(q, /^shop keeper$/i, [
            { nameOrRe: 'Pot of flour', id: ID.potFlour, wantTotal: 4, stackable: false },
        ]);
    }
    // Bank extra Rope safely in East Ardougne South Bank on way north? Keep Axe + Jug + Empty bucket! Wait let's do Omad Blanket first!
    await q.walk('to omad', [{ x: 2604, z: 3209, tol: 2 }]);
    await q.talk('omad 1', /^brother omad$/i, [/why can't you sleep/i, /can i help at all/i], () => q.sawText(/ring of stones/i), { x: 2604, z: 3209 });
    await q.openDoor('monastery west door', 2602, 3209);
    await q.walk('to stone ring', [{ x: 2562, z: 3222, tol: 1 }]);
    const ringLadder = () => q.findLoc(l => l.x === 2561 && l.z === 3222 && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text)));
    await q.waitUntil(() => !!ringLadder(), 8);
    await q.climb('ring ladder down', () => ringLadder(), /climb-down/i, () => z() > 9000, 6);
    await q.dash('den door', 2565, 9613, 0);
    await q.openDoor('den door', 2565, 9612);
    await q.walk('to blanket', [{ x: 2570, z: 9604, tol: 1 }]);
    await pickup('pickup blanket', ID.blanket);
    await q.openDoor('den door out', 2565, 9612);
    await q.walk('to den ladder up', [{ x: 2561, z: 9621, tol: 1 }]);
    await q.climb('den ladder up', () => q.locAt(2561, 9622) ?? { id: 1755, x: 2561, z: 9622 }, /climb-up/i, () => z() < 9000);
    await q.walk('back to omad', [{ x: 2601, z: 3209, tol: 1 }]);
    await q.openDoor('monastery west door 2', 2602, 3209);
    await q.talk('omad 2', /^brother omad$/i, [], () => !q.has(ID.blanket), { x: 2604, z: 3209 });
    await q.talk('omad 3', /^brother omad$/i, [/who's brother cedric/i, /where should i look/i], () => q.sawText(/i'll go and find him/i), { x: 2604, z: 3209 });

    // Grab Bronze axe & deposit extra Rope at East Ardougne South Bank, fill Jug + refill Bucket at Market Fountain (2640,3311), chop 1x Logs!
    await q.walk('to ardy south bank monk prep', [{ x: 2655, z: 3283, tol: 2 }]);
    await openBankChecked(q);
    await depositAllExceptIds(q, new Set([ID.coins, ID.jug, ID.bucket, ID.cake, ID.bread, 1901]));
    await withdrawIds(q, [{ id: ID.axe, amount: 1 }]);
    await withdrawFood(4);
    await closeBankChecked(q);
    await fillWaterAt('fill jug', ID.jug, ID.jugWater, true);
    if (q.has(ID.bucket)) await fillWaterAt('refill ct bucket', ID.bucket, ID.water, true);
    // Chop 1x Logs right east of Ardougne/Cedric (2635,3260)
    await q.walk('to cedric tree', [{ x: 2628, z: 3260, tol: 3 }]);
    for (let i = 0; i < 20 && !q.has(ID.logs); i++) {
        await q.guard('chop log monk');
        const tr = q.findLoc(l => /^tree$/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /chop/i.test(o.text)));
        if (tr) {
            await q.s.direct({ type: 'interactLoc', x: tr.x, z: tr.z, locId: tr.id, optionIndex: q.opIndex(tr, /chop/i) || 1, reason: 'SDK fast chop monk' });
            await q.waitUntil(() => q.has(ID.logs), 12);
        } else {
            await waitTicks(q.s, 1);
        }
    }
    await q.walk('to cedric', [{ x: 2614, z: 3259, tol: 3 }]);
    await q.talk('cedric 1', /^brother cedric$/i, [], () => q.sawText(/find me a jug of water/i), { x: 2614, z: 3259 });
    await q.talk('cedric 2', /^brother cedric$/i, [/yes, i'd be happy to/i], () => !q.has(ID.jugWater) && q.sawText(/i just need some wood/i), { x: 2614, z: 3259 }, 60);
    await q.talk('cedric 3', /^brother cedric$/i, [], () => !q.has(ID.logs), { x: 2614, z: 3259 });
    await q.walk('to monastery north door', [{ x: 2606, z: 3220, tol: 1 }]);
    await q.openDoor('monastery north door 2', 2606, 3219);
    await q.talk('omad 4', /^brother omad$/i, [], () => questStateOf(q, "Monk's Friend") === 'complete' || q.sawText(/let's party/i), { x: 2604, z: 3209 }, 80, true);
    await q.converse([], () => questStateOf(q, "Monk's Friend") === 'complete', 40);
    await closeDlg();
    await q.s.direct({ type: 'closeModal', reason: 'SDK' });

    // Bank 8x Law rune + extra Bucket of water + Bronze axe at East Ardougne South Bank before Sheep Herder!
    await q.walk('to ardy south bank pre sheep', [{ x: 2655, z: 3283, tol: 2 }]);
    await openBankChecked(q);
    await depositAllExceptIds(q, new Set([ID.coins, ID.cake, ID.bread, 1901]));
    await withdrawFood(4);
    await closeBankChecked(q);

    // =========================================================================
    // 6. [Step 3C] Sheep Herder (+4 QP, +3,100 gp)
    // =========================================================================
    await loadPathfinding();
    const rsmod: any = await import('../../vendor/rs-sdk/server/vendor/rsmod-pathfinder/rsmod-pathfinder.js');
    const canStep = (px: number, pz: number, dx: number, dz: number): boolean => rsmod.canTravel(0, px, pz, dx, dz, 1, 0, rsmod.CollisionType.NORMAL);
    const tileOpen = (px: number, pz: number): boolean => !rsmod.isFlagged(px, pz, 0, rsmod.CollisionFlag.WALK_BLOCKED);
    const S_DIRS: Array<[number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const sKey = (px: number, pz: number) => px * 10000 + pz;
    const inPen = (px: number, pz: number) => px >= 2595 && px <= 2609 && pz >= 3351 && pz <= 3364;
    const inGateZone = (px: number, pz: number) => px >= 2592 && px <= 2594 && pz >= 3360 && pz <= 3363;
    const nextPush = (sx: number, sz: number, occ: Set<number>, strict = true): [number, number] | null => {
        const first = new Map<number, [number, number] | null>([[sKey(sx, sz), null]]);
        const qu: Array<[number, number]> = [[sx, sz]];
        while (qu.length) {
            const [cx, cz] = qu.shift()!;
            if (inGateZone(cx, cz)) return first.get(sKey(cx, cz)) ?? null;
            for (const [dx, dz] of S_DIRS) {
                const k = sKey(cx + dx, cz + dz);
                if (first.has(k) || !canStep(cx, cz, dx, dz) || !canStep(cx - dx, cz - dz, dx, dz) || (strict && !tileOpen(cx - dx, cz - dz))) continue;
                if (occ.has(sKey(cx + dx, cz + dz)) || occ.has(sKey(cx - dx, cz - dz))) continue;
                first.set(k, first.get(sKey(cx, cz)) ?? [dx, dz]);
                qu.push([cx + dx, cz + dz]);
            }
        }
        return null;
    };

    const SH_HAL = { x: 2617, z: 3299 };
    const SH_ORB = { x: 2614, z: 3306 };
    const SH_GATE = { id: 167, x: 2594, z: 3361 };
    const SH_FURN = { id: 165, x: 2605, z: 3360 };
    const SH_BONES: Record<number, number> = { 1: 280, 2: 281, 3: 282, 4: 283 };
    const SH_SPAWN: Record<number, { x: number; z: number }> = { 1: { x: 2609, z: 3344 }, 2: { x: 2621, z: 3367 }, 3: { x: 2560, z: 3389 }, 4: { x: 2610, z: 3391 } };

    await q.walk('to halgrive', [{ x: SH_HAL.x, z: SH_HAL.z + 1, tol: 2 }]);
    await q.talk('halgrive 1', /^councillor halgrive$/i, [/what's wrong/i, /i can do that for you/i], () => q.has(ID.feed) && q.sawText(/discoloured wool/i), SH_HAL, 80);
    await q.walk('to orbon', [{ x: SH_ORB.x, z: SH_ORB.z - 1, tol: 2 }]);
    await q.talk('orbon', /^doctor orbon$/i, [/i'll take it/i], () => q.has(ID.plagueJacket) && q.has(ID.plagueTrousers), SH_ORB, 40);
    await wear(ID.plagueJacket);
    await wear(ID.plagueTrousers);

    const shGateIn = () => q.step('sh gate in', () => q.opLoc(SH_GATE, 1), () => x() >= 2595, 12, 4);
    const shGateOut = () => q.step('sh gate out', () => q.opLoc(SH_GATE, 1), () => x() <= 2594, 12, 4);
    await q.walk('to pen gate', [{ x: 2593, z: 3361, tol: 0 }]);
    await shGateIn();
    await pickup('cattle prod', ID.prod);
    await shGateOut();
    await wear(ID.prod);

    const bannedSheep = new Set<number>();
    const findSheep = (n: number): any => (q.st()?.nearbyNpcs ?? []).filter((m: any) => m.name === `Diseased sheep ${n}` && !bannedSheep.has(m.index)).sort((a: any, b: any) => a.distance - b.distance)[0];
    const prodSheep = (m: any) => q.s.direct({ type: 'interactNpc', npcIndex: m.index, optionIndex: m.optionsWithIndex?.find((o: any) => /prod/i.test(o.text))?.opIndex ?? 1, reason: 'SDK' });
    const shJumps = () => q.msgCount(/obligingly jumps over the gate/i);
    const leftSheep = new Set([1, 2, 3, 4]);
    while (leftSheep.size) {
        const n = [...leftSheep].sort((a, b) => q.cheb(SH_SPAWN[a]!.x, SH_SPAWN[a]!.z) - q.cheb(SH_SPAWN[b]!.x, SH_SPAWN[b]!.z))[0]!;
        const via = n === 1 ? [[2611, 3366], [2613, 3353]] : [];
        if (!findSheep(n) || n === 1) for (const [wx, wz] of [...via, [SH_SPAWN[n]!.x, SH_SPAWN[n]!.z]]) await q.dash(`to sheep ${n}`, wx!, wz!, 3, 40);
        const j0 = shJumps();
        let stuck = 0, lastAt = '', noPath = 0, noSheep = 0;
        while (shJumps() === j0) {
            await q.guard(`sheep ${n}`);
            const m = findSheep(n);
            if (!m) { if (bannedSheep.size) bannedSheep.clear(); if (++noSheep >= 5) throw new Error(`sheep ${n} lost`); await q.dash(`find sheep ${n}`, SH_SPAWN[n]!.x, SH_SPAWN[n]!.z, 3, 40); continue; }
            noSheep = 0;
            const at = `${m.x},${m.z}`;
            stuck = at === lastAt ? stuck + 1 : 0;
            lastAt = at;
            if (stuck === 25) { bannedSheep.add(m.index); stuck = 0; lastAt = ''; continue; }
            if (stuck > 60) throw new Error(`sheep ${n} stuck at ${at}`);
            if (inGateZone(m.x, m.z)) { await prodSheep(m); await q.waitUntil(() => shJumps() !== j0, 6); continue; }
            const occ = new Set<number>((q.st()?.nearbyNpcs ?? []).filter((o: any) => o.index !== m.index).map((o: any) => sKey(o.x, o.z)));
            const d = nextPush(m.x, m.z, occ) ?? nextPush(m.x, m.z, new Set());
            if (!d) { if (++noPath >= 10) { bannedSheep.add(m.index); noPath = 0; } await waitTicks(q.s, 3); continue; }
            noPath = 0;
            const px = m.x - d[0], pz = m.z - d[1];
            const behind2 = x() === m.x - 2 * d[0] && z() === m.z - 2 * d[1];
            if (!(x() === px && z() === pz) && !behind2) {
                await q.s.direct({ type: 'walkTo', x: px, z: pz, running: true, reason: 'SDK' });
                await q.waitUntil(() => x() === px && z() === pz, 6);
                if (!(x() === px && z() === pz)) continue;
            }
            const m2 = findSheep(n);
            if (!m2 || m2.x !== m.x || m2.z !== m.z) continue;
            await prodSheep(m);
            await q.waitUntil(() => { const k = findSheep(n); return !k || k.x !== m.x || k.z !== m.z || shJumps() !== j0; }, 3);
        }
        leftSheep.delete(n);
        await shGateIn();
        const bones = SH_BONES[n]!;
        await q.step(`feed ${n}`, () => {
            const k = (q.st()?.nearbyNpcs ?? []).find((o: any) => o.name === `Diseased sheep ${n}` && inPen(o.x, o.z));
            if (k) {
                s4Guard.recordKillAt(k.tileX ?? k.x, k.tileZ ?? k.z, k.size ?? 1, lvl(), q.T(), k.index, k.id);
                return q.useOnNpc(ID.feed, k);
            }
            return q.waitTicks(1);
        }, () => q.dialogOpen() || !!ground(bones), 10, 4);
        await closeDlg();
        await q.waitUntil(() => !!ground(bones), 6);
        await pickup(`bones ${n}`, bones);
        await q.step(`furnace ${n}`, () => q.useOnLoc(bones, SH_FURN), () => !q.has(bones), 10, 4);
        await waitTicks(q.s, 3);
        await shGateOut();
    }
    await shGateOut();
    await q.walk('to halgrive 2', [{ x: SH_HAL.x, z: SH_HAL.z + 1, tol: 2 }]);
    await q.talk('halgrive 2', /^councillor halgrive$/i, [], () => questStateOf(q, 'Sheep Herder') === 'complete', SH_HAL, 60, true);
    await closeDlg();

    // =========================================================================
    // 7. [Step 4] Temple of Ikov Start (Lucien at Flying Horse 2573,3321) -> Bank & Withdraw Plague City + Biohazard Items
    // =========================================================================
    await q.walk('to lucien door', [{ x: 2577, z: 3320, tol: 0 }]);
    await q.openDoor('flying horse door lucien', 2576, 3320);
    await q.talk('lucien start', /^lucien$/i, [/mighty hero/i, /sounds like a laugh/i, /up for it/i], () => q.has(ID.pendantLucien), { x: 2573, z: 3321 }, 60);
    await q.walk('to flying horse door out', [{ x: 2575, z: 3320, tol: 0 }]);
    await q.openDoor('flying horse door lucien out', 2576, 3320);

    // Unequip Plague clothes + prod & Bank -> Withdraw Plague City + Biohazard S1-S3 kit!
    for (const eq of (q.st()?.equipment ?? [])) {
        if ([ID.plagueJacket, ID.plagueTrousers, ID.prod].includes(eq.id)) {
            await q.s.direct({ type: 'useEquipmentItem', slot: eq.slot, optionIndex: 1, reason: 'SDK' });
            await waitTicks(q.s, 1);
        }
    }
    await q.walk('to ardy south bank plague prep', [{ x: 2655, z: 3283, tol: 2 }]);
    await openBankChecked(q);
    await depositAllExceptIds(q, new Set([ID.coins, ID.air, ID.fire, ID.mind]));
    await withdrawIds(q, [
        { id: ID.dwellberries, amount: 1 },
        { id: ID.water, amount: 4 },
        { id: ID.spade, amount: 1 },
        { id: ID.rope, amount: 1 },
        { id: ID.dust, amount: 1 },
        { id: ID.milk, amount: 1 },
        { id: ID.snape, amount: 1 },
        ...(availBank(ID.air) > 0 ? [{ id: ID.air, amount: Math.min(30, availBank(ID.air)) }] : []),
        ...(availBank(ID.fire) > 0 ? [{ id: ID.fire, amount: Math.min(30, availBank(ID.fire)) }] : []),
        ...(availBank(ID.mind) > 0 ? [{ id: ID.mind, amount: Math.min(30, availBank(ID.mind)) }] : []),
    ]);
    await withdrawFood(4);
    await closeBankChecked(q);

    // =========================================================================
    // 8. [Step 5A] Plague City (Full -> +1 QP, 65 Mining, Ardy Tele Scroll)
    // =========================================================================
    const PC = {
        EDMOND: { x: 2568, z: 3334 },
        MUD: { id: 2531, x: 2566, z: 3332 },
        PIPE: { id: 2541, x: 2530, z: 9701 },
        CLERK: { x: 2528, z: 3317 },
        BRAVEK: { x: 2536, z: 3314 },
        PLAGUE_DOOR: { id: 2535, x: 2533, z: 3272 },
        BARREL: { id: 2530, x: 2534, z: 3268 },
        DOWN: { id: 2522, x: 2536, z: 3268 },
        GATE: { id: 2526, x: 2539, z: 9672 },
        MUD_PILE: { id: 2533, x: 2561, z: 9738 },
    };
    const inSewer = () => z() > 9000;
    await q.walk('to edmond', [{ x: 2571, z: 3333, tol: 1 }]);
    await q.openDoor('edmond house 0', 2570, 3333);
    await q.talk('edmond 1', /^edmond$/i, [/what's happened to her/i, /can i help find her/i], () => q.sawText(/mcgrubor's wood to the north/i), PC.EDMOND, 60);
    await q.openDoor('edmond house 1', 2570, 3333);
    await q.walk('to edmond inner door', [{ x: 2573, z: 3333, tol: 0 }]);
    await q.openDoor('edmond inner door', 2574, 3333);
    // Check whether Edmond's house actually contains a sink for refilling 1 bucket 4 times!
    const edmondSink = q.findLoc(l => /sink|pump|tap/i.test(l.name ?? '') && l.distance <= 10);
    if (!edmondSink) {
        recordDiscrepancy(
            SWEEP,
            'Sweep 4 Edmond House Sink Absence (Guide L206/L216)',
            'Guide L206/L216 says bring 1x Bucket and refill 4 times at Edmond\'s sink',
            'No sink/water-source loc exists in Edmond\'s house (m40_52.jm2); bring 4x Bucket of water directly instead',
            'bug',
            q.T(),
        );
    }
    await pickup('picture', ID.picture, 20, 4);
    await q.talk('alrena', /^alrena$/i, [], () => q.has(ID.gasMask), { x: 2573, z: 3333 }, 60);
    await q.openDoor('edmond inner out', 2574, 3333);
    await q.openDoor('edmond house out', 2570, 3333);
    await q.talk('edmond 2', /^edmond$/i, [], () => q.sawText(/pour on some buckets of water/i), PC.EDMOND, 40);
    for (let i = 0; i < 16 && q.has(ID.water); i++) {
        await q.guard('pc buckets');
        if (q.dialogOpen()) { await closeDlg(); continue; }
        const n0 = q.cnt(ID.water);
        await q.useOnLoc(ID.water, q.findLoc(l => (l.id === 2531 || l.id === 2532) && l.distance <= 10) ?? PC.MUD);
        await q.waitUntil(() => q.cnt(ID.water) < n0, 8);
    }
    await closeDlg();
    await q.step('pc dig', () => q.useOnLoc(ID.spade, q.findLoc(l => (l.id === 2531 || l.id === 2532) && l.distance <= 10) ?? PC.MUD), inSewer, 10, 4);
    await closeDlg();
    await q.walk('to sewer pipe', [{ x: PC.PIPE.x, z: PC.PIPE.z + 2, tol: 1 }]);
    await q.step('pc rope', () => q.useOnLoc(ID.rope, q.locAt(PC.PIPE.x, PC.PIPE.z) ?? PC.PIPE), () => !q.has(ID.rope), 10, 4);
    await closeDlg();
    await q.talk('edmond pull', /^edmond$/i, [], () => q.sawText(/that's done the job/i), { x: 2535, z: 9719 }, 40);
    await wear(ID.gasMask);
    await q.step('sewer pipe west', () => q.opLoc(q.locAt(PC.PIPE.x, PC.PIPE.z) ?? PC.PIPE, 1), () => !inSewer(), 15, 4);

    await q.talk('jethick', /^jethick$/i, [/looking for a woman from east ardougne/i], () => q.has(ID.book), { x: 2540, z: 3305 }, 60);
    await q.walk('to rehnisons', [{ x: 2531, z: 3328, tol: 0 }]);
    for (let i = 0; i < 15 && q.has(ID.book); i++) {
        await q.guard('rehnison door');
        await q.opLoc(q.findLoc(l => l.x === 2531 && l.z === 3328 && /door/i.test(l.name ?? '')) ?? { id: 2537, x: 2531, z: 3328 }, 1);
        await q.waitUntil(() => q.dialogOpen() || !q.has(ID.book), 6);
        await closeDlg();
        if (q.has(ID.book)) await waitTicks(q.s, 3);
    }
    await q.talk('ted', /^(ted|martha) rehnison$/i, [], () => q.sawText(/milli is upstairs/i) && !q.dialogOpen(), { x: 2531, z: 3331 }, 60);
    await q.climb('rehnison up', () => q.locAt(2527, 3332), /walk-up|climb|up/i, () => lvl() === 1);
    await q.talk('milli', /^milli rehnison$/i, [], () => q.sawText(/mossy windowless building/i) && !q.dialogOpen(), { x: 2531, z: 3330 }, 60);
    await q.climb('rehnison down', () => q.findLoc(l => /stair/i.test(l.name ?? '') && l.distance <= 5), /walk-down|climb|down/i, () => lvl() === 0);
    await q.walk('rehnison out', [{ x: 2531, z: 3329, tol: 0 }]);
    await q.step('rehnison door out', () => q.opLoc(q.findLoc(l => l.x === 2531 && l.z === 3328 && /door/i.test(l.name ?? '')) ?? { id: 2537, x: 2531, z: 3328 }, 1), () => z() <= 3328, 8, 5);

    await q.walk('to plague house 1', [{ x: PC.PLAGUE_DOOR.x, z: PC.PLAGUE_DOOR.z + 1, tol: 1 }]);
    await q.step('plague door 1', () => q.opLoc(q.locAt(PC.PLAGUE_DOOR.x, PC.PLAGUE_DOOR.z) ?? PC.PLAGUE_DOOR, 1), () => q.dialogOpen(), 10, 4);
    await q.converse([/i fear not a mere plague/i], () => !q.dialogOpen() && q.sawText(/clearance|bravek|warrant/i), 40);
    await closeDlg();

    const bravekNear = () => { const b = q.npc(/^bravek$/i); return !!b && q.cheb(b.x, b.z) <= 6; };
    const callPage = () => {
        const d: any = q.s.sdk.getDialog();
        return !!d?.isOpen && /really needs to/i.test([d.text ?? '', ...(d.allComponents ?? []).map((c: any) => c.text ?? '')].join(' '));
    };
    for (let t = 0; t < 4 && !q.sawText(/if they keep it short/i); t++) {
        await q.walk('clerk stand', [{ x: 2529, z: 3317, tol: 0 }]);
        await q.talk('clerk', /^clerk$/i, [/need permission to enter a plague house/i, /this is urgent though/i], callPage, PC.CLERK, 60, true);
        await q.waitUntil(bravekNear, 150);
        await q.converse([/i'll try asking them then/i], () => !q.dialogOpen(), 20);
    }
    await q.openDoor('bravek door', 2530, 3314);
    await q.talk('bravek 1', /^bravek$/i, [/this is really important though/i, /do you know what is in the cure/i], () => q.has(ID.note), PC.BRAVEK, 60);
    await q.step('choc milk', () => q.useOnItem(ID.dust, ID.milk), () => q.has(ID.chocMilk), 6, 3);
    await closeDlg();
    await q.step('hangover cure', () => q.useOnItem(ID.snape, ID.chocMilk), () => q.has(ID.cure), 6, 3);
    await closeDlg();
    await q.talk('bravek 2', /^bravek$/i, [/they won't listen to me/i], () => q.has(ID.warrant), PC.BRAVEK, 80);
    await q.openDoor('bravek door out', 2530, 3314);

    await q.walk('to plague house 2', [{ x: PC.PLAGUE_DOOR.x, z: PC.PLAGUE_DOOR.z + 1, tol: 1 }]);
    const inPlagueHouse = () => z() < PC.PLAGUE_DOOR.z && !inSewer();
    for (let i = 0; i < 3 && !inPlagueHouse(); i++) {
        await q.guard('plague door 2');
        await q.opLoc(q.locAt(PC.PLAGUE_DOOR.x, PC.PLAGUE_DOOR.z) ?? PC.PLAGUE_DOOR, 1);
        await q.waitUntil(() => q.dialogOpen() || inPlagueHouse(), 8);
        await q.converse([], inPlagueHouse, 30);
    }
    await closeDlg();
    await q.step('plague barrel', () => q.opLoc(q.locAt(PC.BARREL.x, PC.BARREL.z) ?? PC.BARREL, 1), () => q.has(ID.plagueKey), 10, 4);
    await closeDlg();
    await q.step('plague cellar', () => q.opLoc(q.locAt(PC.DOWN.x, PC.DOWN.z) ?? PC.DOWN, 1), inSewer, 10, 4);
    await q.step('elena gate', () => q.opLoc(q.locAt(PC.GATE.x, PC.GATE.z) ?? PC.GATE, 1), () => x() > PC.GATE.x, 10, 4);
    await closeDlg();
    await q.talk('elena prison', /^elena$/i, [], () => !q.dialogOpen() && q.sawText(/.+/), { x: 2541, z: 9672 }, 60);
    await q.step('elena gate out', () => q.opLoc(q.locAt(PC.GATE.x, PC.GATE.z) ?? PC.GATE, 1), () => x() <= PC.GATE.x, 10, 4);
    await q.walk('to pc up stairs', [{ x: 2537, z: 9670, tol: 2 }]);
    await q.climb('pc stairs up', () => q.findLoc(l => /stair/i.test(l.name ?? '') && l.distance <= 6), /walk-up|climb|up/i, () => !inSewer());
    await q.step('plague door out', () => q.opLoc(q.locAt(PC.PLAGUE_DOOR.x, PC.PLAGUE_DOOR.z) ?? PC.PLAGUE_DOOR, 1), () => !inPlagueHouse(), 10, 4);
    await q.walk('to pc manhole', [{ x: 2529, z: 3304, tol: 1 }]);
    for (let i = 0; i < 6 && !inSewer(); i++) {
        const m = q.findLoc(l => (l.id === 2543 || l.id === 2544) && l.distance <= 6);
        if (m) await q.opLoc(m, 1);
        await q.waitUntil(inSewer, 6);
    }
    await q.walk('to pc mud pile', [{ x: PC.MUD_PILE.x - 1, z: PC.MUD_PILE.z, tol: 1 }]);
    await q.step('pc mud pile', () => q.opLoc(q.locAt(PC.MUD_PILE.x, PC.MUD_PILE.z) ?? PC.MUD_PILE, 1), () => !inSewer(), 10, 4);
    await q.openDoor('edmond house 3', 2570, 3333);
    await q.openDoor('edmond inner 3', 2574, 3333);
    await q.talk('edmond finish', /^edmond$/i, [], () => questStateOf(q, 'Plague City') === 'complete', PC.EDMOND, 60, true);
    await closeDlg();
    await q.openDoor('edmond inner 3 out', 2574, 3333).catch(() => {});
    await q.openDoor('edmond house 3 out', 2570, 3333).catch(() => {});
    // Read Ardougne tele scroll if present (quest_elena.rs2 unlocks spell or gives scroll 1505)
    if (q.has(ID.ardyScroll)) {
        await q.step('read ardy scroll', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(ID.ardyScroll)!, optionIndex: 1, reason: 'SDK' }), () => !q.has(ID.ardyScroll), 6, 3);
        await closeDlg();
    }

    // =========================================================================
    // 9. [Step 5B] Biohazard S1–S3 (Distillator -> Sick Mourner via Fire Strike -> Kilron exit!)
    // =========================================================================
    const BH = {
        ELENA_DOOR: { id: 2054, x: 2592, z: 3339 },
        TOWER: { id: 2067, x: 2562, z: 3301 },
        FENCE: { id: 2068, x: 2541, z: 3331 },
        CAULDRON: { id: 2043, x: 2543, z: 3332 },
        HQ_DOOR: { id: 2036, x: 2551, z: 3320 },
        UP_DOOR: { id: 2034, x: 2547, z: 3325 },
        GATE: { id: 2060, x: 2551, z: 3325 },
        CRATE: { id: 2064, x: 2554, z: 3327 },
    };
    const crossBh = async (label: string, l: Loc, op: RegExp, through: () => boolean) => {
        await q.step(label, () => { const k = q.locAt(l.x, l.z) ?? l; return q.opLoc(k, q.opIndex(k, op)); }, through, 12, 5);
        await closeDlg();
    };
    const searchBh = async (label: string, shut: Loc, got: () => boolean) => {
        for (let i = 0; i < 8 && !got(); i++) {
            if (q.dialogOpen()) { await q.converse([], () => got() || !q.dialogOpen(), 10); continue; }
            const k = q.locAt(shut.x, shut.z) ?? shut;
            await q.opLoc(k, q.opIndex(k, /^search$|^open$/i));
            await q.waitUntil(() => got() || q.dialogOpen(), 8);
        }
        await closeDlg();
    };
    await q.walk('to elena bio door', [{ x: BH.ELENA_DOOR.x, z: BH.ELENA_DOOR.z, tol: 0 }]);
    await crossBh('elena bio door in', BH.ELENA_DOOR, /^open$/i, () => z() < BH.ELENA_DOOR.z);
    await q.talk('elena bio 1', /^elena$/i, [/i'll try to retrieve it for you/i], () => q.sawText(/he lives next to the chapel/i), { x: 2592, z: 3336 }, 80);
    await q.walk('elena bio door out prep', [{ x: BH.ELENA_DOOR.x, z: BH.ELENA_DOOR.z - 1, tol: 0 }]);
    await crossBh('elena bio door out', BH.ELENA_DOOR, /^open$/i, () => z() >= BH.ELENA_DOOR.z);

    await q.walk('to jerico', [{ x: 2612, z: 3324, tol: 4 }]);
    await q.openDoor('jerico door', 2610, 3324);
    await q.talk('jerico', /^jerico$/i, [], () => q.sawText(/omart is waiting for you/i), { x: 2612, z: 3324 }, 60);
    await searchBh('jerico cupboard', { id: 2056, x: 2611, z: 3326 }, () => q.has(ID.birdFeed));
    await q.openDoor('jerico door out', 2610, 3324).catch(() => {});
    await q.walk('to pigeons', [{ x: 2617, z: 3324, tol: 1 }]);
    await pickup('pigeons', ID.pigeons);

    await q.walk('to bio tower', [{ x: 2562, z: 3303, tol: 1 }]);
    await q.step('birdfeed tower', () => q.useOnLoc(ID.birdFeed, q.findLoc(l => l.id === BH.TOWER.id && l.distance <= 8) ?? BH.TOWER), () => !q.has(ID.birdFeed), 10, 4);
    await q.step('release pigeons', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(ID.pigeons)!, optionIndex: 1, reason: 'SDK' }), () => !q.has(ID.pigeons), 8, 4);
    await q.talk('omart', /^omart$/i, [/ok, lets do it/i], () => q.msgCount(/climb up the rope ladder/i) >= 1, { x: 2559, z: 3266 }, 60);
    await q.waitUntil(() => x() <= 2556, 10);

    await q.walk('to rotten apple', [{ x: 2535, z: 3333, tol: 1 }]);
    await pickup('rotten apple', ID.rottenApple);
    await q.walk('to fence stew', [{ x: BH.FENCE.x, z: BH.FENCE.z, tol: 0 }]);
    await crossBh('fence stew in', BH.FENCE, /climb-over/i, () => x() > BH.FENCE.x);
    await q.step('apple in stew', () => q.useOnLoc(ID.rottenApple, q.locAt(BH.CAULDRON.x, BH.CAULDRON.z) ?? BH.CAULDRON), () => !q.has(ID.rottenApple), 10, 4);
    await q.waitUntil(() => q.msgCount(/quickly dissolves/i) > 0, 10);
    await crossBh('fence stew out', BH.FENCE, /climb-over/i, () => x() <= BH.FENCE.x);

    await q.walk('to nurse hut', [{ x: 2520, z: 3275, tol: 1 }]);
    await q.openDoor('nurse door', 2519, 3275);
    for (let i = 0; i < 4 && !q.near(2518, 3275, 0); i++) {
        await q.openDoor(`nurse door ${i}`, 2519, 3275);
        await q.s.direct({ type: 'walkTo', x: 2518, z: 3275, running: true, reason: 'SDK' });
        await q.waitUntil(() => q.near(2518, 3275, 0), 6);
    }
    await searchBh('nurse cupboard', { id: 2062, x: 2517, z: 3276 }, () => q.has(ID.doctorGown));
    await wear(ID.doctorGown);
    await q.walk('to hq door', [{ x: BH.HQ_DOOR.x, z: BH.HQ_DOOR.z, tol: 0 }]);
    await crossBh('hq door in', BH.HQ_DOOR, /^open$/i, () => z() > BH.HQ_DOOR.z);
    await q.walk('to hq stairs door', [{ x: 2547, z: 3325, tol: 0 }]);
    await q.openDoor('hq stairs door', 2546, 3325);
    await q.climb('hq stairs up', () => q.findLoc(l => l.id === 1738 && l.distance <= 15) ?? { id: 1738, x: 2542, z: 3324 }, /climb-up|^climb$/i, () => lvl() === 1);
    await q.walk('to hq up door', [{ x: BH.UP_DOOR.x - 1, z: BH.UP_DOOR.z, tol: 0 }]);
    await crossBh('hq up door', BH.UP_DOOR, /^open$/i, () => x() >= BH.UP_DOOR.x);

    // Sick Mourner (lvl 13) killed with Fire Strike + 4-tick PFM flick!
    const stopMournerFlick = await startPfmFlick();
    try {
        for (let t = 0; t < 160 && !q.has(ID.mournerKey); t++) {
            await q.guard('sick mourner');
            const m = (q.st()?.nearbyNpcs ?? []).filter((n: any) => /^mourner$/i.test(n.name ?? '') && n.combatLevel === 13).sort((a: any, b: any) => a.distance - b.distance)[0];
            if (m && t % 5 === 0) {
                if (pickCombatSpell()) await castCombatSpell(m.index);
                else await q.s.direct({ type: 'interactNpc', npcIndex: m.index, optionIndex: q.opIndex(m, /attack/i) || 2, reason: 'SDK' });
            }
            await waitTicks(q.s, 1);
        }
    } finally {
        await stopMournerFlick();
    }
    if (!q.has(ID.mournerKey)) throw new Error('Failed to get Mourner key');
    await q.step('hq gate key', () => q.useOnLoc(ID.mournerKey, q.locAt(BH.GATE.x, BH.GATE.z) ?? BH.GATE), () => x() > BH.GATE.x, 12, 5);
    await q.step('hq crate', () => q.opLoc(q.locAt(BH.CRATE.x, BH.CRATE.z) ?? BH.CRATE, 1), () => q.has(ID.distillator), 12, 4);

    // Exit West Ardougne cleanly via Kilron (not Ardougne Teleport which needs 51 Magic + Law runes!)
    recordDiscrepancy(
        SWEEP,
        'Sweep 4 Biohazard Exit via Kilron vs Ardougne Teleport (Guide L216)',
        'Guide L216 reads Ardougne Tele scroll right after Plague City and stops Biohazard with Distillator without noting exit method before Mage Bank Laws',
        'At 48 Magic with zero Law runes yet, Ardougne Teleport (51 Magic, 2x Law + 2x Water) is unavailable; exit Mourner HQ on foot via Kilron (2556,3266 -> 2559,3267 East Ardougne)',
        'detail',
        q.T(),
    );
    await q.walk('to hq gate out', [{ x: BH.GATE.x + 1, z: BH.GATE.z, tol: 0 }]);
    await crossBh('hq gate out', BH.GATE, /^open$/i, () => x() <= BH.GATE.x);
    await q.walk('to hq up out', [{ x: BH.UP_DOOR.x, z: BH.UP_DOOR.z, tol: 0 }]);
    await crossBh('hq up out', BH.UP_DOOR, /^open$/i, () => x() < BH.UP_DOOR.x);
    await q.climb('hq stairs down', () => q.findLoc(l => l.id === 1740 && l.distance <= 15) ?? { id: 1740, x: 2543, z: 3325 }, /climb-down|^climb$/i, () => lvl() === 0);
    if (x() <= 2546) {
        await q.walk('to stairs door out', [{ x: 2546, z: 3325, tol: 0 }]);
        await q.openDoor('hq stairs door out', 2546, 3325);
    }
    const LEAF = { id: 1531, x: 2547, z: 3325 };
    const leafOpen = () => !!q.locAt(LEAF.x, LEAF.z)?.optionsWithIndex?.some((o: any) => /^close$/i.test(o.text));
    if (x() <= 2548 && z() >= 3325 && z() <= 3326 && leafOpen()) {
        if (x() <= 2546) await q.walk('to hq doorway', [{ x: LEAF.x, z: LEAF.z, tol: 0 }]);
        await crossBh('hq doorway shut', LEAF, /^close$/i, () => !leafOpen());
    }
    await q.walk('to hq door out', [{ x: BH.HQ_DOOR.x, z: BH.HQ_DOOR.z + 1, tol: 0 }]);
    await crossBh('hq door out', BH.HQ_DOOR, /^open$/i, () => z() <= BH.HQ_DOOR.z);
    await q.walk('to kilron', [{ x: 2556, z: 3268, tol: 2 }]);
    await q.talk('kilron', /^kilron$/i, [/yes i do/i], () => x() >= 2559, { x: 2556, z: 3266 }, 60);
    await q.waitUntil(() => x() >= 2559, 10);
    await closeDlg();

    // =========================================================================
    // 10. [Step 6] Unequip Biohazard gear -> Ardougne Lever -> Mage Bank Runes (Cosmic/Nature/Law + Chaos/Elementals!)
    // =========================================================================
    await q.walk('to ardy south bank wildy prep', [{ x: 2655, z: 3283, tol: 2 }]);
    // Unequip Doctor gown + Gas mask so Bank has them cleanly stored
    const bioGear = (q.st()?.equipment ?? []).filter((eq: any) => [ID.doctorGown, ID.gasMask].includes(eq.id));
    if (bioGear.length > 0) {
        await batchProcess5PerTick(q, bioGear, (eq: any) => q.s.direct({ type: 'useEquipmentItem', slot: eq.slot, optionIndex: 1, reason: 'SDK' }));
        await waitTicks(q.s, 1);
    }
    await openBankChecked(q);
    await depositAllExceptIds(q, new Set([ID.coins]));
    const bankCoins = q.st()?.bank?.items?.find((b: any) => b.id === ID.coins)?.count ?? 0;
    const wildySlashWeapon = SHARP_SLASH_WEAPONS.find(id => id !== ID.knife && availBank(id) > 0) ?? ID.knife;
    const wildyCoinCap = Math.min(WILDY_LUNDAIL_COIN_CAP, q.cnt(ID.coins) + bankCoins);
    await withdrawIds(q, [
        ...(wildyCoinCap > q.cnt(ID.coins) ? [{ id: ID.coins, amount: wildyCoinCap }] : []),
        { id: wildySlashWeapon, amount: 1 },
    ]);
    await withdrawFood(4);
    await closeBankChecked(q);
    if (wildySlashWeapon !== ID.knife && q.has(wildySlashWeapon)) await wear(wildySlashWeapon);

    // Log Lundail rune discrepancy BEFORE Mage Bank (Guide L217 omits Chaos + Fire/Air/Water/Earth runes for Fight Arena / Tree Gnome Village / Sweep 5)
    recordDiscrepancy(
        SWEEP,
        'Sweep 4 Mage Bank Lundail Missing Chaos & Elemental Tele/Bolt Runes (Guide L217)',
        'Guide L217 buys only 20x Cosmic + 35x Nature + 35x Law (3,519 gp) at Lundail without Chaos or Fire/Air/Water/Earth runes',
        'Lundail stocks Chaos (250) and Air/Fire/Water/Earth (200 each) per mage_arena.inv:10-19; buy Chaos + Fire/Air/Water/Earth runes here too so Fire Bolt (Fight Arena & Tree Gnome Village) and Sweep 5 Varrock/Falador Teleports are supplied',
        'bug',
        q.T(),
    );

    await q.walk('to ardy lever', [{ x: 2561, z: 3311, tol: 1 }]);
    await q.step('pull wildy lever in', () => q.opLoc(q.findLoc(l => /lever/i.test(l.name ?? '')) ?? { id: 1814, x: 2561, z: 3311 }, 1), () => z() >= 3900 || q.dialogOpen(), 12, 4);
    await q.converse([/don't show this message again/i, /yes i'm brave/i], () => z() >= 3900, 30);
    await closeDlg();
    await setPfMagic(true);

    // Keep inner exit (3158,3950) -> slash 1st web (3158,3951 -> 3158,3952) -> run across deep Wildy -> 2nd & 3rd webs -> Cellar ladder (3091,3957)
    await q.walk('to wildy web 1', [{ x: 3158, z: 3950, tol: 1 }]);
    await slashWebThrough('slash web 1 in', 3158, 3951, 3158, 3952, () => z() >= 3952, wildySlashWeapon);
    await q.walk('to wildy web 2', [{ x: 3129, z: 3957, tol: 2 }, { x: 3111, z: 3955, tol: 2 }, { x: 3096, z: 3957, tol: 1 }]);
    await slashWebThrough('slash web 2 in', 3095, 3957, 3094, 3957, () => x() <= 3094, wildySlashWeapon);
    await slashWebThrough('slash web 3 in', 3093, 3957, 3092, 3957, () => x() <= 3092, wildySlashWeapon);
    await q.climb('mage bank ladder down', () => q.locAt(3091, 3957) ?? { id: 2871, x: 3091, z: 3957 }, /climb-down/i, () => x() < 2600 && z() > 4600);
    await setPfMagic(false);

    // Lundail shop: buy Mage-Bank-exclusive/needed runes without hitting Fire/Air shop_delta=30 inflation
    const lundailList: Array<{ nameOrRe: string | RegExp; id: number; amount: number }> = [
        { nameOrRe: 'Cosmic rune', id: ID.cosmic, amount: 10 },
        { nameOrRe: 'Nature rune', id: ID.nature, amount: 10 },
        { nameOrRe: 'Law rune', id: ID.law, amount: 20 },
        { nameOrRe: 'Chaos rune', id: ID.chaos, amount: 40 },
        { nameOrRe: 'Water rune', id: ID.waterR, amount: 25 },
        { nameOrRe: 'Earth rune', id: ID.earth, amount: 15 },
        { nameOrRe: 'Fire rune', id: ID.fire, amount: 20 },
        { nameOrRe: 'Air rune', id: ID.air, amount: 20 },
    ];
    await buyShopResilient(q, /^lundail$/i, lundailList.map(r => ({
        nameOrRe: r.nameOrRe,
        id: r.id,
        wantTotal: q.cnt(r.id) + r.amount,
        stackable: true,
    })));

    await q.climb('mage bank ladder up', () => q.findLoc(l => /ladder/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => z() < 4200);
    await setPfMagic(true);
    await slashWebThrough('slash web 3 out', 3093, 3957, 3094, 3957, () => x() >= 3094, wildySlashWeapon);
    await slashWebThrough('slash web 2 out', 3095, 3957, 3096, 3957, () => x() >= 3096, wildySlashWeapon);
    await q.walk('to web 1 out', [{ x: 3111, z: 3955, tol: 2 }, { x: 3129, z: 3957, tol: 2 }, { x: 3158, z: 3952, tol: 1 }]);
    await slashWebThrough('slash web 1 out', 3158, 3951, 3158, 3950, () => z() <= 3950, wildySlashWeapon);
    await q.walk('to wildy lever out', [{ x: 3154, z: 3924, tol: 1 }]);
    await q.step('pull wildy lever out', () => q.opLoc(q.findLoc(l => /lever/i.test(l.name ?? '')) ?? { id: 1815, x: 3153, z: 3923 }, 1), () => z() < 3400, 12, 4);
    await setPfMagic(false);

    // =========================================================================
    // 11. [Step 7A] Waterfall Quest (83 Attack, 83 Strength, +1 QP)
    // =========================================================================
    await rechargeMonasteryAltar();
    // Unequip all worn items (including Bronze arrow/Shortbow/Bronze sword -> quest_waterfall.rs2:44-99 bans worn arrows/weapons in Glarial's tomb!)
    const wfEq = [...(q.st()?.equipment ?? [])];
    if (wfEq.length > 0) {
        await batchProcess5PerTick(q, wfEq, (eq: any) => q.s.direct({ type: 'useEquipmentItem', slot: eq.slot, optionIndex: 1, reason: 'SDK' }));
        await waitTicks(q.s, 1);
    }
    await q.walk('to ardy south bank wf', [{ x: 2655, z: 3283, tol: 2 }]);
    await openBankChecked(q);
    await depositAllExceptIds(q, new Set([ID.cake, ID.bread, 1901, ID.rope]));
    await withdrawIds(q, [
        { id: ID.rope, amount: 1 },
        { id: ID.air, amount: 6 },
        { id: ID.earth, amount: 6 },
        { id: ID.waterR, amount: 6 },
    ]);
    await withdrawFood(12);
    await closeBankChecked(q);

    const wfFoodId = [ID.bread, 1901, ID.cake].sort((a, b) => q.cnt(b) - q.cnt(a))[0]!;
    const wfHeal = wfFoodId === ID.cake ? 4 : 5;
    await q.walk('to almera', [{ x: 2522, z: 3494, tol: 2 }]);
    const wf = await runWaterfall({
        session: q.s,
        cap: 5000,
        exitFalls: true,
        keepAlive: true,
        protectMelee: true,
        food: { id: wfFoodId, heal: wfHeal, count: q.cnt(wfFoodId), eatAt: 6, crossAt: 9 },
    });
    if (wf.attackXp < 300_000) throw new Error(`Waterfall XP low: ${JSON.stringify(wf)}`);

    // =========================================================================
    // 12. [Step 7B] Barbarian Outpost (Barcrawl card + 4x Plank) -> Dwarf Cannon (pause pre-Nulodion)
    // =========================================================================
    await q.walk('to barb guard', [{ x: 2544, z: 3569, tol: 2 }]);
    await q.talk('barb guard start', /^barbarian guard$/i, [/i want to come through this gate/i, /looks can be deceiving/i], () => q.has(ID.barcrawlCard), { x: 2544, z: 3569 }, 60);
    // Pick 4x Plank near Barbarian Outpost (2552..2556,3574)
    await q.walk('to planks', [{ x: 2553, z: 3574, tol: 2 }]);
    for (let i = 0; i < 140 && q.cnt(ID.plank) < 4; i++) {
        await q.guard('pick planks');
        if (!(await pickupSafeGroundItem(q, s4Guard, [ID.plank], { maxDistance: 20, timeoutTicks: 8 }))) {
            await waitTicks(q.s, 4);
        }
    }

    // Bank Waterfall rewards (Diamond/Gold bar/Mithril seeds) + 4x Planks + Barcrawl card at East Ardougne North Bank (2615,3332) BEFORE Lawgof so 6 railings fit cleanly!
    recordDiscrepancy(
        SWEEP,
        'Sweep 4 Lawgof 6-Railing Free-Slot Check Post-Waterfall (Guide L219-221)',
        'Guide L219-221 walks directly from Waterfall + Barbarian Outpost (4x Planks) to Captain Lawgof without banking',
        'lawgof2.rs2:40 calls inv_add(inv, mcannonrailing1_obj, 6) without checking free space; carrying Waterfall loot (Diamond/Gold bar/Mithril seeds/Pebble/Urn/Rope/Runes) + 4x Planks + Food leaves < 6 free slots and drops railings. Bank at East Ardougne North Bank (2615,3332) keeping only 4x Food first',
        'bug',
        q.T(),
    );
    await q.walk('to ardy north bank pre cannon', [{ x: 2615, z: 3332, tol: 2 }]);
    await openBankChecked(q);
    await depositAllExceptIds(q, new Set([]));
    await withdrawFood(4);
    await closeBankChecked(q);

    // Dwarf Cannon up to Nulodion step (keep Cakes >= 4!)
    await q.walk('to lawgof', [{ x: 2571, z: 3463, tol: 2 }]);
    try {
        await runDwarfCannon({
            session: q.s,
            cap: 3000,
            from: 0,
            eatAt: 6,
            protectCaveMelee: true,
            travelToNulodion: async () => { throw new Error('PAUSE_NULODION'); },
        });
    } catch (err) {
        if (!String(err).includes('PAUSE_NULODION')) throw err;
    }
    }

    // =========================================================================
    // 13. [Step 8] Varrock Detour (Staff of fire + 250x Air) -> Barcrawl #1 Flying Horse -> Fight Arena -> Tree Gnome Village -> Castle Knight GP
    // =========================================================================
    recordDiscrepancy(
        SWEEP,
        'Sweep 4 Staff of fire + Aubury Air Detour for Fight Arena & Tree Gnome Village (Guide L217/L222)',
        'Guide L217/L222 clears Fight Arena + Tree Gnome Village on Lundail runes alone without Staff of fire or Aubury Air restock',
        'Fight Arena (Ogre/Scorpion/Bouncer) + Tree Gnome Village (Khazard Warlord) need ~60+ Fire Bolts (~240+ Fire, 180+ Air, 60+ Chaos), exceeding Lundail max Fire stock (200, shop_delta=30). With Laws/Airs from Lundail, Varrock Tele -> Zaff Staff of fire (1,500 gp) + Aubury 250x Air / 50x Fire (shop_delta=10) -> Ardougne/Camelot Tele gives unlimited Fire casts for both bosses and Sweep 5',
        'bug',
        q.T(),
    );

    const visitLundailRunes = async (targetAir: number, targetChaos: number) => {
        await q.walk('to ardy south bank lundail', [{ x: 2655, z: 3283, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([ID.coins, ID.air, ID.fire, ID.waterR, ID.chaos, ID.knife, ID.staffFire, ID.amuletAccuracy]));
        const bCoins2 = availBank(ID.coins);
        const wildyWeapon2 = SHARP_SLASH_WEAPONS.find(id => id !== ID.knife && availBank(id) > 0) ?? ID.knife;
        const wildyCoins2 = Math.min(WILDY_LUNDAIL_COIN_CAP, q.cnt(ID.coins) + bCoins2);
        await withdrawIds(q, [
            ...(wildyCoins2 > q.cnt(ID.coins) ? [{ id: ID.coins, amount: wildyCoins2 }] : []),
            { id: wildyWeapon2, amount: 1 },
        ]);
        await withdrawFood(4);
        await closeBankChecked(q);
        if (wildyWeapon2 !== ID.knife && q.has(wildyWeapon2)) await wear(wildyWeapon2);
        await eatTo(48);
        if (prayerPts() < 35) await rechargeMonasteryAltar();

        await q.walk('to ardy lever lundail', [{ x: 2561, z: 3311, tol: 1 }]);
        await q.step('pull wildy lever in lundail', () => q.opLoc(q.findLoc(l => /lever/i.test(l.name ?? '')) ?? { id: 1814, x: 2561, z: 3311 }, 1), () => z() >= 3900 || q.dialogOpen(), 12, 4);
        await q.converse([/don't show this message again/i, /yes i'm brave/i], () => z() >= 3900, 30);
        await closeDlg();
        await setPfMagic(true);
        await q.walk('to wildy web 1 lundail', [{ x: 3158, z: 3950, tol: 1 }]);
        await slashWebThrough('slash web 1 in lundail', 3158, 3951, 3158, 3952, () => z() >= 3952, wildyWeapon2);
        await q.walk('to wildy web 2 lundail', [{ x: 3129, z: 3957, tol: 2 }, { x: 3111, z: 3955, tol: 2 }, { x: 3096, z: 3957, tol: 1 }]);
        await slashWebThrough('slash web 2 in lundail', 3095, 3957, 3094, 3957, () => x() <= 3094, wildyWeapon2);
        await slashWebThrough('slash web 3 in lundail', 3093, 3957, 3092, 3957, () => x() <= 3092, wildyWeapon2);
        await q.climb('mage bank ladder down lundail', () => q.locAt(3091, 3957) ?? { id: 2871, x: 3091, z: 3957 }, /climb-down/i, () => x() < 2600 && z() > 4600);
        await setPfMagic(false);

        await buyShopResilient(q, /^lundail$/i, [
            ...(q.cnt(ID.air) < targetAir ? [{ nameOrRe: 'Air rune', id: ID.air, wantTotal: targetAir, stackable: true }] : []),
            ...((q.cnt(ID.chaos) + availBank(ID.chaos)) < targetChaos ? [{ nameOrRe: 'Chaos rune', id: ID.chaos, wantTotal: q.cnt(ID.chaos) + Math.max(0, targetChaos - (q.cnt(ID.chaos) + availBank(ID.chaos))), stackable: true }] : []),
        ]);

        await q.climb('mage bank ladder up lundail', () => q.findLoc(l => /ladder/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => z() < 4200);
        await setPfMagic(true);
        await slashWebThrough('slash web 3 out lundail', 3093, 3957, 3094, 3957, () => x() >= 3094, wildyWeapon2);
        await slashWebThrough('slash web 2 out lundail', 3095, 3957, 3096, 3957, () => x() >= 3096, wildyWeapon2);
        await q.walk('to web 1 out lundail', [{ x: 3111, z: 3955, tol: 2 }, { x: 3129, z: 3957, tol: 2 }, { x: 3158, z: 3952, tol: 1 }]);
        await slashWebThrough('slash web 1 out lundail', 3158, 3951, 3158, 3950, () => z() <= 3950, wildyWeapon2);
        await q.walk('to wildy lever out lundail', [{ x: 3154, z: 3924, tol: 1 }]);
        await q.step('pull wildy lever out lundail', () => q.opLoc(q.findLoc(l => /lever/i.test(l.name ?? '')) ?? { id: 1815, x: 3153, z: 3923 }, 1), () => z() < 3400, 12, 4);
        await setPfMagic(false);
    };

    const startedAfterFightArena = questStateOf(q, 'Fight Arena') === 'complete';
    const startedInArena = questStateOf(q, 'Fight Arena') === 'started'
        && ((x() >= 2581 && x() <= 2606 && z() >= 3151 && z() <= 3171) || (z() <= 3146 && x() >= 2586 && x() <= 2604));
    const alreadyAtVarrockDetour = !startedInArena && !startedAfterFightArena && skipToVarrockDetour && x() >= 3170 && z() >= 3360;
    if (!startedInArena && skipToVarrockDetour && x() >= 2900 && !alreadyAtVarrockDetour) {
        if (!q.near(3092, 3245, 5)) await q.walk('to draynor bank s4 resume', [{ x: 3092, z: 3245, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([ID.coins, ID.staffFire, ID.amuletAccuracy, ID.cake, ID.cake23, ID.cakeSlice, ID.bread, 1901]));
        const bCoinsDray = availBank(ID.coins);
        await withdrawIds(q, [
            ...(bCoinsDray > 0 ? [{ id: ID.coins, amount: q.cnt(ID.coins) + bCoinsDray }] : []),
            ...(availBank(ID.staffFire) > 0 && !q.has(ID.staffFire) && !worn(ID.staffFire) ? [{ id: ID.staffFire, amount: 1 }] : []),
            ...(availBank(ID.cake23) > 0 && !q.has(ID.cake23) ? [{ id: ID.cake23, amount: 1 }] : []),
        ]);
        await closeBankChecked(q);
        if (q.has(ID.staffFire)) await wear(ID.staffFire);
        if (q.has(ID.amuletAccuracy)) await wear(ID.amuletAccuracy);
        if (q.cnt(ID.coins) < 70) {
            await q.walk('to falador south guard ship gp', [{ x: 3006, z: 3330, tol: 4 }]);
            await fastThieveKnight(q, {
                targetGp: 70,
                knightArea: { x: 3006, z: 3330 },
                foodIds: [ID.cake, ID.cake23, ID.cakeSlice, ID.bread, 1901],
                npcRe: /^(guard|man|woman)$/i,
                eatAt: 10,
                onNeedFood: async () => false,
                maxTicks: 240,
            });
            if (q.cnt(ID.coins) < 60) throw new Error(`Failed to pickpocket 60 gp for ship (have ${q.cnt(ID.coins)})`);
        }
        const crossShipPlank = async (label: string) => {
            await q.waitTicks(1);
            if (lvl() === 1) {
                await q.climb(label, () => q.findLoc(l => /gangplank/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).length > 0 && l.distance <= 8), /cross|walk|disembark/i, () => lvl() === 0, 4);
            }
        };
        await q.walk('to port sarim sailor', [{ x: 3028, z: 3221, tol: 3 }]);
        await q.talk('sail to karamja', /^(seaman lorris|seaman thresnor|captain tobias)$/i, [/^yes please/i], () => q.near(2956, 3143, 8), { x: 3028, z: 3221 }, 60);
        await q.converse([], () => !q.dialogOpen(), 6);
        await crossShipPlank('musa gangplank');
        await q.walk('to brimhaven customs', [{ x: 2890, z: 3175, tol: 4 }, { x: 2820, z: 3190, tol: 4 }, { x: 2772, z: 3229, tol: 3 }]);
        await q.talk('sail to ardougne', /^customs officer$/i, [/can i journey on this ship/i, /search away/i, /^ok\.?$/i], () => q.near(2683, 3268, 8), { x: 2772, z: 3229 }, 60);
        await q.converse([], () => !q.dialogOpen(), 6);
        await crossShipPlank('ardy gangplank');
    }
    let skipToPostDetour = startedInArena || startedAfterFightArena;
    if (!startedInArena && !startedAfterFightArena && skipToVarrockDetour && x() < 2900) {
        await q.walk('to ardy bank post-detour check', [{ x: 2655, z: 3283, tol: 2 }]);
        await openBankChecked(q);
        const ownsStaff = q.has(ID.staffFire) || worn(ID.staffFire) || availBank(ID.staffFire) > 0;
        let hasCard = q.has(ID.barcrawlCard) || availBank(ID.barcrawlCard) > 0;
        const totalAir = q.cnt(ID.air) + availBank(ID.air);
        const totalChaos = q.cnt(ID.chaos) + availBank(ID.chaos);
        const totalCoins = q.cnt(ID.coins) + availBank(ID.coins);
        if (ownsStaff) {
            if (totalAir < 200 || totalChaos < 60) {
                if (totalCoins < 13500) {
                    await depositAllExceptIds(q, new Set([ID.coins, ID.staffFire, ID.amuletAccuracy, ID.cake, ID.cake23, ID.cakeSlice, ID.bread, 1901]));
                    const bc0 = availBank(ID.coins);
                    await withdrawIds(q, [
                        ...(bc0 > 0 ? [{ id: ID.coins, amount: q.cnt(ID.coins) + bc0 }] : []),
                        ...(availBank(ID.staffFire) > 0 && !q.has(ID.staffFire) && !worn(ID.staffFire) ? [{ id: ID.staffFire, amount: 1 }] : []),
                        ...(availBank(ID.amuletAccuracy) > 0 && !q.has(ID.amuletAccuracy) && !worn(ID.amuletAccuracy) ? [{ id: ID.amuletAccuracy, amount: 1 }] : []),
                    ]);
                    await withdrawFood(8);
                    await closeBankChecked(q);
                    if (q.has(ID.staffFire)) await wear(ID.staffFire);
                    if (q.has(ID.amuletAccuracy)) await wear(ID.amuletAccuracy);
                    await q.walk('to ardy knight rune fund', [{ x: 2582, z: 3297, tol: 3 }]);
                    await fastThieveKnight(q, {
                        targetGp: 13500,
                        knightArea: { x: 2582, z: 3297 },
                        foodIds: [ID.cake, ID.cake23, ID.cakeSlice, ID.bread, 1901],
                        eatAt: 25,
                        onNeedFood: async () => {
                            if (q.hp() <= 40 || q.cnt(ID.coins) >= 200) {
                                await q.walk('to bank restock rune fund', [{ x: 2655, z: 3283, tol: 2 }]);
                                await openBankChecked(q);
                                await withdrawFood(8);
                                await closeBankChecked(q).catch(() => {});
                                await q.walk('back to knight rune fund', [{ x: 2582, z: 3297, tol: 3 }]);
                            }
                        },
                        maxTicks: 3000,
                    });
                    if (q.cnt(ID.coins) < 13500) throw new Error(`Only pickpocketed ${q.cnt(ID.coins)}/13500 gp for Lundail`);
                } else {
                    await closeBankChecked(q);
                }
                await visitLundailRunes(200, 65);
                await q.walk('to ardy bank post lundail resume', [{ x: 2655, z: 3283, tol: 2 }]);
                await openBankChecked(q);
                hasCard = q.has(ID.barcrawlCard) || availBank(ID.barcrawlCard) > 0;
                await closeBankChecked(q);
            } else {
                await closeBankChecked(q);
            }
            if (!hasCard) {
                await q.walk('to barb outpost card recover', [{ x: 2544, z: 3569, tol: 2 }]);
                await q.talk('barb guard recover', /^barbarian guard$/i, [/i want to come through this gate/i, /looks can be deceiving/i], () => q.has(ID.barcrawlCard), { x: 2544, z: 3569 }, 60);
                await closeDlg();
            }
            skipToPostDetour = true;
        } else {
            await closeBankChecked(q);
        }
    }
    if (!skipToPostDetour) {
    if (!alreadyAtVarrockDetour) {
        await q.walk('to ardy bank varrock prep', [{ x: 2655, z: 3283, tol: 2 }]);
        await openBankChecked(q);
        await depositAllExceptIds(q, new Set([ID.coins]));
        const bankCoinsDetour = availBank(ID.coins);
        await withdrawIds(q, [
            ...(bankCoinsDetour > 0 ? [{ id: ID.coins, amount: q.cnt(ID.coins) + bankCoinsDetour }] : []),
            ...(availBank(ID.law) > 0 ? [{ id: ID.law, amount: Math.min(10, availBank(ID.law)) }] : []),
            ...(availBank(ID.air) > 0 ? [{ id: ID.air, amount: availBank(ID.air) }] : []),
            ...(availBank(ID.fire) > 0 ? [{ id: ID.fire, amount: availBank(ID.fire) }] : []),
            ...(availBank(ID.waterR) > 0 ? [{ id: ID.waterR, amount: availBank(ID.waterR) }] : []),
        ]);
        await closeBankChecked(q);
        await safeTeleWithStaff(q, 'varrock tele staff', 'magic:varrock_teleport', 3212, 3424);
    }

    const needFireStaffZaff = !q.has(ID.staffFire) && !worn(ID.staffFire);
    const needAirStaffZaff = !q.has(ID.staffAir) && !worn(ID.staffAir);
    if (needFireStaffZaff || needAirStaffZaff) {
        await q.walk('to zaff s4', [{ x: 3203, z: 3433, tol: 2 }]);
        await buyShopResilient(q, /^zaff$/i, [
            ...(needFireStaffZaff ? [{ nameOrRe: 'Staff of fire', id: ID.staffFire, wantTotal: 1, stackable: false }] : []),
            ...(needAirStaffZaff ? [{ nameOrRe: 'Staff of air', id: ID.staffAir, wantTotal: 1, stackable: false }] : []),
        ]);
        if (!q.has(ID.staffFire) && !worn(ID.staffFire)) throw new Error('Zaff Staff of fire purchase failed');
    }
    const hasAirStaffS4 = q.has(ID.staffAir) || worn(ID.staffAir);
    const airBudget = hasAirStaffS4 ? 0 : Math.max(0, Math.min(240, Math.floor((q.cnt(ID.coins) - 450) / 5)));
    if (!hasAirStaffS4 && airBudget < 120 && q.cnt(ID.air) < 160) throw new Error(`Insufficient gp at Aubury (${q.cnt(ID.coins)} gp) for Air runes`);
    const chaosBudget = Math.max(0, Math.min(55, Math.floor((q.cnt(ID.coins) - 350) / 19)));
    if ((!hasAirStaffS4 && q.cnt(ID.air) < 200) || chaosBudget >= 10) {
        await q.walk('to aubury s4', [{ x: 3253, z: 3397, tol: 1 }]);
        await q.openDoor('aubury door s4', 3253, 3398);
        await q.walk('to aubury int s4', [{ x: 3253, z: 3401, tol: 1 }]);
        await buyShopResilient(q, /^aubury$/i, [
            ...(!hasAirStaffS4 && q.cnt(ID.air) < 200 ? [{ nameOrRe: 'Air rune', id: ID.air, wantTotal: Math.min(240, q.cnt(ID.air) + airBudget), stackable: true }] : []),
            ...(chaosBudget >= 10 ? [{ nameOrRe: 'Chaos rune', id: ID.chaos, wantTotal: q.cnt(ID.chaos) + chaosBudget, stackable: true }] : []),
        ], { doorCoord: { x: 3253, z: 3398 } });
    }

    let returnedToArdy = false;
    if (!hasAirStaffS4 && q.cnt(ID.air) < 160) {
        await runecraftRunePack(q, { air: 200 - q.cnt(ID.air) }, { reopenBank: false }).catch(() => {});
    }
    if (!hasAirStaffS4 && q.cnt(ID.air) < 160) {
        recordDiscrepancy(
            SWEEP,
            'Aubury Shared-Server Air Rune Stock=0 Fallback to Mage Bank Lundail',
            'Guide/Sweep 4 buys 185-240x Air runes from Aubury',
            `Shared-server Aubury stock=0 left ${q.cnt(ID.air)}x Air runes; teleporting back to Ardougne -> Mage Bank Lundail (200 Air stock) for Fight Arena + Tree Gnome Village Air runes`,
            'bug',
            q.T(),
        );
        await q.walk('to varrock east bank s4 heal', [{ x: 3253, z: 3420, tol: 2 }]);
        await openBankChecked(q);
        await withdrawFood(4);
        await closeBankChecked(q);
        await eatTo(48);
        if (prayerPts() < 40) {
            await rechargePrayerOptimal(q, {
                minMissing: Math.max(1, skillLvl(q, 'Prayer') - 39),
                fallbackAltar: { id: 409, x: 3259, z: 3383, standX: 3259, standZ: 3382 },
            });
        }
        if (skillLvl(q, 'Magic') >= 51 && q.cnt(ID.law) >= 2 && q.cnt(ID.waterR) >= 2) {
            await safeTeleWithStaff(q, 'ardy tele lundail air', 'magic:ardougne_teleport', 2661, 3305);
        } else {
            await safeTeleWithStaff(q, 'cammy tele lundail air', 'magic:camelot_teleport', 2757, 3477);
        }
        await visitLundailRunes(220, 65);
        returnedToArdy = true;
    }

    if (!returnedToArdy) {
        if (skillLvl(q, 'Magic') >= 51 && q.cnt(ID.law) >= 2 && q.cnt(ID.waterR) >= 2) {
            await safeTeleWithStaff(q, 'ardy tele back', 'magic:ardougne_teleport', 2661, 3305);
        } else {
            await safeTeleWithStaff(q, 'cammy tele back', 'magic:camelot_teleport', 2757, 3477);
        }
    }
    }

    if (!startedInArena && !startedAfterFightArena) {
    await q.walk('to ardy bank post detour', [{ x: 2655, z: 3283, tol: 2 }]);
    await openBankChecked(q);
    await depositAllExceptIds(q, new Set([ID.barcrawlCard, ID.coins, ID.staffFire, ID.amuletAccuracy]));
    const totalCoinsPostDetour = q.cnt(ID.coins) + availBank(ID.coins);
    const coinsToTake = Math.min(200, totalCoinsPostDetour);
    await withdrawIds(q, [
        { id: ID.barcrawlCard, amount: 1 },
        ...(coinsToTake > 0 && q.cnt(ID.coins) < coinsToTake ? [{ id: ID.coins, amount: coinsToTake }] : []),
        ...(availBank(ID.amuletAccuracy) > 0 && !q.has(ID.amuletAccuracy) && !worn(ID.amuletAccuracy) ? [{ id: ID.amuletAccuracy, amount: 1 }] : []),
        ...(availBank(ID.staffFire) > 0 && !q.has(ID.staffFire) && !worn(ID.staffFire) ? [{ id: ID.staffFire, amount: 1 }] : []),
        ...(availBank(ID.air) > 0 ? [{ id: ID.air, amount: q.cnt(ID.air) + availBank(ID.air) }] : []),
        ...(availBank(ID.fire) > 0 ? [{ id: ID.fire, amount: q.cnt(ID.fire) + availBank(ID.fire) }] : []),
        ...(availBank(ID.earth) > 0 ? [{ id: ID.earth, amount: q.cnt(ID.earth) + availBank(ID.earth) }] : []),
        ...(availBank(ID.waterR) > 0 ? [{ id: ID.waterR, amount: q.cnt(ID.waterR) + availBank(ID.waterR) }] : []),
        ...(availBank(ID.chaos) > 0 ? [{ id: ID.chaos, amount: q.cnt(ID.chaos) + availBank(ID.chaos) }] : []),
        ...(availBank(ID.mind) > 0 ? [{ id: ID.mind, amount: q.cnt(ID.mind) + availBank(ID.mind) }] : []),
    ]);
    await withdrawFood(10);
    await closeBankChecked(q);
    await eatTo(46);
    if (foodCountTotal() < 6) {
        if (!q.near(2655, 3283, 4)) await q.walk('to ardy south bank refill 1', [{ x: 2655, z: 3283, tol: 2 }]);
        await openBankChecked(q);
        await withdrawFood(6);
        await closeBankChecked(q);
    }
    if (q.cnt(ID.coins) < 20) throw new Error(`Insufficient gp (${q.cnt(ID.coins)}) post detour for Barcrawl + Fight Arena`);
    if (q.has(ID.staffFire)) await wear(ID.staffFire);
    if (q.has(ID.amuletAccuracy)) await wear(ID.amuletAccuracy);

    // Stamp Flying Horse #1/10 (use barcrawl_card directly on bartender -> @flyinghorse_barcrawl skips menu; wait through 9t of p_delay!)
    await q.walk('to flying horse barcrawl', [{ x: 2577, z: 3320, tol: 0 }]);
    await q.openDoor('flying horse door bc', 2576, 3320);
    await q.walk('inside flying horse bc', [{ x: 2575, z: 3320, tol: 1 }]);
    const sign0 = q.msgCount(/sign(s|ing)? (your|2) (barcrawl )?cards?|scrawls his signature/i);
    const nih0 = q.msgCount(/nothing interesting happens/i);
    await q.step('use barcrawl flying horse', () => {
        const bt = q.npc(/^bartender$/i);
        return bt ? q.useOnNpc(ID.barcrawlCard, bt) : q.waitTicks(1);
    }, () => q.dialogOpen() || q.msgCount(/sign(s|ing)? (your|2) (barcrawl )?cards?|scrawls his signature/i) > sign0 || q.msgCount(/nothing interesting happens/i) > nih0, 10, 4);
    await q.converse([], () => q.msgCount(/sign(s|ing)? (your|2) (barcrawl )?cards?|scrawls his signature/i) > sign0 || q.msgCount(/nothing interesting happens/i) > nih0, 35);
    if (q.msgCount(/sign(s|ing)? (your|2) (barcrawl )?cards?|scrawls his signature/i) === sign0 && q.msgCount(/nothing interesting happens/i) === nih0) {
        throw new Error('Flying Horse barcrawl not signed');
    }
    await closeDlg();
    await q.openDoor('flying horse door bc out', 2576, 3320).catch(() => {});

    // Eat back up after Heart Stopper (-25% HP) so Bouncer maxHit=19 HP_FLOOR never fires!
    await eatTo(46);
    }

    // Recharge Prayer at Monastery -> Fight Arena (+2 QP, 92 Attack, 64 Thieving)
    if (questStateOf(q, 'Fight Arena') !== 'complete') {
        if (!startedInArena) await rechargeMonasteryAltar();
        if (q.has(ID.staffFire)) await wear(ID.staffFire);
        if (q.has(ID.amuletAccuracy)) await wear(ID.amuletAccuracy);
        if (questStateOf(q, 'Fight Arena') === 'started') {
            const FA_CHEST = { x: 2613, z: 3189 };
            const FA_DOOR_N = { x: 2617, z: 3171 };
            const FA_ARENA_DOOR = { x: 2606, z: 3152 };
            const FA_HELM = 74;
            const FA_ARMOUR = 75;
            const inArena = () => x() >= 2581 && x() <= 2606 && z() >= 3151 && z() <= 3171;
            const inCells = () => z() <= 3146 && x() >= 2586 && x() <= 2604;
            const ownsFa = (id: number) => q.has(id) || worn(id);

            if (!(ownsFa(FA_HELM) && ownsFa(FA_ARMOUR))) {
                await q.walk('fa resume chest', [{ x: FA_CHEST.x, z: FA_CHEST.z + 1, tol: 0 }]);
                await q.step('fa resume chest search', async () => {
                    const c = q.findLoc(l => l.x === FA_CHEST.x && l.z === FA_CHEST.z && /chest/i.test(l.name ?? ''));
                    if (!c) return q.waitTicks(1);
                    await q.opLoc(c, q.opIndex(c, /search|open/i));
                    await waitTicks(q.s, 2);
                    await q.converse([], () => !q.dialogOpen(), 6);
                }, () => ownsFa(FA_HELM) && ownsFa(FA_ARMOUR), 12, 5);
            }
            if (q.has(FA_HELM)) await wear(FA_HELM);
            if (q.has(FA_ARMOUR)) await wear(FA_ARMOUR);

            if (!inArena() && !inCells() && z() > FA_DOOR_N.z) {
                await q.walk('fa resume north door', [{ x: FA_DOOR_N.x, z: FA_DOOR_N.z + 1, tol: 0 }]);
                await q.step('fa resume north door open', () => {
                    const d = q.locAt(FA_DOOR_N.x, FA_DOOR_N.z) ?? { id: 78, ...FA_DOOR_N };
                    return q.opLoc(d, q.opIndex(d, /^open$/i));
                }, () => inArena() || (z() <= FA_DOOR_N.z && x() >= 2610) || q.dialogOpen(), 12, 4);
                await q.converse([], () => inArena() || (z() <= FA_DOOR_N.z && x() >= 2610), 25);
            }
            try {
                if (!inArena() && !inCells()) {
                    if (z() > 3151) await q.dash('fa resume corridor south', 2617, 3151, 0, 30);
                    await q.openDoor('fa resume door 2613,3150', 2613, 3150);
                    await q.dash('fa resume to arena door out', 2607, 3151, 0, 30);
                    await setPfm(true);
                    await q.step('fa resume arena door in', () => {
                        const d = q.locAt(FA_ARENA_DOOR.x, FA_ARENA_DOOR.z) ?? { id: 79, ...FA_ARENA_DOOR };
                        return q.opLoc(d, q.opIndex(d, /^open$/i));
                    }, () => inArena() || inCells() || q.dialogOpen(), 12, 4);
                    await q.converse([], () => inArena() || inCells(), 25);
                }
                if (inArena()) {
                    await setPfm(true);
                    const bouncerOut = () => (q.st()?.nearbyNpcs ?? []).find((n: any) => /^bouncer$/i.test(n.name ?? '') && (n.tileX ?? n.x) <= 2605);
                    if (!bouncerOut()) {
                        await q.walk('fa resume trigger bouncer', [{ x: 2605, z: 3153, tol: 1 }]);
                        const d = q.locAt(FA_ARENA_DOOR.x, FA_ARENA_DOOR.z) ?? { id: 79, ...FA_ARENA_DOOR };
                        await q.opLoc(d, q.opIndex(d, /^open$/i));
                        await q.waitUntil(() => q.dialogOpen() || !!bouncerOut(), 10);
                        await q.converse([], () => !!bouncerOut() || !q.dialogOpen(), 30);
                        await q.waitUntil(() => !!bouncerOut(), 15);
                    }
                    let lastCast = -99, seenBouncer = !!bouncerOut(), gone = 0;
                    for (let t = 0; t < 300; t++) {
                        await q.guard('fa resume bouncer');
                        if (q.sawText(/at least have the pleasure of killing you/i)) break;
                        if (q.dialogOpen()) { const d: any = q.s.sdk.getDialog(); if (!d.isWaiting) void q.s.sdk.sendClickDialog(0); }
                        if (!pfmOn() && prayerPts() > 0) await setPfm(true);
                        if (q.hp() <= 30) {
                            const ed = q.inv().find((x: any) => x.id === ID.bread || x.id === 1901 || x.id === ID.cake || x.id === ID.cake23 || x.id === ID.cakeSlice);
                            if (ed) { await q.s.direct({ type: 'useInventoryItem', slot: ed.slot, optionIndex: 1, reason: 'SDK' }); await waitTicks(q.s, 3); continue; }
                        }
                        const b = bouncerOut();
                        if (b) {
                            seenBouncer = true;
                            gone = 0;
                            if (q.T() - lastCast >= 5) {
                                const castOk = await castCombatSpell(b.index);
                                if (!castOk) await q.s.direct({ type: 'interactNpc', npcIndex: b.index, optionIndex: q.opIndex(b, /attack/i) || 2, reason: 'SDK' });
                                lastCast = q.T();
                            }
                        } else if (seenBouncer && ++gone >= 10) {
                            break;
                        }
                        await waitTicks(q.s, 1);
                    }
                    await q.converse([], () => q.sawText(/at least have the pleasure of killing you/i) && !q.dialogOpen(), 40);
                }
            } finally {
                await setPfm(false).catch(() => {});
            }
            process.env.ARENA_FROM = '12';
            try {
                await runQuestArena({ session: q.s, cap: 2500, burst: true });
            } finally {
                delete process.env.ARENA_FROM;
            }
        } else {
            await q.walk('to lady servil', [{ x: 2565, z: 3199, tol: 2 }]);
            await runQuestArena({ session: q.s, cap: 2500, burst: true });
        }
    }

    // Magic Guild (if >=66 Magic, resilient to Air stock=0) -> Monastery Altar -> Tree Gnome Village (+2 QP, 98+ Attack, Spirit Trees!)
    if (questStateOf(q, 'Tree Gnome Village') !== 'complete') {
        const inMagicGuildHere = () => x() >= 2585 && x() <= 2596 && z() >= 3082 && z() <= 3093;
        const buyMagicGuildStock = async () => {
            await buyShopResilient(q, /^magic store owner$/i, [
                { nameOrRe: 'Staff of air', id: ID.staffAir, wantTotal: 1, stackable: false },
            ]);
            const hasAirStaffNow = worn(ID.staffAir) || q.has(ID.staffAir);
            const hasFireStaffNow = worn(ID.staffFire) || q.has(ID.staffFire);
            await buyShopResilient(q, /^magic store owner$/i, [
                { nameOrRe: 'Fire rune', id: ID.fire, wantTotal: hasFireStaffNow ? 60 : (hasAirStaffNow ? 260 : 60), stackable: true },
                { nameOrRe: 'Water rune', id: ID.waterR, wantTotal: 60, stackable: true },
                { nameOrRe: 'Earth rune', id: ID.earth, wantTotal: 30, stackable: true },
                { nameOrRe: 'Death rune', id: ID.death, wantTotal: 45, stackable: true },
                ...(!hasAirStaffNow ? [{ nameOrRe: 'Air rune', id: ID.air, wantTotal: 120, stackable: true }] : []),
            ]);

            const canMagicPostBuy =
                ((worn(ID.staffAir) || q.has(ID.staffAir)) && q.cnt(ID.fire) >= 200 && q.cnt(ID.death) >= 30) ||
                ((worn(ID.staffFire) || q.has(ID.staffFire)) && q.cnt(ID.air) >= 160 && q.cnt(ID.death) >= 30);
            if (!canMagicPostBuy && q.cnt(ID.coins) >= 7000) {
                await buyShopResilient(q, /^magic store owner$/i, [
                    { nameOrRe: 'Battlestaff', id: ID.battlestaff, wantTotal: 1, stackable: false },
                ]);
            }
        };
        const exitMagicGuild = async () => {
            if (lvl() === 1) {
                await q.walk('to magic guild stairs down', [{ x: 2590, z: 3089, tol: 2 }]);
                await q.climb('magic guild stairs down', () => q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))), /climb-down/i, () => lvl() === 0);
            }
            if (x() >= 2585) {
                await q.walk('to magic guild door out', [{ x: 2585, z: 3088, tol: 1 }]);
                await q.step('open magic guild door out', () => {
                    const d = q.findLoc(l => /door/i.test(l.name ?? '') && l.x === 2584 && (l.z === 3087 || l.z === 3088));
                    return d ? q.opLoc(d, q.opIndex(d, /open/i)) : q.waitTicks(1);
                }, () => x() <= 2584, 10, 4);
            }
            if (x() === 2584 && (z() === 3087 || z() === 3088)) {
                await q.walk('step clear of magic guild door', [{ x: 2582, z: 3088, tol: 1 }]);
            }
        };

        if (x() === 2584 && (z() === 3087 || z() === 3088)) {
            await q.walk('step clear of magic guild door resume', [{ x: 2582, z: 3088, tol: 1 }]);
        }
        if (inMagicGuildHere()) {
            if (lvl() === 0) {
                await q.walk('to magic guild stairs up resume', [{ x: 2590, z: 3089, tol: 2 }]);
                await q.climb('magic guild stairs up resume', () => q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => lvl() === 1);
            }
            await q.walk('to magic store owner resume', [{ x: 2595, z: 3087, tol: 2 }]);
            await buyMagicGuildStock();
            await exitMagicGuild();
            await q.walk('to ardy south bank post magic guild resume', [{ x: 2655, z: 3283, tol: 2 }]);
            await openBankChecked(q);
        } else {
            await q.walk('to ardy south bank tree logs', [{ x: 2655, z: 3283, tol: 2 }]);
            await openBankChecked(q);
            const totalAirPre = q.cnt(ID.air) + availBank(ID.air);
            const totalDeathPre = q.cnt(ID.death) + availBank(ID.death);
            const totalFirePre = q.cnt(ID.fire) + availBank(ID.fire);
            const totalWaterPre = q.cnt(ID.waterR) + availBank(ID.waterR);
            const totalEarthPre = q.cnt(ID.earth) + availBank(ID.earth);
            const totalChaosPre = q.cnt(ID.chaos) + availBank(ID.chaos);
            const totalCoinsPre = q.cnt(ID.coins) + availBank(ID.coins);
            const hasAirStaffPre = worn(ID.staffAir) || q.has(ID.staffAir) || availBank(ID.staffAir) > 0;
            const hasFireStaffPre = worn(ID.staffFire) || q.has(ID.staffFire) || availBank(ID.staffFire) > 0;
            const hasBattlestaffPre = worn(ID.battlestaff) || q.has(ID.battlestaff) || availBank(ID.battlestaff) > 0;
            const needMgVisit =
                skillLvl(q, 'Magic') >= 66 &&
                !(hasAirStaffPre && hasBattlestaffPre) &&
                (totalDeathPre < 35 ||
                    totalWaterPre < 40 ||
                    totalEarthPre < 20 ||
                    (hasAirStaffPre ? totalFirePre < 240 : (!hasFireStaffPre || totalFirePre < 60 || totalAirPre < 200)));
            if (needMgVisit) {
                if (totalCoinsPre < 16000) {
                    await depositAllExceptIds(q, new Set([ID.coins, ID.staffFire, ID.staffAir, ID.amuletAccuracy, ID.air, ID.fire, ID.death, ID.chaos, ID.cake, ID.cake23, ID.cakeSlice, ID.bread, 1901]));
                    const bcM = availBank(ID.coins);
                    await withdrawIds(q, [
                        ...(bcM > 0 ? [{ id: ID.coins, amount: q.cnt(ID.coins) + bcM }] : []),
                        ...(availBank(ID.staffFire) > 0 && !q.has(ID.staffFire) && !worn(ID.staffFire) ? [{ id: ID.staffFire, amount: 1 }] : []),
                        ...(availBank(ID.amuletAccuracy) > 0 && !q.has(ID.amuletAccuracy) && !worn(ID.amuletAccuracy) ? [{ id: ID.amuletAccuracy, amount: 1 }] : []),
                    ]);
                    await withdrawFood(8);
                    await closeBankChecked(q);
                    if (q.has(ID.staffFire)) await wear(ID.staffFire);
                    if (q.has(ID.amuletAccuracy)) await wear(ID.amuletAccuracy);
                    await q.walk('to ardy knight magic guild fund', [{ x: 2582, z: 3297, tol: 3 }]);
                    await fastThieveKnight(q, {
                        targetGp: 16500,
                        knightArea: { x: 2582, z: 3297 },
                        foodIds: [ID.cake, ID.cake23, ID.cakeSlice, ID.bread, 1901],
                        eatAt: 25,
                        onNeedFood: async () => {
                            if (q.hp() <= 40 || q.cnt(ID.coins) >= 200) {
                                await q.walk('to bank restock mg', [{ x: 2655, z: 3283, tol: 2 }]);
                                await openBankChecked(q);
                                await withdrawFood(8);
                                await closeBankChecked(q).catch(() => {});
                                await q.walk('back to knight mg', [{ x: 2582, z: 3297, tol: 3 }]);
                            }
                        },
                        maxTicks: 3000,
                    });
                    if (q.cnt(ID.coins) < 16000) throw new Error(`Only pickpocketed ${q.cnt(ID.coins)}/16000 gp for Magic Guild`);
                    await q.walk('to ardy bank pre magic guild', [{ x: 2655, z: 3283, tol: 2 }]);
                    await openBankChecked(q);
                } else {
                    const bcM = availBank(ID.coins);
                    if (bcM > 0) await withdrawIds(q, [{ id: ID.coins, amount: q.cnt(ID.coins) + bcM }]);
                }
                await depositAllExceptIds(q, new Set([ID.coins, ID.staffFire, ID.staffAir, ID.amuletAccuracy, ID.air, ID.death, ID.fire, ID.waterR, ID.earth, ID.cake, ID.cake23, ID.cakeSlice, ID.bread, 1901]));
                await closeBankChecked(q);
                if (q.has(ID.staffFire)) await wear(ID.staffFire);
                if (q.has(ID.amuletAccuracy)) await wear(ID.amuletAccuracy);

                await q.walk('to yanille magic guild', [{ x: 2583, z: 3088, tol: 1 }]);
                await q.step('open magic guild door in', () => {
                    const d = q.findLoc(l => /door/i.test(l.name ?? '') && l.x === 2584 && (l.z === 3087 || l.z === 3088));
                    return d ? q.opLoc(d, q.opIndex(d, /open/i)) : q.waitTicks(1);
                }, () => x() >= 2585, 10, 4);
                await q.walk('to magic guild stairs up', [{ x: 2590, z: 3089, tol: 2 }]);
                await q.climb('magic guild stairs up', () => q.findLoc(l => /stair/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => lvl() === 1);
                await q.walk('to magic store owner', [{ x: 2595, z: 3087, tol: 2 }]);
                await buyMagicGuildStock();
                await exitMagicGuild();
                await q.walk('to ardy south bank post magic guild', [{ x: 2655, z: 3283, tol: 2 }]);
                await openBankChecked(q);
            } else if (skillLvl(q, 'Magic') < 66 && (totalChaosPre < 25 || (!hasAirStaffPre && totalAirPre < 80))) {
                await closeBankChecked(q);
                await visitLundailRunes(160, 40);
                await q.walk('to ardy south bank tree logs post lundail', [{ x: 2655, z: 3283, tol: 2 }]);
                await openBankChecked(q);
            }
        }
        await withdrawIds(q, [
            ...(availBank(ID.staffAir) > 0 && !q.has(ID.staffAir) && !worn(ID.staffAir) ? [{ id: ID.staffAir, amount: 1 }] : []),
            ...(availBank(ID.staffFire) > 0 && !q.has(ID.staffFire) && !worn(ID.staffFire) ? [{ id: ID.staffFire, amount: 1 }] : []),
            ...(availBank(ID.battlestaff) > 0 && !q.has(ID.battlestaff) && !worn(ID.battlestaff) ? [{ id: ID.battlestaff, amount: 1 }] : []),
            ...(availBank(ID.amuletAccuracy) > 0 && !q.has(ID.amuletAccuracy) && !worn(ID.amuletAccuracy) ? [{ id: ID.amuletAccuracy, amount: 1 }] : []),
            ...(availBank(ID.air) > 0 ? [{ id: ID.air, amount: q.cnt(ID.air) + availBank(ID.air) }] : []),
            ...(availBank(ID.fire) > 0 ? [{ id: ID.fire, amount: q.cnt(ID.fire) + availBank(ID.fire) }] : []),
            ...(availBank(ID.death) > 0 ? [{ id: ID.death, amount: q.cnt(ID.death) + availBank(ID.death) }] : []),
            ...(availBank(ID.chaos) > 0 ? [{ id: ID.chaos, amount: q.cnt(ID.chaos) + availBank(ID.chaos) }] : []),
        ]);
        const s4Coins = q.st()?.bank?.items?.find((b: any) => b.id === ID.coins)?.count ?? 0;
        if (s4Coins > 0) await withdrawIds(q, [{ id: ID.coins, amount: q.cnt(ID.coins) + s4Coins }]);

        const killWarlordMeleeAndFinish = async () => {
            if (!q.near(2504, 3226, 20)) await q.walk('to battlefield melee', [{ x: 2504, z: 3226, tol: 3 }]);
            await setPfm(true);
            try {
                for (const [hx, hz] of [[2492, 3254], [2483, 3263]] as const) {
                    await q.dash(`battlefield melee ${hx},${hz}`, hx, hz, 2, 30);
                }
                await q.dash('to warlord melee', 2458, 3296, 2, 30);
                for (let t = 0; t < 400 && !q.has(588); t++) {
                    await q.guard('warlord melee');
                    if (q.dialogOpen()) { const d: any = q.s.sdk.getDialog(); if (!d.isWaiting) void q.s.sdk.sendClickDialog(0); }
                    if (!pfmOn() && prayerPts() > 0) await setPfm(true);
                    if (q.hp() <= 35) {
                        const ed = q.inv().find((x: any) => x.id === ID.bread || x.id === 1901 || x.id === ID.cake || x.id === ID.cake23 || x.id === ID.cakeSlice);
                        if (ed) { await q.s.direct({ type: 'useInventoryItem', slot: ed.slot, optionIndex: 1, reason: 'SDK' }); await waitTicks(q.s, 3); continue; }
                    }
                    const n = q.npc(/^khazard warlord$/i);
                    if (n && !q.dialogOpen() && t % 4 === 0) {
                        const op = n.optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2;
                        await q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: op, reason: 'SDK' });
                    }
                    await waitTicks(q.s, 1);
                }
                if (!q.has(588)) throw new Error('Melee Khazard Warlord failed to obtain Orbs of protection (588)');
                await closeDlg();
                for (const [hx, hz] of [[2483, 3263], [2492, 3254]] as const) {
                    await q.dash(`back melee ${hx},${hz}`, hx, hz, 2, 30);
                }
                await q.dash('back melee 2496,3239', 2496, 3239, 2, 20);
                await q.dash('back melee battlefield edge', 2504, 3226, 3, 20);
            } finally {
                await setPfm(false).catch(() => {});
            }
            process.env.TREE_FROM = '8';
            try {
                await runQuestTree({ session: q.s, cap: 3000, burst: true, food: [ID.cake, ID.cake23, ID.cakeSlice, ID.bread, 1901], eatAt: 6, keepAlive: true });
            } finally {
                delete process.env.TREE_FROM;
            }
        };

        const prepareWarlordGear = async () => {
            const hasAirStaff = worn(ID.staffAir) || q.has(ID.staffAir);
            const hasFireStaff = worn(ID.staffFire) || q.has(ID.staffFire);
            const canAirStaffMagic = hasAirStaff && q.cnt(ID.fire) >= 200 && (q.cnt(ID.death) >= 30 || q.cnt(ID.chaos) >= 40);
            const canFireStaffMagic = hasFireStaff && q.cnt(ID.air) >= 160 && (q.cnt(ID.death) >= 30 || q.cnt(ID.chaos) >= 40);
            if (canAirStaffMagic && q.has(ID.staffAir)) await wear(ID.staffAir);
            else if (canFireStaffMagic && q.has(ID.staffFire)) await wear(ID.staffFire);
            else if (q.has(ID.battlestaff)) await wear(ID.battlestaff);
            else if (q.has(ID.staffFire)) await wear(ID.staffFire);
            if (q.has(ID.amuletAccuracy)) await wear(ID.amuletAccuracy);
            return canAirStaffMagic || canFireStaffMagic;
        };

        if (questStateOf(q, 'Tree Gnome Village') === 'started') {
            await depositAllExceptIds(q, new Set([ID.coins, ID.staffAir, ID.staffFire, ID.battlestaff, ID.amuletAccuracy, ID.air, ID.fire, ID.death, ID.chaos, ID.cake, ID.cake23, ID.cakeSlice, ID.bread, 1901]));
            await withdrawFood(15);
            await closeBankChecked(q);
            const magicReady = await prepareWarlordGear();
            await eatTo(50);
            if (foodCountTotal() < 12) {
                if (!q.near(2655, 3283, 4)) await q.walk('to ardy south bank refill warlord', [{ x: 2655, z: 3283, tol: 2 }]);
                await openBankChecked(q);
                await withdrawFood(14);
                await closeBankChecked(q);
            }
            await rechargeMonasteryAltar();
            if (prayerPts() < skillLvl(q, 'Prayer') || foodCountTotal() < 12) {
                throw new Error(`Pre-Warlord check failed: pray=${prayerPts()}/${skillLvl(q, 'Prayer')} food=${foodCountTotal()}`);
            }
            if (magicReady) {
                process.env.TREE_FROM = '7';
                try {
                    await runQuestTree({ session: q.s, cap: 3000, burst: true, food: [ID.cake, ID.cake23, ID.cakeSlice, ID.bread, 1901], eatAt: 6, keepAlive: true });
                } finally {
                    delete process.env.TREE_FROM;
                }
            } else {
                await killWarlordMeleeAndFinish();
            }
        } else {
            await withdrawIds(q, [{ id: ID.axe, amount: 1 }]);
            await withdrawFood(5);
            await closeBankChecked(q);
            await eatTo(45);
            await q.walk('chop 6 logs edge', [{ x: 2628, z: 3255, tol: 3 }]);
            for (let i = 0; i < 60 && q.cnt(ID.logs) < 6; i++) {
                await q.guard('chop 6 logs');
                const tr = q.findLoc(l => /^tree$/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /chop/i.test(o.text)));
                if (tr) { const l0 = q.cnt(ID.logs); await q.opLoc(tr, q.opIndex(tr, /chop/i)); await q.waitUntil(() => q.cnt(ID.logs) > l0, 12); }
                else await waitTicks(q.s, 2);
            }
            // Bank Bronze axe + unused runes & load 15 foods for Khazard Warlord (HP >= 48)
            await q.walk('to ardy south bank post chop', [{ x: 2655, z: 3283, tol: 2 }]);
            await openBankChecked(q);
            await depositAllExceptIds(q, new Set([ID.coins, ID.logs, ID.staffAir, ID.staffFire, ID.battlestaff, ID.amuletAccuracy, ID.air, ID.fire, ID.death, ID.chaos, ID.cake, ID.bread, 1901]));
            await withdrawFood(15);
            await closeBankChecked(q);
            const magicReady = await prepareWarlordGear();
            await eatTo(48);
            if (foodCountTotal() < 12) {
                if (!q.near(2655, 3283, 4)) await q.walk('to ardy south bank refill 2', [{ x: 2655, z: 3283, tol: 2 }]);
                await openBankChecked(q);
                await withdrawFood(14);
                await closeBankChecked(q);
            }
            await rechargeMonasteryAltar();
            if (prayerPts() < skillLvl(q, 'Prayer') || foodCountTotal() < 12) {
                throw new Error(`Pre-TGV check failed: pray=${prayerPts()}/${skillLvl(q, 'Prayer')} food=${foodCountTotal()}`);
            }
            const stopMazeFlick = await startPfmFlick();
            try {
                await q.walk('to maze entrance', [{ x: 2545, z: 3195, tol: 2 }, { x: 2502, z: 3191, tol: 1 }]);
            } finally {
                await stopMazeFlick();
            }
            await mazeWalkWaypoints(q.s, [{ x: 2533, z: 3156, tol: 2 }, { x: 2515, z: 3160, tol: 0 }], 240, () => false, 'maze entry to loose railing');
            await q.step('tree squeeze in', () => {
                const r = q.findLoc(l => l.id === 2186 || /loose railing/i.test(l.name ?? ''));
                return r ? q.opLoc(r, q.opIndex(r, /squeeze/i)) : q.waitTicks(1);
            }, () => z() >= 3161, 8, 4);
            await q.walk('to king bolren', [{ x: 2529, z: 3165, tol: 2 }, { x: 2542, z: 3171, tol: 0 }]);
            try {
                await runQuestTree({ session: q.s, cap: 3000, burst: true, food: [ID.cake, ID.cake23, ID.cakeSlice, ID.bread, 1901], eatAt: 6, keepAlive: true });
            } catch (e) {
                if (!magicReady || /out of runes/i.test(String(e))) {
                    await killWarlordMeleeAndFinish();
                } else {
                    throw e;
                }
            }
        }
        await closeDlg();
        await q.s.direct({ type: 'closeModal', reason: 'SDK' });

        // Exit Tree Gnome Village cleanly via Spirit Tree -> Battlefield of Khazard (2555,3259) right south of Ardougne!
        await q.step('spirit tree out', () => {
            const st = q.findLoc(l => /spirit tree/i.test(l.name ?? '') && l.distance <= 12);
            return st ? q.opLoc(st, q.opIndex(st, /talk|travel/i)) : q.waitTicks(1);
        }, () => q.dialogOpen() || z() >= 3240, 12, 4);
        await q.converse([/where can i go/i, /battlefield of khazard/i], () => z() >= 3240 && !q.dialogOpen(), 35);
        await closeDlg();
    }

    // Castle Knight pickpocketing to 25,000+ gp total bank+inv!
    await q.walk('to ardy castle knight', [{ x: 2582, z: 3297, tol: 3 }]);
    await fastThieveKnight(q, {
        targetGp: 25000,
        knightArea: { x: 2582, z: 3297 },
        foodIds: [ID.cake, ID.cake23, ID.cakeSlice, ID.bread, 1901],
        eatAt: 25,
        onNeedFood: async () => {
            if (q.hp() <= 40 || q.cnt(ID.coins) >= 200) {
                if (q.cnt(ID.coins) >= 60) {
                    await q.walk('to baker restock cakes', [{ x: 2654, z: 3311, tol: 2 }]);
                    await buyShopResilient(q, /^baker$/i, [
                        { nameOrRe: 'Cake', id: ID.cake, wantTotal: q.cnt(ID.cake) + 4, stackable: false },
                        { nameOrRe: 'Bread', id: ID.bread, wantTotal: q.cnt(ID.bread) + 4, stackable: false },
                    ]);
                } else {
                    await q.walk('to bank restock cakes', [{ x: 2655, z: 3283, tol: 2 }]);
                    await openBankChecked(q);
                    await withdrawFood(8);
                    await closeBankChecked(q).catch(() => {});
                }
                await q.walk('back to castle knight', [{ x: 2582, z: 3297, tol: 3 }]);
            }
        },
        maxTicks: 4000,
    });
    if (q.cnt(ID.coins) < 25000) throw new Error(`Only pickpocketed ${q.cnt(ID.coins)}/25000 gp`);

    // Finish Sweep 4 parked neatly at East Ardougne South Bank with clean inventory!
    await q.walk('to ardy south bank end s4', [{ x: 2655, z: 3283, tol: 2 }]);
    await openBankChecked(q);
    await depositAllExceptIds(q, new Set([ID.coins, ID.gnomeAmulet, ID.staffAir, ID.staffFire, ID.air, ID.fire, ID.waterR, ID.earth, ID.law, ID.nature, ID.chaos, ID.death, ID.cosmic]));
    await closeBankChecked(q);

    logCheckpoint(q, SWEEP, tracker, {
        expectedQp: 34,
        expectedCompleted: [
            "Cook's Assistant", 'Sheep Shearer', 'The Restless Ghost',
            'Rune Mysteries Quest', 'Romeo & Juliet', 'Shield of Arrav', 'Ernest the Chicken',
            "Witch's Potion", "Doric's Quest", 'Druidic Ritual', 'Imp Catcher',
            'Hazeel Cult', 'Clock Tower', "Monk's Friend", 'Sheep Herder',
            'Plague City', 'Waterfall Quest', 'Fight Arena', 'Tree Gnome Village',
        ],
        expectedStarted: [
            'Lost City', 'Prince Ali Rescue', 'Demon Slayer', 'Priest in Peril',
            'Vampire Slayer', "Gertrude's Cat", "Pirate's Treasure", "The Knight's Sword",
            "Black Knight's Fortress", 'Goblin Diplomacy',
            'Temple of Ikov', 'Biohazard', 'Dwarf Cannon',
        ],
        expectedMinLevels: {
            Attack: 98, Strength: 83, Mining: 65, Thieving: 64, Woodcutting: 56,
            Magic: 48, Prayer: 47, Cooking: 30, Herblore: 28, Crafting: 22,
            Ranged: 15, Smithing: 15, Fletching: 10,
        },
    });

    await safeEndQuest(q, true, `Sweep 4 complete ticks=${q.T()}`);
} catch (e) {
    recordDiscrepancy(SWEEP, 'Sweep 4 Execution Error', 'Clean completion', String(e), 'bug', q.T());
    await safeEscapeCombat(q.s);
    await safeFailQuest(q, String(e));
}

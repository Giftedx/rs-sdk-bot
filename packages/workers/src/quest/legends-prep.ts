// Solo strict item acquisition, Shilo Village banking swaps, and Shilo gem-rock mining for Legends' Quest.
import { componentId } from '../../../core/src/logout';
import { smithRecipe } from '../bank-artisan/recipes';
import {
    LEGENDS_ANTIPOS,
    LEGENDS_FOOD_PRIORITY,
    LEGENDS_GEM_PAIRS,
    LEGENDS_ITEMS,
    LEGENDS_PRAYER_POTS,
    missingLegendsSupplies,
    shiloSwapLoadout,
} from './legends-helpers';
import {
    bankCounts,
    buyFromNpcShop,
    closeBankChecked,
    depositAllExcept,
    equipFirstOwned,
    openBankChecked,
    pickupGroundItem,
    unequipAll,
    withdrawIdsChecked,
    type QuestPrepHandle,
} from './prep-utils';

const SHILO_BANK = { x: 2852, z: 2955 };
const SHILO_WOOD = { id: 2262, x: 2867, z: 2952 };
const SHILO_METAL = { id: 2259, x: 2875, z: 2952 };
const SHILO_CART = { id: 2216, x: 2877, z: 2951 };
const TAI_BWO_ANVIL = { id: 2783, x: 2790, z: 3101 };
const SMITHING_INTERFACE = 994;

const MELEE_WEPS = [1305, 1434, 1377, 3204, 1333, 1303, 1289, 1329] as const;
const HELMS = [3751, 1163, 1151, 1147] as const;
const AMULETS = [1712, 1731, 1725, 1727, 1704] as const;
const BODIES = [1127, 1113, 1125] as const;
const LEGS = [1079, 1093, 1073] as const;
const SHIELDS = [1201, 1540, 1185] as const;
const PICK_TIERS = [1275, 1273, 1271, 1269, 1267, 1265] as const;

const x = (q: QuestPrepHandle) => q.pos()?.worldX ?? 0;
const z = (q: QuestPrepHandle) => q.pos()?.worldZ ?? 0;

function bestPick(counts: Readonly<Record<number, number>>, q: QuestPrepHandle): number {
    for (const id of PICK_TIERS) {
        if ((counts[id] ?? 0) > 0 || q.has(id)) return id;
    }
    return 1265;
}

async function shutDialog(q: QuestPrepHandle): Promise<void> {
    for (let i = 0; i < 4 && q.dialogOpen(); i++) {
        await q.s.direct({ type: 'closeModal', reason: 'SDK close dialog' });
        await q.waitTicks(1);
    }
}

async function opUntilLoc(
    q: QuestPrepHandle,
    label: string,
    loc: { id: number; x: number; z: number },
    op: number,
    done: () => boolean,
    maxTries = 8,
    pats: readonly RegExp[] = [],
): Promise<void> {
    for (let i = 0; i < maxTries && !done(); i++) {
        await q.guard(label);
        const live = q.findLoc((l: any) => l.id === loc.id && l.x === loc.x && l.z === loc.z) ?? loc;
        await q.opLoc(live, op);
        await q.waitUntil(() => done() || q.dialogOpen(), 8);
        for (let dTick = 0; dTick < 8 && q.dialogOpen() && !done(); dTick++) {
            const dlg = q.st()?.dialog;
            if (!dlg?.isOpen) break;
            if (!dlg.isWaiting) {
                const opts = (dlg.options ?? []).filter((o: any) => !/click here to continue/i.test(o.text ?? ''));
                if (opts.length) {
                    const match = pats.map((re) => opts.find((o: any) => re.test(o.text ?? ''))).find(Boolean);
                    if (match) await q.s.sdk.sendClickDialog(match.index);
                    else await shutDialog(q);
                } else {
                    await q.s.sdk.sendClickDialog(0);
                }
            }
            await q.waitTicks(1);
        }
        if (q.dialogOpen()) await shutDialog(q);
    }
    if (!done()) await q.fail(`${label}: failed at ${loc.x},${loc.z}`);
}

export async function enterShiloVillage(q: QuestPrepHandle): Promise<void> {
    if (x(q) >= 2815 && x(q) <= 2867 && z(q) >= 2947 && z(q) <= 3000) return;
    if (x(q) < 2867 && z(q) < 2947) {
        await q.walk('to shilo south edge', [{ x: 2866, z: 2941, tol: 4 }]);
    }
    if (x(q) < 2868 || z(q) < 2947 || z(q) > 3000) {
        await q.walk('to shilo cart in', [{ x: 2879, z: 2951, tol: 1 }]);
    }
    if (x(q) >= 2878) {
        await q.walk('to shilo cart in', [{ x: 2879, z: 2951, tol: 1 }]);
        await opUntilLoc(q, 'shilo cart in', SHILO_CART, 2, () => x(q) <= 2876 && !q.dialogOpen(), 8, [/very nimble/i]);
    }
    if (x(q) >= 2875) {
        await q.walk('to shilo metal in', [{ x: 2875, z: 2952, tol: 1 }]);
        await opUntilLoc(q, 'shilo metal in', SHILO_METAL, 1, () => x(q) <= 2874 && !q.dialogOpen());
    }
    if (x(q) >= 2868) {
        await q.walk('to shilo wood in', [{ x: 2868, z: 2952, tol: 0 }]);
        await opUntilLoc(q, 'shilo wood in', SHILO_WOOD, 1, () => x(q) <= 2867 && !q.dialogOpen());
    }
}

export async function exitShiloVillage(q: QuestPrepHandle): Promise<void> {
    if (x(q) >= 2880) return;
    if (x(q) < 2868) {
        await q.walk('shilo wood out', [{ x: 2866, z: 2952, tol: 1 }]);
        await opUntilLoc(q, 'shilo wood out', SHILO_WOOD, 1, () => x(q) >= 2868);
    }
    if (x(q) < 2875) {
        await q.walk('shilo metal out', [{ x: 2874, z: 2952, tol: 0 }]);
        await opUntilLoc(q, 'shilo metal out', SHILO_METAL, 1, () => x(q) >= 2875);
    }
    if (x(q) < 2880) {
        await q.walk('shilo cart out', [{ x: 2876, z: 2952, tol: 0 }]);
        await opUntilLoc(q, 'shilo cart out', SHILO_CART, 2, () => x(q) >= 2880);
    }
}

async function mineRockUntil(
    q: QuestPrepHandle,
    label: string,
    rockFilter: (l: any) => boolean,
    oreId: number,
    done: () => boolean,
    maxTicks = 400,
): Promise<void> {
    const deadline = q.s.tick() + maxTicks;
    while (!done() && q.s.tick() < deadline) {
        await q.guard(label);
        const before = q.cnt(oreId);
        const rock = q.findLoc((l: any) => l.reachable !== false && rockFilter(l));
        if (!rock) {
            await q.waitTicks(2);
            continue;
        }
        await q.opLoc(rock, 1);
        await q.waitUntil(() => q.cnt(oreId) > before || done() || q.dialogOpen(), 12);
        if (q.dialogOpen()) await shutDialog(q);
    }
}

async function equipBestCombatGear(q: QuestPrepHandle, bank: Readonly<Record<number, number>>): Promise<void> {
    const pick = (ids: readonly number[]) => ids.find((id) => (bank[id] ?? 0) > 0 || q.has(id));
    const toWithdraw = [pick(MELEE_WEPS), pick(HELMS), pick(AMULETS), pick(BODIES), pick(LEGS), pick(SHIELDS)]
        .filter((id): id is number => id !== undefined && !q.has(id) && !(q.st()?.equipment ?? []).some((e: any) => e?.id === id));
    if (toWithdraw.length) {
        await withdrawIdsChecked(q, toWithdraw.map((id) => ({ id, amount: 1 })));
    }
    await closeBankChecked(q);
    for (const tier of [MELEE_WEPS, HELMS, AMULETS, BODIES, LEGS, SHIELDS]) {
        await equipFirstOwned(q, tier);
    }
}

async function acquireLockpickAndMagicGuild(
    q: QuestPrepHandle,
    needSoul: number,
    needWater: number,
    needCosmic: number,
    needMind: number,
    needEarth: number,
    needLaw: number,
    needAir: number,
    needLockpick: boolean,
): Promise<void> {
    const needRunes = needSoul > 0 || needWater > 0 || needCosmic > 0 || needMind > 0 || needEarth > 0 || needLaw > 0 || needAir > 0;
    if (!needRunes && !needLockpick) return;
    await q.travel('to yanille magic guild', { x: 2599, z: 3088, tol: 2 });
    if (needRunes) {
        for (let i = 0; i < 6 && x(q) >= 2597; i++) {
            const door = q.findLoc((l: any) => (l.id === 1600 || l.id === 1601) && l.x === 2597);
            if (door) await q.opLoc(door, 1);
            await q.waitUntil(() => x(q) < 2597, 8);
        }
        await q.walk('guild stairs up', [{ x: 2591, z: 3089, tol: 1 }]);
        for (let i = 0; i < 6 && q.lvl() === 0; i++) {
            const st = q.findLoc((l: any) => /stair/i.test(l.name ?? '') && Math.abs(l.x - 2590) <= 2);
            if (st) await q.opLoc(st, q.opIndex(st, /up/i) || 1);
            await q.waitUntil(() => q.lvl() === 1, 8);
        }
        await q.walk('to magic store owner', [{ x: 2595, z: 3087, tol: 2 }]);
        await buyFromNpcShop(q, /magic store owner/i, [
            ...(needSoul > 0 ? [{ id: LEGENDS_ITEMS.soul, pattern: /^soul rune$/i, wantTotal: q.cnt(LEGENDS_ITEMS.soul) + needSoul }] : []),
            ...(needWater > 0 ? [{ id: LEGENDS_ITEMS.water, pattern: /^water rune$/i, wantTotal: q.cnt(LEGENDS_ITEMS.water) + needWater }] : []),
            ...(needCosmic > 0 ? [{ id: LEGENDS_ITEMS.cosmic, pattern: /^cosmic rune$/i, wantTotal: q.cnt(LEGENDS_ITEMS.cosmic) + needCosmic }] : []),
            ...(needMind > 0 ? [{ id: LEGENDS_ITEMS.mind, pattern: /^mind rune$/i, wantTotal: q.cnt(LEGENDS_ITEMS.mind) + needMind }] : []),
            ...(needEarth > 0 ? [{ id: LEGENDS_ITEMS.earth, pattern: /^earth rune$/i, wantTotal: q.cnt(LEGENDS_ITEMS.earth) + needEarth }] : []),
            ...(needLaw > 0 ? [{ id: LEGENDS_ITEMS.law, pattern: /^law rune$/i, wantTotal: q.cnt(LEGENDS_ITEMS.law) + needLaw }] : []),
            ...(needAir > 0 ? [{ id: LEGENDS_ITEMS.air, pattern: /^air rune$/i, wantTotal: q.cnt(LEGENDS_ITEMS.air) + needAir }] : []),
        ]);
        await q.walk('guild stairs down', [{ x: 2592, z: 3092, tol: 2 }]);
        for (let i = 0; i < 6 && q.lvl() > 0; i++) {
            const st = q.findLoc((l: any) => /stair/i.test(l.name ?? '') && Math.abs(l.x - 2590) <= 2);
            if (st) await q.opLoc(st, q.opIndex(st, /down/i) || 1);
            await q.waitUntil(() => q.lvl() === 0, 8);
        }
        for (let i = 0; i < 6 && x(q) < 2597; i++) {
            const door = q.findLoc((l: any) => (l.id === 1600 || l.id === 1601) && l.x === 2597);
            if (door) await q.opLoc(door, 1);
            await q.waitUntil(() => x(q) >= 2597, 8);
        }
    }
    if (!needLockpick) return;
    await q.walk('to yanille web', [{ x: 2569, z: 3117, tol: 1 }]);
    for (let w = 0; w < 8 && z(q) < 3119; w++) {
        const web = q.findLoc((l: any) => l.id === 733 && Math.abs(l.x - 2569) <= 1 && l.z === 3118);
        if (web) {
            await q.opLoc(web, 1);
            await q.waitTicks(2);
            continue;
        }
        await q.s.direct({ type: 'walkTo', x: 2569, z: 3121, running: true, reason: 'SDK' });
        await q.waitUntil(() => z(q) >= 3119, 6);
    }
    for (let i = 0; i < 6 && z(q) < 9000; i++) {
        const st = q.findLoc((l: any) => l.id === 1733 || (/stair/i.test(l.name ?? '') && l.z === 3122));
        if (st) await q.opLoc(st, 1);
        await q.waitUntil(() => z(q) > 9000, 8);
    }
    await q.walk('to balancing ledge', [{ x: 2580, z: 9520, tol: 0 }]);
    for (let i = 0; i < 8 && z(q) >= 9518; i++) {
        await q.guard('balancing ledge');
        if (z(q) > 9550) {
            await q.walk('pit stairs', [{ x: 2578, z: 9583, tol: 1 }]);
            const pst = q.findLoc((l: any) => l.id === 2316 || (/stair/i.test(l.name ?? '') && l.z === 9584));
            if (pst) await q.opLoc(pst, 1);
            await q.waitUntil(() => z(q) < 9550, 8);
            await q.walk('back ledge', [{ x: 2580, z: 9520, tol: 0 }]);
        }
        const ledge = q.findLoc((l: any) => l.id === 2303 || (/balancing ledge/i.test(l.name ?? '') && l.x === 2580 && l.z === 9519));
        if (ledge) await q.opLoc(ledge, 1);
        await q.waitUntil(() => z(q) <= 9514 || z(q) > 9550, 10);
    }
    await q.walk('to monkeybars', [{ x: 2599, z: 9495, tol: 1 }]);
    for (let i = 0; i < 6 && z(q) > 9490; i++) {
        await q.guard('monkeybars');
        const bars = q.findLoc((l: any) => l.id === 2321 && l.z === 9494) ?? q.findLoc((l: any) => /monkeybars/i.test(l.name ?? '') && l.z === 9494);
        if (bars) await q.opLoc(bars, 1);
        await q.waitUntil(() => z(q) <= 9490, 10);
    }
    await q.walk('to yanille stairs down', [{ x: 2610, z: 9484, tol: 2 }, { x: 2620, z: 9495, tol: 1 }]);
    for (let i = 0; i < 6 && z(q) < 9560; i++) {
        const st2 = q.findLoc((l: any) => l.id === 1728 || (/stair/i.test(l.name ?? '') && l.x === 2620 && l.z === 9497));
        if (st2) await q.opLoc(st2, 1);
        await q.waitUntil(() => z(q) >= 9560, 8);
    }
    const picked = await pickupGroundItem(q, 'lockpick spawn', LEGENDS_ITEMS.lockpick, { x: 2615, z: 9571, tol: 1 }, 1, 180);
    if (!picked) await q.fail('failed to pick up lockpick in Yanille Dungeon');
}

async function acquireRuneAxe(q: QuestPrepHandle, bank: Readonly<Record<number, number>>): Promise<void> {
    const pickId = bestPick(bank, q);
    await withdrawIdsChecked(q, [
        { id: pickId, amount: 1 },
        { id: LEGENDS_ITEMS.hammer, amount: 1 },
        ...(bank[LEGENDS_ITEMS.coal] ? [{ id: LEGENDS_ITEMS.coal, amount: Math.min(8, bank[LEGENDS_ITEMS.coal]!) }] : []),
        ...(bank[LEGENDS_ITEMS.nature] ? [{ id: LEGENDS_ITEMS.nature, amount: Math.min(4, bank[LEGENDS_ITEMS.nature]!) }] : []),
        ...(bank[LEGENDS_ITEMS.staffOfFire] ? [{ id: LEGENDS_ITEMS.staffOfFire, amount: 1 }] : [{ id: LEGENDS_ITEMS.fire, amount: Math.min(12, bank[LEGENDS_ITEMS.fire] ?? 0) }]),
    ]);
    await closeBankChecked(q);
    if (q.has(LEGENDS_ITEMS.staffOfFire)) await equipFirstOwned(q, [LEGENDS_ITEMS.staffOfFire]);
    await q.travel('to heroes door', { x: 2903, z: 3510, tol: 1 });
    for (let i = 0; i < 6 && x(q) > 2902; i++) {
        const hd = q.findLoc((l: any) => (l.id === 2624 || l.id === 2625) && l.x === 2902);
        if (hd) await q.opLoc(hd, 1);
        await q.waitUntil(() => x(q) <= 2901 || q.dialogOpen(), 8);
        await shutDialog(q);
    }
    await q.walk('to heroes ladder', [{ x: 2893, z: 3507, tol: 1 }]);
    for (let i = 0; i < 6 && z(q) < 9000; i++) {
        const lad = q.findLoc((l: any) => l.id === 1754 || (/ladder/i.test(l.name ?? '') && l.x === 2892 && l.z === 3507));
        if (lad) await q.opLoc(lad, 1);
        await q.waitUntil(() => z(q) > 9000, 8);
    }
    await q.walk('to heroes runite', [{ x: 2905, z: 9912, tol: 2 }, { x: 2937, z: 9910, tol: 2 }, { x: 2939, z: 9883, tol: 1 }]);
    const runiteFilter = (l: any) => (l.id === 2106 || l.id === 2107) && l.x >= 2936 && l.x <= 2942;
    await mineRockUntil(q, 'mine coal', (l: any) => (l.id === 2096 || l.id === 2097) && l.x >= 2938 && l.z >= 9888, LEGENDS_ITEMS.coal, () => q.cnt(LEGENDS_ITEMS.coal) >= 8, 260);
    await mineRockUntil(q, 'mine runite', runiteFilter, LEGENDS_ITEMS.runiteOre, () => q.has(LEGENDS_ITEMS.runiteOre), 1800);
    const shComp = componentId('magic:superheat_item');
    for (let i = 0; i < 4 && !q.has(LEGENDS_ITEMS.runiteBar); i++) {
        const slot = q.slot(LEGENDS_ITEMS.runiteOre);
        if (slot === undefined) break;
        await q.s.direct({ type: 'spellOnItem', slot, spellComponent: shComp, reason: 'SDK superheat' });
        await q.waitUntil(() => q.has(LEGENDS_ITEMS.runiteBar), 6);
    }
    await q.walk('to heroes ladder up', [{ x: 2937, z: 9910, tol: 2 }, { x: 2905, z: 9912, tol: 2 }, { x: 2893, z: 9907, tol: 1 }]);
    for (let i = 0; i < 6 && z(q) > 9000; i++) {
        const lad = q.findLoc((l: any) => l.id === 1757 || (/ladder/i.test(l.name ?? '') && l.x === 2892 && l.z === 9907));
        if (lad) await q.opLoc(lad, 1);
        await q.waitUntil(() => z(q) < 9000, 8);
    }
    await q.travel('to dorics anvil', { x: 2950, z: 3451, tol: 2 });
    const recipe = smithRecipe(LEGENDS_ITEMS.axe);
    for (let i = 0; i < 4 && !q.has(LEGENDS_ITEMS.axe); i++) {
        const anvil = q.findLoc((l: any) => /anvil/i.test(l.name ?? '') && Math.abs(l.x - 2950) <= 3);
        const barSlot = q.slot(LEGENDS_ITEMS.runiteBar);
        if (!anvil || barSlot === undefined) break;
        await q.s.sdk.sendUseItemOnLoc(barSlot, anvil.x, anvil.z, anvil.id);
        await q.waitUntil(() => q.st()?.modalInterface === SMITHING_INTERFACE, 8);
        if (q.st()?.modalInterface === SMITHING_INTERFACE) {
            await q.s.sdk.sendClickComponentWithOption(recipe.component, 1, recipe.slot);
            await q.waitUntil(() => q.has(LEGENDS_ITEMS.axe), 8);
        }
    }
    if (!q.has(LEGENDS_ITEMS.axe)) await q.fail('failed smithing Rune axe');
}

async function acquireGoldBars(q: QuestPrepHandle, bank: Readonly<Record<number, number>>, wantBars: number): Promise<void> {
    const pickId = bestPick(bank, q);
    await withdrawIdsChecked(q, [
        { id: pickId, amount: 1 },
        ...(bank[LEGENDS_ITEMS.goldsmithGauntlets] ? [{ id: LEGENDS_ITEMS.goldsmithGauntlets, amount: 1 }] : []),
    ]);
    await closeBankChecked(q);
    await equipFirstOwned(q, [LEGENDS_ITEMS.goldsmithGauntlets]);
    await q.travel('to al kharid gold', { x: 3294, z: 3287, tol: 3 });
    await mineRockUntil(
        q,
        'mine gold ore',
        (l: any) => l.id === 2098 || l.id === 2099,
        LEGENDS_ITEMS.goldOre,
        () => q.cnt(LEGENDS_ITEMS.goldOre) >= wantBars,
        240,
    );
    await q.walk('to al kharid furnace', [{ x: 3274, z: 3186, tol: 2 }]);
    const furn = () => q.findLoc((l: any) => /furnace/i.test(l.name ?? '')) ?? { id: 11666, x: 3276, z: 3186 };
    for (let s = 0; s < 12 && q.has(LEGENDS_ITEMS.goldOre) && q.cnt(LEGENDS_ITEMS.bar) < wantBars; s++) {
        const b0 = q.cnt(LEGENDS_ITEMS.bar);
        await q.useOnLoc(LEGENDS_ITEMS.goldOre, furn());
        await q.waitUntil(() => q.cnt(LEGENDS_ITEMS.bar) > b0 || !q.has(LEGENDS_ITEMS.goldOre), 10);
    }
}

async function acquireUnpoweredOrb(q: QuestPrepHandle, bank: Readonly<Record<number, number>>): Promise<void> {
    if ((bank[LEGENDS_ITEMS.moltenGlass] ?? 0) > 0) {
        await withdrawIdsChecked(q, [
            { id: LEGENDS_ITEMS.glassPipe, amount: 1 },
            { id: LEGENDS_ITEMS.moltenGlass, amount: 1 },
        ]);
        await closeBankChecked(q);
    } else {
        await withdrawIdsChecked(q, [
            { id: LEGENDS_ITEMS.glassPipe, amount: 1 },
            ...(bank[LEGENDS_ITEMS.sodaAsh] ? [{ id: LEGENDS_ITEMS.sodaAsh, amount: 1 }] : []),
            ...(bank[LEGENDS_ITEMS.bucketSand]
                ? [{ id: LEGENDS_ITEMS.bucketSand, amount: 1 }]
                : bank[LEGENDS_ITEMS.bucket]
                    ? [{ id: LEGENDS_ITEMS.bucket, amount: 1 }]
                    : []),
        ]);
        await closeBankChecked(q);
        if (!q.has(LEGENDS_ITEMS.bucketSand)) {
            await q.travel('to yanille sandpit', { x: 2543, z: 3104, tol: 2 });
            for (let k = 0; k < 6 && !q.has(LEGENDS_ITEMS.bucketSand); k++) {
                const pit = q.findLoc((l: any) => /sand\s*pit/i.test(l.name ?? ''));
                if (pit) await q.useOnLoc(LEGENDS_ITEMS.bucket, pit);
                await q.waitUntil(() => q.has(LEGENDS_ITEMS.bucketSand), 8);
            }
        }
        if (!q.has(LEGENDS_ITEMS.sodaAsh)) {
            await pickupGroundItem(q, 'rellekka seaweed', LEGENDS_ITEMS.seaweed, { x: 2721, z: 3731, tol: 2 }, 1, 60);
            await q.travel('to catherby range', { x: 2817, z: 3444, tol: 2 });
            for (let k = 0; k < 6 && !q.has(LEGENDS_ITEMS.sodaAsh); k++) {
                const rng = q.findLoc((l: any) => /range/i.test(l.name ?? ''));
                if (rng) await q.useOnLoc(LEGENDS_ITEMS.seaweed, rng);
                await q.waitUntil(() => q.has(LEGENDS_ITEMS.sodaAsh), 8);
            }
        }
        await q.travel('to falador furnace', { x: 2974, z: 3369, tol: 2 });
        for (let k = 0; k < 6 && !q.has(LEGENDS_ITEMS.moltenGlass); k++) {
            const fur = q.findLoc((l: any) => /furnace/i.test(l.name ?? '')) ?? { id: 2781, x: 2975, z: 3368 };
            await q.useOnLoc(LEGENDS_ITEMS.sodaAsh, fur);
            await q.waitUntil(() => q.has(LEGENDS_ITEMS.moltenGlass), 10);
        }
    }
    await q.useOnItem(LEGENDS_ITEMS.glassPipe, LEGENDS_ITEMS.moltenGlass);
    await q.waitUntil(() => (q.st()?.modalInterface ?? 0) > 0 || q.dialogOpen(), 8);
    await q.s.direct({ type: 'clickComponent', componentId: componentId('skill_multi3:make1_c'), reason: 'SDK' });
    await q.waitUntil(() => q.has(LEGENDS_ITEMS.orb), 10);
    if (!q.has(LEGENDS_ITEMS.orb)) await q.fail('failed crafting Unpowered orb');
}

export async function mineAndCutShiloGems(
    q: QuestPrepHandle,
    missingCutIds: readonly number[],
    pickId: number,
): Promise<void> {
    if (!missingCutIds.length) return;
    const missing = new Set(missingCutIds);
    const cutPresent = async () => {
        for (const [cutId, uncutId] of LEGENDS_GEM_PAIRS) {
            if (missing.has(cutId) && !q.has(cutId) && q.has(uncutId)) {
                const u0 = q.cnt(uncutId);
                await q.useOnItem(LEGENDS_ITEMS.chisel, uncutId);
                await q.waitUntil(() => q.cnt(uncutId) < u0, 6);
            }
        }
    };
    await cutPresent();
    if (missingCutIds.every((id) => q.has(id))) return;
    await q.walk('to shilo gem rocks', [{ x: 2825, z: 2997, tol: 3 }]);
    while (missingCutIds.some((id) => !q.has(id))) {
        await q.guard('shilo gem rocks');
        await shutDialog(q);
        await cutPresent();
        if (missingCutIds.every((id) => q.has(id))) break;
        for (const item of q.inv()) {
            const pair = LEGENDS_GEM_PAIRS.find(([, u]) => u === item.id);
            if (item.id === 1633 || (pair && (!missing.has(pair[0]) || q.has(pair[0])))) {
                await q.s.direct({ type: 'dropItem', slot: item.slot, reason: 'drop extra gem' });
                await q.waitTicks(1);
            }
        }
        if (q.inv().length >= 28) {
            const extra = q.inv().find((it) => it.id !== pickId && it.id !== LEGENDS_ITEMS.chisel && !missing.has(it.id));
            if (extra) {
                await q.s.direct({ type: 'dropItem', slot: extra.slot, reason: 'make gem space' });
                await q.waitTicks(1);
            }
        }
        const r = q.findLoc((l: any) => l.id === 2111);
        if (r) {
            const before = q.inv().length;
            await q.opLoc(r, 1);
            await q.waitUntil(() => q.inv().length > before || q.dialogOpen(), 10);
        } else {
            await q.waitTicks(2);
        }
    }
}

export async function prepSoloSegA(q: QuestPrepHandle): Promise<void> {
    let bank = await openBankChecked(q, 'legends solo start bank');
    await unequipAll(q);
    await depositAllExcept(q, new Set());
    bank = bankCounts(q.s);

    const owned: Record<number, number> = { ...bank };
    for (const it of q.inv()) owned[it.id] = (owned[it.id] ?? 0) + it.count;
    const miss = missingLegendsSupplies(owned);

    if (miss.needRuneAxe) {
        await acquireRuneAxe(q, bank);
        bank = await openBankChecked(q, 'post axe bank');
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
    }
    if (miss.needGoldBars > 0) {
        await acquireGoldBars(q, bank, miss.needGoldBars);
        bank = await openBankChecked(q, 'post gold bank');
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
    }
    if (miss.needOrb) {
        await acquireUnpoweredOrb(q, bank);
        bank = await openBankChecked(q, 'post orb bank');
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
    }
    const needYanille = miss.needLockpick || miss.needSoul > 0 || miss.needWater > 0 || miss.needCosmic > 0 || miss.needMind > 0 || miss.needEarth > 0 || miss.needLaw > 0 || miss.needAir > 0;
    if (needYanille) {
        await withdrawIdsChecked(q, [
            { id: LEGENDS_ITEMS.coins, amount: Math.min(5000, bank[LEGENDS_ITEMS.coins] ?? 0) },
        ]);
        await closeBankChecked(q);
        await acquireLockpickAndMagicGuild(
            q,
            miss.needSoul,
            miss.needWater,
            miss.needCosmic,
            miss.needMind,
            miss.needEarth,
            miss.needLaw,
            miss.needAir,
            miss.needLockpick,
        );
        bank = await openBankChecked(q, 'post yanille bank');
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
    }
    if (miss.needVialWater) {
        await closeBankChecked(q);
        const gotVial = await pickupGroundItem(q, 'vial spawn', LEGENDS_ITEMS.vial, { x: 2808, z: 3343, tol: 2 }, 1, 60);
        if (gotVial) {
            await q.travel('catherby fountain vial', { x: 2802, z: 3440, tol: 2 });
            for (let f = 0; f < 4 && !q.has(LEGENDS_ITEMS.vialWater); f++) {
                const water = q.findLoc((l: any) => /fountain|sink|well|pump/i.test(l.name ?? ''));
                if (water) await q.useOnLoc(LEGENDS_ITEMS.vial, water);
                await q.waitUntil(() => q.has(LEGENDS_ITEMS.vialWater), 6);
            }
        }
        bank = await openBankChecked(q, 'post vial fill bank');
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
    }
    if (miss.needPapyrus > 0 || miss.needCharcoal > 0 || miss.needHammer || miss.needChisel || miss.needRope) {
        await withdrawIdsChecked(q, [
            { id: LEGENDS_ITEMS.coins, amount: Math.min(1000, bank[LEGENDS_ITEMS.coins] ?? 0) },
        ]);
        await closeBankChecked(q);
        await q.travel('to obli shilo store', { x: 2857, z: 2962, tol: 3 });
        await buyFromNpcShop(q, /^obli$/i, [
            ...(miss.needPapyrus > 0 ? [{ id: LEGENDS_ITEMS.papyrus, pattern: /^papyrus$/i, wantTotal: miss.needPapyrus }] : []),
            ...(miss.needCharcoal > 0 ? [{ id: LEGENDS_ITEMS.charcoal, pattern: /^charcoal$/i, wantTotal: miss.needCharcoal }] : []),
            ...(miss.needHammer ? [{ id: LEGENDS_ITEMS.hammer, pattern: /^hammer$/i, wantTotal: 1 }] : []),
            ...(miss.needChisel ? [{ id: LEGENDS_ITEMS.chisel, pattern: /^chisel$/i, wantTotal: 1 }] : []),
            ...(miss.needRope ? [{ id: LEGENDS_ITEMS.rope, pattern: /^rope$/i, wantTotal: 1 }] : []),
        ]);
        bank = await openBankChecked(q, 'post obli bank', SHILO_BANK);
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
    }

    await equipBestCombatGear(q, bank);
    bank = await openBankChecked(q, 'seg A loadout bank');
    await depositAllExcept(q, new Set());
    bank = bankCounts(q.s);
    await withdrawIdsChecked(q, shiloSwapLoadout('A', bank));
    await closeBankChecked(q);
    await q.travel('to legends guild gate', { x: 2728, z: 3346, tol: 2 });
}

export async function soloSwapB(q: QuestPrepHandle): Promise<void> {
    await enterShiloVillage(q);
    let bank = await openBankChecked(q, 'shilo bank seg B', SHILO_BANK);
    await depositAllExcept(q, new Set([LEGENDS_ITEMS.comp, LEGENDS_ITEMS.bull, LEGENDS_ITEMS.axe, LEGENDS_ITEMS.machete]));
    bank = bankCounts(q.s);

    const hasBowl = q.has(LEGENDS_ITEMS.bowl) || q.has(LEGENDS_ITEMS.bowlBless) || q.has(LEGENDS_ITEMS.bowlPure)
        || (bank[LEGENDS_ITEMS.bowl] ?? 0) > 0 || (bank[LEGENDS_ITEMS.bowlBless] ?? 0) > 0 || (bank[LEGENDS_ITEMS.bowlPure] ?? 0) > 0;
    if (!hasBowl) {
        await withdrawIdsChecked(q, shiloSwapLoadout('B_BOWL', bank));
        await closeBankChecked(q);
        await exitShiloVillage(q);
        await q.walk('tai bwo anvil', [{ x: 2790, z: 3100, tol: 1 }]);
        for (let k = 0; k < 4 && !q.has(LEGENDS_ITEMS.bowl); k++) {
            const anvil = q.findLoc((l: any) => l.id === TAI_BWO_ANVIL.id && l.x === TAI_BWO_ANVIL.x && l.z === TAI_BWO_ANVIL.z) ?? TAI_BWO_ANVIL;
            await q.useOnLoc(LEGENDS_ITEMS.bar, anvil);
            await q.waitUntil(() => q.dialogOpen() || q.has(LEGENDS_ITEMS.bowl), 8);
            for (let d = 0; d < 4 && q.dialogOpen(); d++) {
                const yes = (q.st()?.dialog?.options ?? []).find((o: any) => /^yes$/i.test(o.text ?? ''));
                if (yes) await q.s.sdk.sendClickDialog(yes.index);
                else await q.s.sdk.sendClickDialog(0);
                await q.waitTicks(2);
            }
            if (q.has(LEGENDS_ITEMS.bowl)) break;
        }
        if (!q.has(LEGENDS_ITEMS.bowl)) await q.fail('failed forging Gold bowl solo');
        await shutDialog(q);
        await enterShiloVillage(q);
        bank = await openBankChecked(q, 'shilo bank post bowl', SHILO_BANK);
        await depositAllExcept(q, new Set([]));
        bank = bankCounts(q.s);
    } else {
        await depositAllExcept(q, new Set([]));
        bank = bankCounts(q.s);
    }

    const missingGems = LEGENDS_GEM_PAIRS.filter(([cutId]) => (bank[cutId] ?? 0) === 0).map(([cutId]) => cutId);
    if (missingGems.length > 0) {
        const pickId = bestPick(bank, q);
        const uncuts = LEGENDS_GEM_PAIRS
            .filter(([cutId, uncutId]) => missingGems.includes(cutId) && (bank[uncutId] ?? 0) > 0)
            .map(([, uncutId]) => ({ id: uncutId, amount: Math.min(2, bank[uncutId]!) }));
        await withdrawIdsChecked(q, [
            { id: pickId, amount: 1 },
            { id: LEGENDS_ITEMS.chisel, amount: 1 },
            ...uncuts,
        ]);
        await closeBankChecked(q);
        await mineAndCutShiloGems(q, missingGems, pickId);
        bank = await openBankChecked(q, 'shilo bank post gems', SHILO_BANK);
        await depositAllExcept(q, new Set([]));
        bank = bankCounts(q.s);
    }

    await withdrawIdsChecked(q, shiloSwapLoadout('B', bank));
    await closeBankChecked(q);
    await exitShiloVillage(q);
}

export async function soloSwapC(q: QuestPrepHandle): Promise<void> {
    await enterShiloVillage(q);
    let bank = await openBankChecked(q, 'shilo bank seg C', SHILO_BANK);
    await depositAllExcept(q, new Set([]));
    bank = bankCounts(q.s);
    await withdrawIdsChecked(q, shiloSwapLoadout('C', bank));
    await closeBankChecked(q);
    await exitShiloVillage(q);
}

export async function soloRestockE(q: QuestPrepHandle): Promise<void> {
    const foodHave = LEGENDS_FOOD_PRIORITY.reduce((n, id) => n + q.cnt(id), 0);
    if (foodHave >= 6) return;
    await enterShiloVillage(q);
    let bank = await openBankChecked(q, 'shilo bank seg E', SHILO_BANK);
    await depositAllExcept(q, new Set([]));
    bank = bankCounts(q.s);
    await withdrawIdsChecked(q, shiloSwapLoadout('E', bank));
    await closeBankChecked(q);
    await exitShiloVillage(q);
}

async function talkChoiceUntil(
    q: QuestPrepHandle,
    label: string,
    npcId: number,
    pats: readonly RegExp[],
    done: () => boolean,
    maxTicks = 80,
): Promise<void> {
    const deadline = q.s.tick() + maxTicks;
    let lastTalk = -99;
    while (!done() && q.s.tick() < deadline) {
        await q.guard(label);
        if (q.dialogOpen()) {
            const dlg = q.st()?.dialog;
            if (dlg && !dlg.isWaiting) {
                const opts = (dlg.options ?? []).filter((o: any) => !/click here to continue/i.test(o.text ?? ''));
                if (opts.length) {
                    const match = pats.map((re) => opts.find((o: any) => re.test(o.text ?? ''))).find(Boolean);
                    await q.s.sdk.sendClickDialog(match ? match.index : 0);
                } else {
                    await q.s.sdk.sendClickDialog(0);
                }
            }
        } else if (q.s.tick() - lastTalk >= 6) {
            const target = (q.st()?.nearbyNpcs ?? []).filter((n: any) => n.id === npcId).sort((a: any, b: any) => a.distance - b.distance)[0];
            if (target) {
                lastTalk = q.s.tick();
                await q.talkTo(target);
            }
        }
        await q.waitTicks(1);
    }
    if (!done()) await q.fail(`${label}: failed`);
}

export async function rechargePrayerForBlessing(q: QuestPrepHandle): Promise<void> {
    const pot = LEGENDS_PRAYER_POTS.find((id) => q.has(id));
    if (pot !== undefined) {
        const slot = q.slot(pot);
        if (slot !== undefined) {
            await q.s.direct({ type: 'useInventoryItem', slot, optionIndex: 1, reason: 'drink prayer' });
            await q.waitTicks(2);
            return;
        }
    }
    await q.travel('seers altar recharge', { x: 2694, z: 3462, tol: 2 });
    const basePrayer = q.s.sdk.getSkill('Prayer')?.baseLevel ?? 47;
    for (let i = 0; i < 6 && (q.st()?.prayers?.prayerPoints ?? 0) < basePrayer; i++) {
        await q.guard('pray altar');
        const altar = q.findLoc((l: any) => l.id === 409 || /altar/i.test(l.name ?? ''));
        if (altar) await q.opLoc(altar, 1);
        await q.waitUntil(() => (q.st()?.prayers?.prayerPoints ?? 0) >= basePrayer, 8);
    }
    await q.travel('to barnaby post altar', { x: 2681, z: 3275, tol: 3 });
    await talkChoiceUntil(q, 'barnaby return', 381, [/^yes please/i], () => q.lvl() === 1 && q.near(2775, 3234, 8), 80);
    for (let i = 0; i < 8 && q.lvl() !== 0; i++) {
        await q.guard('plank return');
        if (q.dialogOpen()) { await shutDialog(q); continue; }
        const plank = q.findLoc((l: any) => /^gangplank$/i.test(l.name ?? ''));
        if (plank) await q.opLoc(plank, q.opIndex(plank, /cross/i));
        await q.waitUntil(() => q.lvl() === 0, 10);
    }
    await q.walk('to hajedy return', [{ x: 2779, z: 3213, tol: 3 }]);
    await talkChoiceUntil(q, 'hajedy return', 510, [/^Yes please, I'd like to go to Shilo Village\.$/i], () => q.near(2834, 2951, 4), 80);
    await exitShiloVillage(q);
    await q.walk('to belt north post altar', [{ x: 2866, z: 2941, tol: 2 }, { x: 2816, z: 2940, tol: 0 }]);
}

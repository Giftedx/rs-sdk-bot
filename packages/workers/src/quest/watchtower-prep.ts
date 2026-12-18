// Strict Watch Tower item-acquisition & bank-staging helpers (pure planners + live runner).
import { MINING_PICKAXES_DESC, bestMiningPickaxe } from '../gather/tools';
import type { Session } from '../../../core/src/inprocess';
import { canSessionLootGroundItem, isOwnKillLootBlockedResult } from '../../../core/src/loot';
import { runGenericCombatSession, TAVERLEY_ROUTE } from '../combat/melee-gather';
import { resolveOpenQuest } from './runtime';
import {
    bankCounts,
    buyFromNpcShop,
    buyVialsOfWaterWithFallback,
    closeBankChecked,
    fromBank,
    depositAllExcept,
    equipFirstOwned, prepMeleeTier,
    findNearestNpc,
    openBankChecked,
    pickupGroundItem,
    unequipAll,
    withdrawIdsChecked,
    type QuestPrepHandle,
} from './prep-utils';

export const WATCHTOWER_PREP_ITEMS = {
    coins: 995,
    guam: 249,
    grimyGuam: 199,
    vialWater: 227,
    vialEmpty: 229,
    pestle: 233,
    batBones: 530,
    groundBatBones: 2391,
    dragonBones: 536,
    goldBar: 2357,
    goldOre: 444,
    deathRune: 560,
    rope: 954,
    litCandle: 33,
    litBlackCandle: 32,
    litTorch: 594,
    unlitCandle: 36,
    tinderbox: 590,
    antiDragonShield: 1540,
} as const;

export const WATCHTOWER_LIT_LIGHTS = [WATCHTOWER_PREP_ITEMS.litCandle, WATCHTOWER_PREP_ITEMS.litTorch, WATCHTOWER_PREP_ITEMS.litBlackCandle] as const;

// Toban's key, Gorad's tooth, Og's gold, the relic parts, the relic, the skavid map, the crystals, the rock cake,
// nightshade, the potions and the spell scroll (quest_itwatchtower objs).
export const WATCHTOWER_QUEST_ITEMS = [2378, 2377, 2393, 2373, 2374, 2375, 2372, 2376, 2380, 2381, 2382, 2383, 2379, 2398, 2390, 2394, 2395] as const;
// The ogre potion's jangerberries (Grew's island spawn): a banked one saves the island crossing.
const WATCHTOWER_JANGERBERRIES = 247;
// The shared pickaxe order (gather/tools MINING_PICKAXES_DESC): adamant above mithril.
const PICK_TIERS: readonly number[] = MINING_PICKAXES_DESC;
const FOOD_TIERS = [385, 373, 379, 1891, 1901, 329, 361, 333] as const;
const HELMS = [3751, 1163, 1151, 1147] as const;
const AMULETS = [1712, 1731, 1725, 1727, 1704] as const;
const BODIES = [1127, 1113, 1125] as const;
const LEGS = [1079, 1093, 1073] as const;

export interface WatchtowerMissingSupplies {
    needGoldBar: boolean;
    needDragonBones: boolean;
    needGuam: boolean;
    hasGrimyGuam: boolean;
    needVialWater: boolean;
    needGroundBatBones: boolean;
    hasBatBones: boolean;
    needPestle: boolean;
    needDeathRune: boolean;
    needRopes: number;
    needCandle: boolean;
    needPickaxe: boolean;
    needShield: boolean;
    foodCount: number;
}

/** Reports which Watch Tower prerequisites are missing from combined bank + inventory counts. */
// The gold-ore loop's bound. Two Al Kharid gold rocks (2098, 2099) at Mining 40 give an ore in well under 600 ticks
// with any pickaxe. Past that, the rocks are taken or the account cannot mine them.
export const GOLD_ORE_TICKS = 600;

/** Why the gold-ore loop must stop now, or undefined to mine on. */
export function goldOreStop(o: { tick: number; deadline: number; mining: number; pick: boolean }): string | undefined {
    if (o.mining < 40) return `gold ore needs Mining 40 (has ${o.mining})`;
    if (!o.pick) return 'gold ore: no pickaxe held or worn';
    if (o.tick >= o.deadline) return `gold ore: none mined in ${GOLD_ORE_TICKS} ticks at Al Kharid`;
    return undefined;
}

export function missingWatchtowerSupplies(owned: Readonly<Record<number, number>>): WatchtowerMissingSupplies {
    const cnt = (id: number) => owned[id] ?? 0;
    const hasGroundBones = cnt(WATCHTOWER_PREP_ITEMS.groundBatBones) > 0;
    const hasBatBones = cnt(WATCHTOWER_PREP_ITEMS.batBones) > 0;
    const hasGuam = cnt(WATCHTOWER_PREP_ITEMS.guam) > 0;
    const hasGrimyGuam = cnt(WATCHTOWER_PREP_ITEMS.grimyGuam) > 0;
    const hasCandle = WATCHTOWER_LIT_LIGHTS.some((id) => cnt(id) > 0) || (cnt(WATCHTOWER_PREP_ITEMS.unlitCandle) > 0 && cnt(WATCHTOWER_PREP_ITEMS.tinderbox) > 0);
    return {
        needGoldBar: cnt(WATCHTOWER_PREP_ITEMS.goldBar) === 0,
        needDragonBones: cnt(WATCHTOWER_PREP_ITEMS.dragonBones) === 0,
        needGuam: !hasGuam && !hasGrimyGuam,
        hasGrimyGuam: !hasGuam && hasGrimyGuam,
        needVialWater: cnt(WATCHTOWER_PREP_ITEMS.vialWater) === 0,
        needGroundBatBones: !hasGroundBones && !hasBatBones,
        hasBatBones: !hasGroundBones && hasBatBones,
        needPestle: !hasGroundBones && cnt(WATCHTOWER_PREP_ITEMS.pestle) === 0,
        needDeathRune: cnt(WATCHTOWER_PREP_ITEMS.deathRune) === 0,
        needRopes: Math.max(0, 2 - cnt(WATCHTOWER_PREP_ITEMS.rope)),
        needCandle: !hasCandle,
        needPickaxe: !PICK_TIERS.some((id) => cnt(id) > 0),
        needShield: cnt(WATCHTOWER_PREP_ITEMS.antiDragonShield) === 0,
        foodCount: FOOD_TIERS.reduce((sum, id) => sum + cnt(id), 0),
    };
}

/** Whether the bank alone completes the pack: the fast path fetches no item and buys no pestle. */
export function watchtowerFastLocalOnly(miss: WatchtowerMissingSupplies): boolean {
    return !miss.needVialWater && !miss.needGroundBatBones && !miss.needGoldBar && !miss.needGuam && !miss.needCandle
        && !miss.needDeathRune && !(miss.hasBatBones && miss.needPestle);
}

/** Builds the bank withdrawal batch for Watch Tower starting at 2549,3120. */
export function watchtowerPackRequest(bank: Readonly<Record<number, number>>): Array<{ id: number; amount: number }> {
    const out: Array<{ id: number; amount: number }> = [];
    const add = (id: number, want: number) => {
        const avail = bank[id] ?? 0;
        if (avail > 0 && want > 0) out.push({ id, amount: Math.min(avail, want) });
    };
    const pickId = PICK_TIERS.find((id) => (bank[id] ?? 0) > 0);
    if (pickId !== undefined) add(pickId, 1);
    add(WATCHTOWER_PREP_ITEMS.coins, 250);
    add(WATCHTOWER_PREP_ITEMS.rope, 2);
    add(WATCHTOWER_PREP_ITEMS.dragonBones, 1);
    add(WATCHTOWER_PREP_ITEMS.goldBar, 1);
    add(WATCHTOWER_PREP_ITEMS.deathRune, 1);
    add(WATCHTOWER_PREP_ITEMS.guam, 1);
    add(WATCHTOWER_PREP_ITEMS.vialWater, 1);
    add(WATCHTOWER_PREP_ITEMS.groundBatBones, 1);
    const litLightId = WATCHTOWER_LIT_LIGHTS.find((id) => (bank[id] ?? 0) > 0);
    if (litLightId !== undefined) {
        add(litLightId, 1);
    } else {
        add(WATCHTOWER_PREP_ITEMS.tinderbox, 1);
        add(WATCHTOWER_PREP_ITEMS.unlitCandle, 1);
    }
    // Quest items a stopped run left in the bank (a later step's bank trip deposits them): the resumed script needs them.
    for (const id of WATCHTOWER_QUEST_ITEMS) add(id, bank[id] ?? 0);
    add(WATCHTOWER_JANGERBERRIES, 1);
    let foodWant = 10;
    for (const fid of FOOD_TIERS) {
        if (foodWant <= 0) break;
        const avail = bank[fid] ?? 0;
        if (avail > 0) {
            const take = Math.min(avail, foodWant);
            out.push({ id: fid, amount: take });
            foodWant -= take;
        }
    }
    return out;
}

async function killAndLootUntil(
    q: QuestPrepHandle,
    label: string,
    npcNameRe: RegExp,
    dropId: number,
    area: { x: number; z: number; tol?: number },
    wantTotal: number,
    maxTicks = 400,
): Promise<boolean> {
    if (q.cnt(dropId) >= wantTotal) return true;
    await q.travel(label, { x: area.x, z: area.z, tol: area.tol ?? 3 });
    const deadline = q.s.tick() + maxTicks;
    const failedLootUntil = new Map<string, number>();
    while (q.cnt(dropId) < wantTotal && q.s.tick() < deadline) {
        await q.guard(label);
        const curTick = q.s.tick();
        const ground = (q.st()?.groundItems ?? [])
            .filter((g: any) =>
                g.id === dropId
                && Math.max(Math.abs(g.x - area.x), Math.abs(g.z - area.z)) <= 12
                && canSessionLootGroundItem(q.s, g)
                && (failedLootUntil.get(`${g.id}:${g.x}:${g.z}`) ?? 0) <= curTick,
            )[0];
        if (ground) {
            const before = q.cnt(dropId);
            const r: any = await q.s.bot.pickupItem(ground);
            if (!r?.success || !(await q.waitUntil(() => q.cnt(dropId) > before, 10))) {
                failedLootUntil.set(`${ground.id}:${ground.x}:${ground.z}`, q.s.tick() + (isOwnKillLootBlockedResult(r) ? 300 : 12));
            }
            continue;
        }
        const target = findNearestNpc(q, (n: any) => npcNameRe.test(n.name ?? ''));
        if (target) {
            await q.attackNpc(target);
            await q.waitUntil(
                () => (q.st()?.groundItems ?? []).some((g: any) =>
                    g.id === dropId
                    && Math.max(Math.abs(g.x - area.x), Math.abs(g.z - area.z)) <= 12
                    && canSessionLootGroundItem(q.s, g)
                    && (failedLootUntil.get(`${g.id}:${g.x}:${g.z}`) ?? 0) <= q.s.tick(),
                ) || q.hp() < 30,
                16,
            );
        } else {
            await q.waitTicks(2);
        }
    }
    return q.cnt(dropId) >= wantTotal;
}

/** Acquires any missing Watch Tower supplies strictly, equips gear, and stages the start pack at 2549,3120. */
export async function ensureWatchtowerPrep(q: QuestPrepHandle): Promise<void> {
    let bank = await openBankChecked(q, 'watchtower prep bank', { x: 2655, z: 3283 });
    await unequipAll(q);
    await depositAllExcept(q, new Set());
    bank = bankCounts(q.s);

    const owned: Record<number, number> = { ...bank };
    for (const it of q.inv()) owned[it.id] = (owned[it.id] ?? 0) + it.count;
    const miss = missingWatchtowerSupplies(owned);

    const melee = prepMeleeTier(q, bank);
    const gearIds: number[] = ([melee, HELMS, AMULETS, BODIES, LEGS] as ReadonlyArray<readonly number[]>)
        .map((tier) => tier.find((id) => (bank[id] ?? 0) > 0))
        .filter((id): id is number => id !== undefined);
    if ((bank[WATCHTOWER_PREP_ITEMS.antiDragonShield] ?? 0) > 0) gearIds.push(WATCHTOWER_PREP_ITEMS.antiDragonShield);

    if (watchtowerFastLocalOnly(miss)) {
        const localReqs: Array<{ id: number; amount: number }> = [];
        for (const gid of gearIds) localReqs.push({ id: gid, amount: 1 });
        if (miss.hasGrimyGuam) localReqs.push({ id: WATCHTOWER_PREP_ITEMS.grimyGuam, amount: 1 });
        if (miss.hasBatBones && !miss.needPestle && (bank[WATCHTOWER_PREP_ITEMS.groundBatBones] ?? 0) === 0) {
            localReqs.push({ id: WATCHTOWER_PREP_ITEMS.batBones, amount: 1 }, { id: WATCHTOWER_PREP_ITEMS.pestle, amount: 1 });
        }
        if (localReqs.length) await withdrawIdsChecked(q, localReqs);
        await closeBankChecked(q);
        if (miss.hasGrimyGuam && q.has(WATCHTOWER_PREP_ITEMS.grimyGuam)) {
            const slot = q.slot(WATCHTOWER_PREP_ITEMS.grimyGuam);
            if (slot !== undefined) {
                await q.s.direct({ type: 'useInventoryItem', slot, optionIndex: 1, reason: 'clean guam' });
                await q.waitUntil(() => q.has(WATCHTOWER_PREP_ITEMS.guam), 6);
            }
        }
        if (q.has(WATCHTOWER_PREP_ITEMS.batBones) && q.has(WATCHTOWER_PREP_ITEMS.pestle)) {
            await q.useOnItem(WATCHTOWER_PREP_ITEMS.pestle, WATCHTOWER_PREP_ITEMS.batBones);
            await q.waitUntil(() => q.has(WATCHTOWER_PREP_ITEMS.groundBatBones), 6);
        }
        for (const tier of [melee, HELMS, AMULETS, BODIES, LEGS, [WATCHTOWER_PREP_ITEMS.antiDragonShield]]) {
            await equipFirstOwned(q, tier);
        }
        bank = await openBankChecked(q, 'watchtower final pack bank', { x: 2655, z: 3283 });
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
        await withdrawIdsChecked(q, watchtowerPackRequest(bank));
        const needShopBuy = miss.needRopes > 0 || miss.needPickaxe || miss.foodCount < 10;
        if (needShopBuy && (bank[WATCHTOWER_PREP_ITEMS.coins] ?? 0) > q.cnt(WATCHTOWER_PREP_ITEMS.coins)) {
            const extraCoins = Math.min(2000 - q.cnt(WATCHTOWER_PREP_ITEMS.coins), (bank[WATCHTOWER_PREP_ITEMS.coins] ?? 0) - q.cnt(WATCHTOWER_PREP_ITEMS.coins));
            if (extraCoins > 0) await withdrawIdsChecked(q, [{ id: WATCHTOWER_PREP_ITEMS.coins, amount: extraCoins }]);
        }
        if (miss.needRopes > 0 || miss.needPickaxe) {
            await fromBank(q, () => q.travel('to ardy aemad', { x: 2613, z: 3294, tol: 2 }));
            await buyFromNpcShop(q, /^(aemad|kortan)$/i, [
                ...(miss.needRopes > 0 ? [{ id: WATCHTOWER_PREP_ITEMS.rope, pattern: /^rope$/i, wantTotal: miss.needRopes }] : []),
                ...(miss.needPickaxe ? [{ id: 1265, pattern: /bronze pickaxe/i, wantTotal: 1 }] : []),
            ]);
        }
        if (miss.foodCount < 10) {
            await fromBank(q, () => q.travel('to ardy baker', { x: 2655, z: 3311, tol: 2 }));
            await buyFromNpcShop(q, /^baker$/i, [{ id: 1891, pattern: /^cake$/i, wantTotal: 8 }]);
        }
        await closeBankChecked(q);
    } else {
        if (miss.hasGrimyGuam) {
            await withdrawIdsChecked(q, [{ id: WATCHTOWER_PREP_ITEMS.grimyGuam, amount: 1 }]);
            await closeBankChecked(q);
            const slot = q.slot(WATCHTOWER_PREP_ITEMS.grimyGuam);
            if (slot !== undefined) {
                await q.s.direct({ type: 'useInventoryItem', slot, optionIndex: 1, reason: 'clean guam' });
                await q.waitUntil(() => q.has(WATCHTOWER_PREP_ITEMS.guam), 6);
            }
            bank = await openBankChecked(q, 'post clean guam bank', { x: 2655, z: 3283 });
            await depositAllExcept(q, new Set());
            bank = bankCounts(q.s);
        }

        if (miss.hasBatBones && !miss.needPestle && (bank[WATCHTOWER_PREP_ITEMS.groundBatBones] ?? 0) === 0) {
            await withdrawIdsChecked(q, [
                { id: WATCHTOWER_PREP_ITEMS.batBones, amount: 1 },
                { id: WATCHTOWER_PREP_ITEMS.pestle, amount: 1 },
            ]);
            await closeBankChecked(q);
            await q.useOnItem(WATCHTOWER_PREP_ITEMS.pestle, WATCHTOWER_PREP_ITEMS.batBones);
            await q.waitUntil(() => q.has(WATCHTOWER_PREP_ITEMS.groundBatBones), 6);
            bank = await openBankChecked(q, 'post grind bat bones bank', { x: 2655, z: 3283 });
            await depositAllExcept(q, new Set());
            bank = bankCounts(q.s);
        }

        const needAemad = miss.needVialWater || miss.needRopes > 0 || miss.needPickaxe;
        if (needAemad || miss.foodCount < 10) {
            await withdrawIdsChecked(q, [{ id: WATCHTOWER_PREP_ITEMS.coins, amount: Math.min(2000, bank[WATCHTOWER_PREP_ITEMS.coins] ?? 0) }]);
            if (needAemad) {
                await fromBank(q, () => q.travel('to ardy aemad', { x: 2613, z: 3294, tol: 2 }));
                await buyFromNpcShop(q, /^(aemad|kortan)$/i, [
                    ...(miss.needVialWater ? [{ id: WATCHTOWER_PREP_ITEMS.vialWater, pattern: /^vial of water$/i, wantTotal: 1 }] : []),
                    ...(miss.needRopes > 0 ? [{ id: WATCHTOWER_PREP_ITEMS.rope, pattern: /^rope$/i, wantTotal: miss.needRopes }] : []),
                    ...(miss.needPickaxe ? [{ id: 1265, pattern: /bronze pickaxe/i, wantTotal: 1 }] : []),
                ]);
                if (miss.needVialWater && q.cnt(WATCHTOWER_PREP_ITEMS.vialWater) < 1) {
                    await buyVialsOfWaterWithFallback(q, 1);
                }
            }
            if (miss.foodCount < 10) {
                await fromBank(q, () => q.travel('to ardy baker', { x: 2655, z: 3311, tol: 2 }));
                await buyFromNpcShop(q, /^baker$/i, [
                    { id: 1891, pattern: /^cake$/i, wantTotal: 8 },
                ]);
            }
            await closeBankChecked(q);
            bank = await openBankChecked(q, 'post ardy shops bank', { x: 2655, z: 3283 });
            await depositAllExcept(q, new Set());
            bank = bankCounts(q.s);
        }

        if (WATCHTOWER_LIT_LIGHTS.every((id) => (bank[id] ?? 0) === 0) && !((bank[WATCHTOWER_PREP_ITEMS.unlitCandle] ?? 0) > 0 && (bank[WATCHTOWER_PREP_ITEMS.tinderbox] ?? 0) > 0)) {
            await closeBankChecked(q);
            await pickupGroundItem(q, 'monastery lit candle', WATCHTOWER_PREP_ITEMS.litCandle, { x: 2598, z: 3211, tol: 2 }, 1, 60);
            bank = await openBankChecked(q, 'post candle bank', { x: 2655, z: 3283 });
            await depositAllExcept(q, new Set());
            bank = bankCounts(q.s);
        }

        if ((bank[WATCHTOWER_PREP_ITEMS.deathRune] ?? 0) === 0) {
            await closeBankChecked(q);
            await pickupGroundItem(q, 'swamp death rune', WATCHTOWER_PREP_ITEMS.deathRune, { x: 2500, z: 2967, tol: 2 }, 1, 60);
            bank = await openBankChecked(q, 'post death rune bank', { x: 2655, z: 3283 });
            await depositAllExcept(q, new Set());
            bank = bankCounts(q.s);
        }

        if ((bank[WATCHTOWER_PREP_ITEMS.groundBatBones] ?? 0) === 0) {
            // The bat fight's weapon (bench extra:watchtower-prep-bat-sword: the adamant sword over the mithril scimitar).
            const wep = prepMeleeTier(q, bank).find((id) => (bank[id] ?? 0) > 0);
            await withdrawIdsChecked(q, [
                ...(wep ? [{ id: wep, amount: 1 }] : []),
                ...(bank[WATCHTOWER_PREP_ITEMS.pestle] ? [{ id: WATCHTOWER_PREP_ITEMS.pestle, amount: 1 }] : []),
                ...(bank[WATCHTOWER_PREP_ITEMS.batBones] ? [{ id: WATCHTOWER_PREP_ITEMS.batBones, amount: 1 }] : []),
            ]);
            await closeBankChecked(q);
            if (wep) await equipFirstOwned(q, [wep]);
            if (!q.has(WATCHTOWER_PREP_ITEMS.pestle)) {
                await q.travel('to jatix pestle', { x: 2899, z: 3427, tol: 2 });
                await buyFromNpcShop(q, /^jatix$/i, [{ id: WATCHTOWER_PREP_ITEMS.pestle, pattern: /pestle and mortar/i, wantTotal: 1 }]);
            }
            if (!q.has(WATCHTOWER_PREP_ITEMS.batBones)) {
                await killAndLootUntil(q, 'coal trucks giant bats', /giant bat/i, WATCHTOWER_PREP_ITEMS.batBones, { x: 2588, z: 3490, tol: 3 }, 1, 240);
            }
            await q.useOnItem(WATCHTOWER_PREP_ITEMS.pestle, WATCHTOWER_PREP_ITEMS.batBones);
            await q.waitUntil(() => q.has(WATCHTOWER_PREP_ITEMS.groundBatBones), 6);
            bank = await openBankChecked(q, 'post bat bones bank', { x: 2655, z: 3283 });
            await depositAllExcept(q, new Set());
            bank = bankCounts(q.s);
        }

        if ((bank[WATCHTOWER_PREP_ITEMS.goldBar] ?? 0) === 0) {
            const mining = q.s.sdk.getSkill?.('Mining')?.baseLevel ?? 1;
            const stock = Object.entries(bank).map(([id, count]) => ({ id: Number(id), count }));
            const pickId = bestMiningPickaxe(stock, { mining }).current?.item.id ?? PICK_TIERS.find((id) => (bank[id] ?? 0) > 0) ?? 1265;
            await withdrawIdsChecked(q, [{ id: pickId, amount: 1 }]);
            await fromBank(q, () => q.travel('to al kharid gold wt', { x: 3294, z: 3287, tol: 3 }));
            const goldDeadline = q.s.tick() + GOLD_ORE_TICKS;
            const pickHeld = () => PICK_TIERS.some((id) => q.has(id) || (q.st()?.equipment ?? []).some((e: any) => e?.id === id));
            while (!q.has(WATCHTOWER_PREP_ITEMS.goldOre)) {
                const stop = goldOreStop({ tick: q.s.tick(), deadline: goldDeadline, mining: q.s.sdk.getSkill?.('Mining')?.baseLevel ?? 1, pick: pickHeld() });
                if (stop) await q.fail(stop);
                const rock = q.findLoc((l: any) => (l.id === 2098 || l.id === 2099) && l.reachable !== false);
                if (rock) await q.opLoc(rock, 1);
                await q.waitUntil(() => q.has(WATCHTOWER_PREP_ITEMS.goldOre), 12);
            }
            await q.walk('to al kharid furnace wt', [{ x: 3274, z: 3186, tol: 2 }]);
            const fur = q.findLoc((l: any) => /furnace/i.test(l.name ?? '')) ?? { id: 11666, x: 3276, z: 3186 };
            await q.useOnLoc(WATCHTOWER_PREP_ITEMS.goldOre, fur);
            await q.waitUntil(() => q.has(WATCHTOWER_PREP_ITEMS.goldBar), 10);
            bank = await openBankChecked(q, 'post wt gold bar bank', { x: 2655, z: 3283 });
            await depositAllExcept(q, new Set());
            bank = bankCounts(q.s);
        }

        if ((bank[WATCHTOWER_PREP_ITEMS.guam] ?? 0) === 0) {
            const deadline = q.s.tick() + 2200;
            while ((bank[WATCHTOWER_PREP_ITEMS.guam] ?? 0) === 0 && ((bank[WATCHTOWER_PREP_ITEMS.grimyGuam] ?? 0) > 0 || q.s.tick() < deadline)) {
                if ((bank[WATCHTOWER_PREP_ITEMS.grimyGuam] ?? 0) > 0) {
                    await withdrawIdsChecked(q, [{ id: WATCHTOWER_PREP_ITEMS.grimyGuam, amount: 1 }]);
                    await closeBankChecked(q);
                    const gSlot = q.slot(WATCHTOWER_PREP_ITEMS.grimyGuam);
                    if (gSlot !== undefined) {
                        await q.s.direct({ type: 'useInventoryItem', slot: gSlot, optionIndex: 1, reason: 'clean guam' });
                        await q.waitUntil(() => q.has(WATCHTOWER_PREP_ITEMS.guam), 6);
                    }
                    bank = await openBankChecked(q, 'post guam clean bank', { x: 2655, z: 3283 });
                    await depositAllExcept(q, new Set());
                    bank = bankCounts(q.s);
                    break;
                }
                await closeBankChecked(q);
                await runGenericCombatSession(q.s as any, {
                    target: 'druid',
                    cap: Math.max(400, deadline - q.s.tick()),
                    maximum: 200,
                    env: { RECONCILE_LOADOUT: '1', BANK_PACK: '1' },
                    stop: () =>
                        q.has(WATCHTOWER_PREP_ITEMS.guam)
                        || q.has(WATCHTOWER_PREP_ITEMS.grimyGuam)
                        || (q.st()?.bank?.items ?? []).some((b: any) =>
                            (b.id === WATCHTOWER_PREP_ITEMS.guam || b.id === WATCHTOWER_PREP_ITEMS.grimyGuam) && b.count > 0),
                });
                await closeBankChecked(q);
                if ((q.pos()?.worldZ ?? 0) >= 6400) {
                    const exitWps = (q.pos()?.worldX ?? 0) >= 2905
                        ? [...TAVERLEY_ROUTE.GATE_CORRIDOR].reverse().map((wp) => ({ x: wp.x, z: wp.z, tol: 4 }))
                        : [];
                    await q.walk('taverley ladder exit', [...exitWps, { x: TAVERLEY_ROUTE.LADDER_UP.x, z: TAVERLEY_ROUTE.LADDER_UP.z, tol: 2 }]);
                    for (let i = 0; i < 4 && (q.pos()?.worldZ ?? 0) >= 6400; i++) {
                        const ladder = q.findLoc((l: any) => l.id === TAVERLEY_ROUTE.LADDER_UP.id && /ladder/i.test(l.name ?? ''));
                        if (ladder) await q.opLoc(ladder, q.opIndex(ladder, /climb-up/i));
                        await q.waitUntil(() => (q.pos()?.worldZ ?? 0) < 6400, 10);
                    }
                }
                if (q.has(WATCHTOWER_PREP_ITEMS.grimyGuam)) {
                    const gSlot = q.slot(WATCHTOWER_PREP_ITEMS.grimyGuam);
                    if (gSlot !== undefined) {
                        await q.s.direct({ type: 'useInventoryItem', slot: gSlot, optionIndex: 1, reason: 'clean guam' });
                        await q.waitUntil(() => q.has(WATCHTOWER_PREP_ITEMS.guam), 6);
                    }
                }
                bank = await openBankChecked(q, 'post guam bank', { x: 2655, z: 3283 });
                await unequipAll(q);
                await depositAllExcept(q, new Set());
                bank = bankCounts(q.s);
            }
            if ((bank[WATCHTOWER_PREP_ITEMS.guam] ?? 0) === 0) {
                await q.fail('watchtower-prep failed to acquire clean guam');
            }
        }

        // Equip best gear (including mandatory Anti-dragon shield 1540) and stage Watchtower start pack.
        // The bat fight leaves its weapon worn, so take from the bank only the gear that is not worn or held yet.
        const wornNow = (id: number) => (q.st()?.equipment ?? []).some((e: any) => e?.id === id);
        await withdrawIdsChecked(q, gearIds.filter((id) => !wornNow(id) && !q.has(id)).map((id) => ({ id, amount: 1 })));
        await closeBankChecked(q);
        for (const tier of [melee, HELMS, AMULETS, BODIES, LEGS, [WATCHTOWER_PREP_ITEMS.antiDragonShield]]) {
            await equipFirstOwned(q, tier);
        }

        bank = await openBankChecked(q, 'watchtower final pack bank', { x: 2655, z: 3283 });
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
        await withdrawIdsChecked(q, watchtowerPackRequest(bank));
        await closeBankChecked(q);
    }

    // Light unlit candle if that is what the bank held.
    if (WATCHTOWER_LIT_LIGHTS.every((id) => !q.has(id)) && q.has(WATCHTOWER_PREP_ITEMS.unlitCandle) && q.has(WATCHTOWER_PREP_ITEMS.tinderbox)) {
        await q.useOnItem(WATCHTOWER_PREP_ITEMS.tinderbox, WATCHTOWER_PREP_ITEMS.unlitCandle);
        await q.waitUntil(() => q.has(WATCHTOWER_PREP_ITEMS.litCandle), 6);
    }

    const prayBase = q.s.sdk.getSkill?.('Prayer')?.baseLevel ?? 1;
    const prayPts = q.st()?.prayers?.prayerPoints ?? q.s.sdk.getSkill?.('Prayer')?.level ?? prayBase;
    if (prayBase >= 43 && prayPts <= Math.min(43, Math.floor(prayBase * 0.6))) {
        await q.travel('monastery prayer recharge', { x: 2604, z: 3208, tol: 2 });
        const altar = q.findLoc((l: any) => /altar/i.test(l.name ?? ''));
        if (altar) {
            await q.opLoc(altar, 1);
            await q.waitTicks(2);
        }
    }
    await q.travel('to watchtower start', { x: 2549, z: 3120, tol: 2 });
}

export async function runWatchtowerPrep(cap = 2400, account?: string, existingSession?: Session): Promise<void> {
    const openQuest = await resolveOpenQuest();
    const q = await openQuest({
        cap,
        eatAt: 50,
        ...(account ? { name: account } : {}),
        ...(existingSession ? { session: existingSession } : {}),
    });
    try {
        await ensureWatchtowerPrep(q);
        if (existingSession) return;
        await q.end(true, 'watchtower-prep');
    } catch (e) {
        if (existingSession) throw e;
        await q.fail(String(e));
    }
}

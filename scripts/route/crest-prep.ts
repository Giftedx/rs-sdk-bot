// Strict Family Crest preparation: acquires and banks cooked shrimps (315), cooked bass (365),
// and 2x perfect gold bars (2365) from Witchaven Dungeon for sweep('crest', 'Family Crest').
// Usage: bun scripts/route/crest-prep.ts <account>
import { gameTextWatch } from '../../packages/core/src/game-messages';
import type { Session } from '../../packages/core/src/inprocess';
import { isLocalServer } from '../../packages/core/src/localserver';
import { isShopItemDrained } from '../../packages/core/src/shop-memory';
import { readShopSeen, type ShopSeen } from '../../packages/core/src/shop-seen';
import {
    bankCounts,
    buyFromNpcShop,
    closeBankChecked,
    depositAllExcept,
    openBankChecked,
    withdrawIdsChecked,
    type QuestPrepHandle,
} from '../../packages/workers/src/quest/prep-utils';
import { openQuest } from '../generated/quest-lib';
import { LEGENDS_GEM_PAIRS } from '../../packages/workers/src/quest/legends-helpers';
import { questFlags } from '../../packages/core/src/quest-status';
import { offlineWaitMs, waitOfflineText } from '../../packages/core/src/wait-offline';

export const CREST_PREP_ITEMS = {
    coins: 995,
    smallNet: 303,
    bigNet: 305,
    rawShrimp: 317,
    shrimp: 315,
    rawBass: 363,
    bass: 365,
    rawTuna: 359,
    tuna: 361,
    rawSwordfish: 371,
    swordfish: 373,
    harpoon: 311,
    perfectOre: 446,
    perfectBar: 2365,
    uncutRuby: 1619,
    ruby: 1603,
    chisel: 1755,
    antipoison3: 175,
    ringMould: 1592,
    neckMould: 1597,
    law: 563,
    air: 556,
    water: 555,
    earth: 557,
    fire: 554,
    death: 560,
} as const;

const CREST_ANTI_IDS = [2446, 175, 177, 179] as const;

const PICKS = [1275, 1271, 1273, 1269, 1267, 1265] as const;
const FOOD_TIERS = [385, 379, 373, 365, 361, 329, 333] as const;
const JUNK_NET_DROPS = new Set([321, 353, 341, 401, 405, 407, 1059, 1061, 685]);
const SHILO_GEM_JUNK = new Set([1625, 1627, 1629, 1623, 1621, 1617]);

// The Shilo gems the ruby search drops: every SHILO_GEM_JUNK gem but, while Legends Quest is not complete, one of each
// gem that Legends cuts and that the bank holds neither cut nor uncut, leaving a slot to mine the ruby. The final
// bank pass banks the kept gems, and Legends' Shilo bank pass cuts them before it mines more (legends-prep.ts).
export function shiloGemDrops<T extends { id: number }>(pack: readonly T[], banked: (id: number) => number, legendsDone: boolean): T[] {
    const kept = new Set<number>();
    const drops = pack.filter(it => {
        if (!SHILO_GEM_JUNK.has(it.id)) return false;
        const pair = LEGENDS_GEM_PAIRS.find(([, uncut]) => uncut === it.id);
        if (legendsDone || !pair || kept.has(it.id) || banked(pair[0]) + banked(pair[1]) > 0) return true;
        kept.add(it.id);
        return false;
    });
    if (pack.length >= 28 && !drops.length && !pack.some(it => it.id === CREST_PREP_ITEMS.uncutRuby || it.id === CREST_PREP_ITEMS.ruby)) {
        const spare = pack.find(it => JUNK_NET_DROPS.has(it.id)) ?? pack.find(it => kept.has(it.id));
        if (spare) drops.push(spare);
    }
    return drops;
}

const CATHERBY_BANK = { x: 2809, z: 3441, level: 0 } as const;
const FALADOR_WEST_BANK = { x: 2946, z: 3368, level: 0 } as const;
const FALADOR_GENERAL_STORE = { x: 2956, z: 3387, level: 0 } as const;
const ARDY_NORTH_BANK = { x: 2616, z: 3333, level: 0 } as const;
const AL_KHARID_BANK = { x: 3269, z: 3167, level: 0 } as const;
const ARDY_FURNACE = { x: 2601, z: 3310, level: 0 } as const;
const DOMMIK_CRAFTING = { x: 3322, z: 3193, level: 0 } as const;
const BRIMHAVEN_ALFONSE = { x: 2793, z: 3188, level: 0 } as const;
const BRIMHAVEN_HAJEDY = { x: 2779, z: 3211, level: 0 } as const;
const SHILO_VIGROY = { x: 2834, z: 2954, level: 0 } as const;
const SHILO_GEM_ROCKS = { x: 2823, z: 3001, level: 0 } as const;
const YANILLE_MAGIC_DOOR = { x: 2584, z: 3087, level: 0 } as const;

export type CrestPrepHandle = QuestPrepHandle & {
    teleport?: (label: string, comp: string, x: number, z: number) => Promise<void>;
    canCast?: (comp: string) => boolean;
};

export const CREST_COIN_SELLABLES = [
    { id: 1115, reserve: 2 }, // Iron platebody (keep 2 for downstream magic splash)
    { id: 847, reserve: 1 },  // Willow longbow
    { id: 58, reserve: 0 },   // Willow longbow (u)
] as const;

export interface CrestCoinBudgetInput {
    haveShrimp: boolean;
    haveBass: boolean;
    haveTuna: boolean;
    haveSwordfish: boolean;
    haveAnti: number;
    buyFishAtAlfonse: boolean;
    needGuildRunes: boolean;
    needLaw: number;
    needDeath: number;
    needElemental: number;
    needMineRuby?: boolean;
}

/** Computes coins required across Harry, Brimhaven ship/Alfonse/Jiminua, Magic Guild runes, Shilo carts, and quest-crest tolls. */
export function planCrestCoinBudget(input: CrestCoinBudgetInput): number {
    const harry = (input.haveShrimp ? 0 : 10) + (input.haveBass ? 0 : 25) + (!input.buyFishAtAlfonse && (!input.haveTuna || !input.haveSwordfish) ? 10 : 0);
    const karamja = input.haveAnti < 2 ? 30 + (2 - input.haveAnti) * 200 + (input.buyFishAtAlfonse ? 100 : 0) : 0;
    const guild = input.needGuildRunes ? input.needLaw * 300 + input.needDeath * 220 + input.needElemental * 8 : 0;
    const shilo = input.needMineRuby ? 400 : 0;
    return Math.max(500, harry + karamja + guild + shilo + 350);
}

async function closeAnyDialog(q: QuestPrepHandle): Promise<void> {
    for (let i = 0; i < 6 && q.dialogOpen(); i++) {
        await q.s.direct({ type: 'closeModal', reason: 'crest-prep close dialog' });
        await q.waitTicks(1);
    }
}

async function topUpCoinsAtFaladorStore(
    q: CrestPrepHandle,
    targetCoins: number,
    entryBank: { x: number; z: number; level: number } | undefined,
    bank: Record<number, number>,
): Promise<Record<number, number>> {
    const sellBank = entryBank ?? FALADOR_WEST_BANK;
    let curBank = bank;
    for (let trip = 0; trip < 4 && q.cnt(CREST_PREP_ITEMS.coins) + (curBank[CREST_PREP_ITEMS.coins] ?? 0) < targetCoins; trip++) {
        const freeSlots = Math.max(0, 27 - q.inv().filter((i: any) => i.id !== CREST_PREP_ITEMS.coins).length);
        const toSell: Array<{ id: number; amount: number }> = [];
        let slots = freeSlots;
        for (const spec of CREST_COIN_SELLABLES) {
            if (slots <= 0) break;
            const avail = Math.max(0, (curBank[spec.id] ?? 0) - spec.reserve);
            const take = Math.min(slots, avail);
            if (take > 0) {
                toSell.push({ id: spec.id, amount: take });
                slots -= take;
            }
        }
        if (!toSell.length) break;
        await withdrawIdsChecked(q, toSell);
        await closeBankChecked(q);

        await q.travel('to falador general store', { x: FALADOR_GENERAL_STORE.x, z: FALADOR_GENERAL_STORE.z, tol: 2 });
        for (let attempt = 0; attempt < 4 && !q.st()?.shop?.isOpen; attempt++) {
            await q.guard('open falador general store');
            await q.s.bot.openShop(/^shop\s*(?:keeper|assistant)$/i).catch(() => undefined);
            await q.waitUntil(() => Boolean(q.st()?.shop?.isOpen), 8);
        }
        if (!q.st()?.shop?.isOpen) await q.fail('crest-prep failed opening Falador General Store');
        for (const { id } of toSell) {
            const count = q.cnt(id);
            const item = q.inv().find((i: any) => i.id === id);
            if (item && count > 0) {
                const pat = new RegExp(`^${String(item.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
                await q.s.bot.sellToShop(pat, count).catch(() => undefined);
                await q.waitTicks(1);
            }
        }
        if (q.st()?.shop?.isOpen) {
            await q.s.bot.closeShop();
            await q.waitUntil(() => !q.st()?.shop?.isOpen, 6);
        }

        curBank = await openBankChecked(q, 'crest-prep bank after coin sale', sellBank);
        await depositAllExcept(q, new Set([CREST_PREP_ITEMS.coins]));
        curBank = bankCounts(q.s);
        console.log(`CREST_PREP_COINS_TOPUP ${JSON.stringify({ trip: trip + 1, held: q.cnt(CREST_PREP_ITEMS.coins), bank: curBank[CREST_PREP_ITEMS.coins] ?? 0, target: targetCoins })}`);
    }
    return curBank;
}

async function enterYanilleMagicGuild(q: QuestPrepHandle): Promise<void> {
    if (q.lvl() === 0) {
        const inside0 = (q.pos()?.worldX ?? 0) >= 2585 && (q.pos()?.worldX ?? 0) <= 2596 && (q.pos()?.worldZ ?? 0) >= 3082 && (q.pos()?.worldZ ?? 0) <= 3093;
        if (!inside0) {
            await q.travel('to magic guild door', { x: YANILLE_MAGIC_DOOR.x, z: YANILLE_MAGIC_DOOR.z, tol: 0 });
            for (let i = 0; i < 6 && (q.pos()?.worldX ?? 0) < 2585; i++) {
                await q.guard('magic guild door');
                const door = q.findLoc((l: any) => (l.id === 1600 || l.id === 1601 || /magic/i.test(l.name ?? '') || /door/i.test(l.name ?? '')) && l.x === 2584 && Math.abs(l.z - 3087) <= 1);
                if (door) await q.opLoc(door, q.opIndex(door, /open/i) || 1);
                await q.waitUntil(() => (q.pos()?.worldX ?? 0) >= 2585, 8);
            }
            if ((q.pos()?.worldX ?? 0) < 2585) await q.fail('crest-prep magic guild entry failed');
        }
        await q.walk('to magic guild stairs', [{ x: 2590, z: 3089, tol: 1 }]);
        for (let i = 0; i < 6 && q.lvl() === 0; i++) {
            await q.guard('magic guild stairs up');
            const stair = q.findLoc((l: any) => (l.id === 1722 || /stair/i.test(l.name ?? '')) && l.distance <= 6) ?? { id: 1722, x: 2590, z: 3089 };
            await q.opLoc(stair, q.opIndex(stair, /climb-up/i) || 1);
            await q.waitUntil(() => q.lvl() === 1, 8);
        }
        if (q.lvl() !== 1) await q.fail('crest-prep magic guild stairs up failed');
    }
    await q.walk('to magic store owner', [{ x: 2595, z: 3087, tol: 2 }]);
}

async function dropJunk(q: QuestPrepHandle): Promise<void> {
    if (q.inv().length < 23) return;
    for (const it of q.inv()) {
        if (!JUNK_NET_DROPS.has(it.id)) continue;
        await q.s.bot.dropItem(it as any).catch(() => undefined);
        await q.waitTicks(1);
    }
}

async function fishAtSpot(
    q: QuestPrepHandle,
    rawId: number,
    wantCount: number,
    spotOp: RegExp,
    pairOp: RegExp,
    spotCoord: { x: number; z: number },
): Promise<void> {
    if (q.cnt(rawId) >= wantCount) return;
    if (q.cheb(spotCoord.x, spotCoord.z) > 12) {
        await q.travel(`to spot ${rawId}`, { x: spotCoord.x, z: spotCoord.z, tol: 4 });
    }
    const beachSpots = [spotCoord, { x: 2847, z: 3429 }, { x: 2855, z: 3424 }, { x: 2837, z: 3431 }];
    let searchIdx = 0;
    const deadline = q.s.tick() + 600;
    let lastCastTick = -999;
    let lastXp = q.xp('Fishing');
    while (q.cnt(rawId) < wantCount && q.s.tick() < deadline) {
        await q.guard(`fish ${rawId}`);
        await closeAnyDialog(q);
        await dropJunk(q);
        const curXp = q.xp('Fishing');
        if (curXp > lastXp) {
            lastXp = curXp;
            lastCastTick = q.s.tick();
        }
        const spot = (q.st()?.nearbyNpcs ?? [])
            .filter((n: any) =>
                /fishing spot/i.test(n.name ?? '') &&
                (n.optionsWithIndex ?? []).some((o: any) => spotOp.test(o.text)) &&
                (n.optionsWithIndex ?? []).some((o: any) => pairOp.test(o.text)),
            )
            .sort((a: any, b: any) => a.distance - b.distance)[0];
        if (!spot) {
            const nextSpot = beachSpots[++searchIdx % beachSpots.length]!;
            await q.walk(`find spot ${rawId}`, [{ x: nextSpot.x, z: nextSpot.z, tol: 2 }]);
            await q.waitTicks(1);
            continue;
        }
        const anim = q.st()?.player?.anim ?? -1;
        if (anim > 0 && spot.distance <= 2 && q.s.tick() - lastCastTick < 24) {
            await q.waitTicks(2);
            continue;
        }
        const op = (spot.optionsWithIndex ?? []).find((o: any) => spotOp.test(o.text))?.opIndex ?? 1;
        lastCastTick = q.s.tick();
        await q.s.direct({ type: 'interactNpc', npcIndex: spot.index, optionIndex: op, reason: `crest-prep fish ${rawId}` });
        await q.waitUntil(() => q.cnt(rawId) >= wantCount || q.xp('Fishing') > curXp || q.dialogOpen(), 16);
    }
    if (q.cnt(rawId) < wantCount) await q.fail(`crest-prep failed to catch raw ${rawId}`);
}

async function fishHarpoonCatherby(q: QuestPrepHandle, needTuna: boolean, needSwordfish: boolean): Promise<void> {
    const done = () =>
        (!needTuna || q.cnt(CREST_PREP_ITEMS.rawTuna) + q.cnt(CREST_PREP_ITEMS.tuna) >= 1) &&
        (!needSwordfish || q.cnt(CREST_PREP_ITEMS.rawSwordfish) + q.cnt(CREST_PREP_ITEMS.swordfish) >= 1);
    if (done()) return;
    await q.travel('to harpoon spot', { x: 2845, z: 3431, tol: 4 });
    const deadline = q.s.tick() + 600;
    let lastCastTick = -999;
    let lastXp = q.xp('Fishing');
    while (!done() && q.s.tick() < deadline) {
        await q.guard('fish harpoon');
        await closeAnyDialog(q);
        await dropJunk(q);
        const curXp = q.xp('Fishing');
        if (curXp > lastXp) {
            lastXp = curXp;
            lastCastTick = q.s.tick();
        }
        const anim = q.st()?.player?.anim ?? -1;
        if (anim > 0 && q.s.tick() - lastCastTick < 24) {
            await q.waitTicks(2);
            continue;
        }
        const spot = (q.st()?.nearbyNpcs ?? [])
            .filter((n: any) =>
                /fishing spot/i.test(n.name ?? '') &&
                (n.optionsWithIndex ?? []).some((o: any) => /^harpoon$/i.test(o.text)) &&
                (n.optionsWithIndex ?? []).some((o: any) => /^cage$/i.test(o.text)),
            )
            .sort((a: any, b: any) => a.distance - b.distance)[0];
        if (!spot) {
            await q.waitTicks(2);
            continue;
        }
        const op = (spot.optionsWithIndex ?? []).find((o: any) => /^harpoon$/i.test(o.text))?.opIndex ?? 2;
        lastCastTick = q.s.tick();
        await q.s.direct({ type: 'interactNpc', npcIndex: spot.index, optionIndex: op, reason: 'crest-prep harpoon' });
        await q.waitUntil(() => done() || q.xp('Fishing') > curXp || q.dialogOpen(), 16);
    }
    if (!done()) await q.fail('crest-prep failed to harpoon tuna/swordfish');
}

async function cookAtCatherby(q: QuestPrepHandle, pairs: ReadonlyArray<{ rawId: number; cookedId: number }>): Promise<void> {
    const todo = pairs.filter((p) => q.cnt(p.rawId) > 0 && q.cnt(p.cookedId) < 1);
    if (!todo.length) return;
    if (q.cheb(2818, 3443) > 8) {
        await q.travel('to catherby range door', { x: 2816, z: 3437, tol: 1 });
        const door = q.findLoc((l: any) => /door/i.test(l.name ?? '') && l.x === 2816 && l.z === 3438);
        if (door && (door.optionsWithIndex ?? []).some((o: any) => /^open$/i.test(o.text))) {
            await q.opLoc(door, q.opIndex(door, /^open$/i));
            await q.waitTicks(2);
        }
        await q.walk('to catherby range', [{ x: 2818, z: 3443, tol: 1 }]);
    }
    const range = () => q.findLoc((l: any) => /^range$/i.test(l.name ?? '') && l.distance <= 6);
    for (const { rawId, cookedId } of todo) {
        while (q.cnt(rawId) > 0 && q.cnt(cookedId) < 1) {
            await q.guard(`cook ${rawId}`);
            await closeAnyDialog(q);
            const before = q.cnt(rawId);
            const r = range();
            if (!r) {
                await q.waitTicks(2);
                continue;
            }
            await q.useOnLoc(rawId, r);
            await q.waitUntil(() => q.cnt(rawId) < before, 10);
        }
    }
}

async function pullLeverMsg(q: QuestPrepHandle, label: string, lx: number, lz: number, expectMsg: RegExp): Promise<void> {
    await q.walk(`to ${label}`, [{ x: lx, z: lz, tol: 1 }]);
    const matched = gameTextWatch(() => q.st()?.gameMessages, expectMsg);
    for (let i = 0; i < 6 && !matched(); i++) {
        await q.guard(label);
        const l = q.findLoc((k: any) => k.x === lx && k.z === lz && /lever/i.test(k.name ?? '')) ?? { id: 2421, x: lx, z: lz };
        await q.opLoc(l, 1);
        await q.waitUntil(matched, 10);
    }
    if (!matched()) await q.fail(`crest-prep ${label} lever failed`);
}

async function passWitchavenDoor(q: QuestPrepHandle, label: string, dx: number, dz: number, sx: number, sz: number, passed: () => boolean): Promise<void> {
    if (passed()) return;
    await q.walk(`to ${label}`, [{ x: sx, z: sz, tol: 0 }]);
    for (let i = 0; i < 6 && !passed(); i++) {
        await q.guard(label);
        const d = q.findLoc((k: any) => k.x === dx && k.z === dz && /door/i.test(k.name ?? '')) ?? { id: 2429, x: dx, z: dz };
        await q.opLoc(d, 1);
        await q.waitUntil(passed, 10);
    }
    if (!passed()) await q.fail(`crest-prep ${label} door failed`);
}

async function acquirePerfectBars(q: QuestPrepHandle, needBars: number): Promise<void> {
    if (needBars <= 0) return;
    const needOre = Math.max(0, needBars - q.cnt(CREST_PREP_ITEMS.perfectOre));
    if (needOre > 0) {
        await q.travel('to witchaven ladder', { x: 2696, z: 3283, tol: 1 });
        for (let i = 0; i < 6 && (q.pos()?.worldZ ?? 0) < 9000; i++) {
            await q.guard('witchaven ladder down');
            const l = q.findLoc((k: any) => k.id === 1754 && k.distance <= 6) ?? { id: 1754, x: 2696, z: 3282 };
            await q.opLoc(l, q.opIndex(l, /climb-down/i));
            await q.waitUntil(() => (q.pos()?.worldZ ?? 0) > 9000, 12);
        }
        if ((q.pos()?.worldZ ?? 0) < 9000) await q.fail('crest-prep witchaven ladder down failed');

        await pullLeverMsg(q, 'leverg UP', 2722, 9710, /now up/i);
        await passWitchavenDoor(q, 'door g2h1 in', 2722, 9671, 2722, 9672, () => (q.pos()?.worldZ ?? 0) <= 9671);
        await pullLeverMsg(q, 'leverh UP', 2724, 9669, /now up/i);
        await passWitchavenDoor(q, 'door h2 out', 2719, 9671, 2719, 9671, () => (q.pos()?.worldZ ?? 0) >= 9672);
        await pullLeverMsg(q, 'leverg DOWN', 2722, 9710, /now down/i);
        await passWitchavenDoor(q, 'door h2g1 in', 2723, 9711, 2723, 9710, () => (q.pos()?.worldZ ?? 0) >= 9711);
        await pullLeverMsg(q, 'leveri UP', 2722, 9718, /now up/i);
        await passWitchavenDoor(q, 'door h2g1 out', 2723, 9711, 2723, 9711, () => (q.pos()?.worldZ ?? 0) <= 9710);
        await pullLeverMsg(q, 'leverg UP 2', 2722, 9710, /now up/i);
        await passWitchavenDoor(q, 'door h2 in', 2719, 9671, 2719, 9672, () => (q.pos()?.worldZ ?? 0) <= 9671);
        await pullLeverMsg(q, 'leverh DOWN', 2724, 9669, /now down/i);
        await passWitchavenDoor(q, 'door g2h1 out', 2722, 9671, 2722, 9671, () => (q.pos()?.worldZ ?? 0) >= 9672);
        await passWitchavenDoor(q, 'door i2h1 in', 2727, 9690, 2727, 9690, () => (q.pos()?.worldX ?? 0) >= 2728);

        await q.walk('to perfect gold rocks', [{ x: 2737, z: 9687, tol: 2 }]);
        const deadline = q.s.tick() + 240;
        let miss = 0;
        while (q.cnt(CREST_PREP_ITEMS.perfectOre) < needOre && q.s.tick() < deadline) {
            await q.guard('mine perfect gold');
            const before = q.cnt(CREST_PREP_ITEMS.perfectOre);
            const rocks = (q.st()?.nearbyLocs ?? [])
                .filter((l: any) => l.id === 2099 && (l.optionsWithIndex ?? []).some((o: any) => /^mine$/i.test(o.text)))
                .sort((a: any, b: any) => a.distance - b.distance);
            const rock = rocks[miss % Math.max(1, rocks.length)];
            if (rock) {
                await q.opLoc(rock, q.opIndex(rock, /^mine$/i));
                const got = await q.waitUntil(() => q.cnt(CREST_PREP_ITEMS.perfectOre) > before, 16);
                miss = got ? 0 : miss + 1;
            } else {
                await q.waitTicks(2);
            }
        }
        if (q.cnt(CREST_PREP_ITEMS.perfectOre) < needOre) await q.fail('crest-prep failed to mine 2 perfect gold ore');

        await passWitchavenDoor(q, 'door i2h1 out', 2727, 9690, 2728, 9690, () => (q.pos()?.worldX ?? 9999) <= 2727);
        await q.walk('to witchaven exit ladder', [{ x: 2696, z: 9683, tol: 1 }]);
        for (let i = 0; i < 6 && (q.pos()?.worldZ ?? 9999) > 9000; i++) {
            await q.guard('witchaven ladder up');
            const l = q.findLoc((k: any) => k.id === 1755 && k.distance <= 6) ?? { id: 1755, x: 2696, z: 9682 };
            await q.opLoc(l, q.opIndex(l, /climb-up/i));
            await q.waitUntil(() => (q.pos()?.worldZ ?? 9999) < 9000, 12);
        }
        if ((q.pos()?.worldZ ?? 9999) > 9000) await q.fail('crest-prep witchaven ladder up failed');
    }

    await q.travel('to ardougne furnace', { x: ARDY_FURNACE.x, z: ARDY_FURNACE.z, tol: 2 });
    const furnace = () => q.findLoc((l: any) => /^furnace$/i.test(l.name ?? '') && l.distance <= 6);
    for (let i = 0; i < 10 && q.cnt(CREST_PREP_ITEMS.perfectOre) > 0 && q.cnt(CREST_PREP_ITEMS.perfectBar) < needBars; i++) {
        await q.guard('smelt perfect gold');
        const f = furnace();
        if (!f) {
            await q.waitTicks(2);
            continue;
        }
        const before = q.cnt(CREST_PREP_ITEMS.perfectBar);
        await q.useOnLoc(CREST_PREP_ITEMS.perfectOre, f);
        await q.waitUntil(() => q.cnt(CREST_PREP_ITEMS.perfectBar) > before, 12);
    }
    if (q.cnt(CREST_PREP_ITEMS.perfectBar) < needBars) await q.fail('crest-prep failed to smelt 2 perfect gold bars');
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
            const target = (q.st()?.nearbyNpcs ?? [])
                .filter((n: any) => n.id === npcId)
                .sort((a: any, b: any) => a.distance - b.distance)[0];
            if (target) {
                lastTalk = q.s.tick();
                await q.talkTo(target);
            }
        }
        await q.waitTicks(1);
    }
    if (!done()) await q.fail(`crest-prep ${label} failed`);
}

// A mined gem rock comes back after at most 200 ticks (mine.dbrow gem_rock rock_respawnrate, which
// scale_by_playercount only shortens). Shilo has 7 (m44_46.jm2 loc 2111), and a gem is a ruby 5 times in 128
// (gem_rock_table), so the search empties the rocks about 3 times. Each wait runs logged out: about 7 logged-in ticks
// for a login, against up to 200 logged in. The live stall watch also ends a stage idle for 180 ticks.
export const SHILO_GEM_RESPAWN_TICKS = 200;
const SHILO_EMPTY_CHECKS = 3;
export const SHILO_SETTLE_TICKS = 10;
// The 7 gem rock tiles (m44_46.jm2 loc 2111). A mined one turns into rocks2 (rocks.loc next_loc_stage_mining).
const SHILO_GEM_TILES = [[2820, 2998], [2821, 2998], [2821, 3000], [2823, 2999], [2823, 3002], [2825, 3001], [2825, 3003]] as const;
/** The rocks count as all mined after SHILO_EMPTY_CHECKS empty looks SHILO_SETTLE_TICKS after arrival, with locs in view
 * (or with none by SHILO_BLIND_TICKS, so a view that never loads still ends logged out). */
export const SHILO_BLIND_TICKS = 40;
export const shiloGemsEmpty = (emptyLooks: number, locsInView: number, ticksSinceArrival: number) =>
    emptyLooks >= SHILO_EMPTY_CHECKS && ticksSinceArrival >= SHILO_SETTLE_TICKS && (locsInView > 0 || ticksSinceArrival >= SHILO_BLIND_TICKS);
export const shiloGemsEmptyText = (gems: number, wait: number) =>
    `crest-prep shilo gem rocks contested, all mined after ${gems} gems this login ${waitOfflineText(wait)}`;
/** Ticks to wait logged out for the first gem rock back: the oldest depletion of this login, else a full respawn. */
export const shiloGemRespawnWait = (firstMineTick: number | null, tick: number) =>
    firstMineTick === null ? SHILO_GEM_RESPAWN_TICKS : Math.max(20, SHILO_GEM_RESPAWN_TICKS + 5 - (tick - firstMineTick));

const inShilo = (q: QuestPrepHandle) => {
    const p = q.pos();
    return Boolean(p && p.worldX >= 2815 && p.worldX <= 2875 && p.worldZ <= 3015);
};

// The Ardougne gem merchant (npc 570 at 2669,3303, maps/m41_51.jm2) keeps 1 cut ruby and restocks it each 60000
// ticks (ardougne_east.inv ardougnegemstall). A buy of stocked goods keeps Iron Man status (Player.ironmanShopBuy
// disqualifies only unstocked goods). Live IronKilt plan-50 found all 7 Shilo rocks mined (loc 452, rocks2) at 5
// logins in a row, though a mined rock comes back within 200 ticks: another player mines them. When they are all
// mined, the merchant's ruby comes first: the planner route is Vigroy's cart, the Brimhaven ship and a walk.
const GEM_MERCHANT = { x: 2669, z: 3303 };
const GEM_MERCHANT_NPC = /^gem merchant$/i;
// The shop-seen file of the merchant's shop (core/src/shop-seen.ts records each open by its title).
const GEM_MERCHANT_SEEN = 'ardougne-gem-stall';
export const ARDOUGNE_RUBY_RESTOCK_TICKS = 60_000;
// Family Crest needs a perfect ruby ring and a perfect ruby necklace (quest_crest crest_man.rs2): 2 rubies.
export const CREST_RUBIES = 2;
/** True when the last open of the merchant's shop showed no ruby within one restock: the walk would find it empty. */
export const ardougneRubyGone = (last: ShopSeen | undefined, now: number) =>
    Boolean(last && (last.items.find(i => i.id === CREST_PREP_ITEMS.ruby)?.count ?? 0) < 1
        && now - last.at < offlineWaitMs(ARDOUGNE_RUBY_RESTOCK_TICKS));

/** Buys the merchant's ruby toward `want` rubies held; true when the pack then holds them (cut or uncut). */
async function buyArdougneRuby(q: QuestPrepHandle, want: number): Promise<boolean> {
    const server = q.s.lifecycle?.server ?? '';
    const last = server ? readShopSeen(server, GEM_MERCHANT_SEEN).at(-1) : undefined;
    if (ardougneRubyGone(last, Date.now())) {
        console.log(`CREST_ARDOUGNE_RUBY ${JSON.stringify({ skipped: 'seen empty', at: last!.at })}`);
        return false;
    }
    await q.travel('to ardougne gem merchant', { x: GEM_MERCHANT.x, z: GEM_MERCHANT.z, tol: 2 });
    await buyFromNpcShop(q, GEM_MERCHANT_NPC, [{ id: CREST_PREP_ITEMS.ruby, pattern: /^ruby$/i, wantTotal: want }]);
    const got = q.cnt(CREST_PREP_ITEMS.ruby) + q.cnt(CREST_PREP_ITEMS.uncutRuby) >= want;
    console.log(`CREST_ARDOUGNE_RUBY ${JSON.stringify({ got, held: q.cnt(CREST_PREP_ITEMS.ruby), want })}`);
    return got;
}

/** Mines at Shilo until the pack holds `want` rubies, cut or uncut, then cuts them. */
async function acquireShiloRuby(q: QuestPrepHandle, bank: Readonly<Record<number, number>>, want: number): Promise<void> {
    const held = () => q.cnt(CREST_PREP_ITEMS.ruby) + q.cnt(CREST_PREP_ITEMS.uncutRuby);
    if (q.cnt(CREST_PREP_ITEMS.ruby) >= want) return;
    if (!inShilo(q)) {
        await q.travel('to brimhaven hajedy', { x: BRIMHAVEN_HAJEDY.x, z: BRIMHAVEN_HAJEDY.z, tol: 3 });
        await talkChoiceUntil(q, 'hajedy to shilo', 510, [/^Yes please, I'd like to go to Shilo Village\.$/i], () => q.near(2834, 2951, 6), 80);
        await closeAnyDialog(q);
    }
    await q.walk('to shilo gem rocks', [{ x: SHILO_GEM_ROCKS.x, z: SHILO_GEM_ROCKS.z, tol: 2 }]);
    await dropJunk(q);
    const arrived = q.s.tick();
    const deadline = q.s.tick() + 3600;
    const legendsDone = questFlags(q.s.client)?.find(f => f.name === 'Legends Quest')?.state === 'complete';
    let miss = 0;
    let empty = 0;
    let gems = 0;
    let firstMineTick: number | null = null;
    while (held() < want && q.s.tick() < deadline) {
        await q.guard('mine shilo gem rock');
        await closeAnyDialog(q);
        for (const it of shiloGemDrops(q.inv(), id => bank[id] ?? 0, legendsDone)) {
            await q.s.bot.dropItem(it as any).catch(() => undefined);
            await q.waitTicks(1);
        }
        if (q.inv().length >= 28) await q.fail('crest-prep no space to mine a ruby at Shilo');
        const locs: any[] = q.st()?.nearbyLocs ?? [];
        const rocks = locs
            .filter((l: any) => l.id === 2111 && (l.optionsWithIndex ?? []).some((o: any) => /^mine$/i.test(o.text)))
            .sort((a: any, b: any) => a.distance - b.distance);
        const rock = rocks[miss % Math.max(1, rocks.length)];
        if (!rock) {
            // Other players mine these rocks too ("contested" lets the runner poll past a repeated result). Live
            // IronKilt plan-50 called the rocks empty 5 ticks after each of 4 logins, 200 ticks apart: the view may not have
            // loaded yet. Judge only SHILO_SETTLE_TICKS after arrival, with locs in view; SHILO_GEM_EMPTY shows what was seen.
            if (shiloGemsEmpty(++empty, locs.length, q.s.tick() - arrived)) {
                const atRocks = locs.filter((l: any) => SHILO_GEM_TILES.some(([x, z]) => l.x === x && l.z === z))
                    .map((l: any) => [l.x, l.z, l.id]);
                console.log(`SHILO_GEM_EMPTY ${JSON.stringify({ locs: locs.length, atRocks, gems, tick: q.s.tick() - arrived })}`);
                // The merchant keeps 1 ruby: walk there only when it completes the rubies.
                if (want - held() <= 1 && await buyArdougneRuby(q, want)) break;
                await q.fail(shiloGemsEmptyText(gems, shiloGemRespawnWait(firstMineTick, q.s.tick())));
            }
            await q.waitTicks(2);
            continue;
        }
        empty = 0;
        const xp0 = q.xp('Mining');
        const uncut0 = q.cnt(CREST_PREP_ITEMS.uncutRuby);
        await q.opLoc(rock, q.opIndex(rock, /^mine$/i));
        const got = await q.waitUntil(() => q.cnt(CREST_PREP_ITEMS.uncutRuby) > uncut0 || q.xp('Mining') > xp0 || q.dialogOpen(), 16);
        if (q.xp('Mining') > xp0) {
            gems++;
            firstMineTick ??= q.s.tick();
        }
        miss = got ? 0 : miss + 1;
    }
    if (held() < want) {
        await q.fail('crest-prep failed to mine uncut ruby at Shilo gem rocks');
    }
    for (let i = 0; i < 6 * want && q.has(CREST_PREP_ITEMS.uncutRuby) && q.cnt(CREST_PREP_ITEMS.ruby) < want; i++) {
        await q.guard('cut shilo ruby');
        const before = q.cnt(CREST_PREP_ITEMS.ruby);
        await q.useOnItem(CREST_PREP_ITEMS.chisel, CREST_PREP_ITEMS.uncutRuby);
        await q.waitUntil(() => q.cnt(CREST_PREP_ITEMS.ruby) > before, 6);
    }
    if (q.cnt(CREST_PREP_ITEMS.ruby) < want) await q.fail('crest-prep failed to cut Shilo uncut ruby');
    if (!inShilo(q)) return;
    await q.walk('to shilo vigroy', [{ x: SHILO_VIGROY.x, z: SHILO_VIGROY.z, tol: 3 }]);
    await talkChoiceUntil(q, 'vigroy to brimhaven', 511, [/^Yes please, I'd like to go to Brimhaven\.$/i], () => q.near(2776, 3214, 8), 80);
    await closeAnyDialog(q);
}

export async function ensureCrestPrep(q: CrestPrepHandle): Promise<void> {
    // A rerun after the logged-out wait at the Shilo gem rocks (shiloGemsEmptyText) logs in at the rocks. No known bank
    // is near (the nearest, Yanille, is 210 tiles off Karamja), so the ruby search goes on before the entry bank. An
    // empty bank view keeps one of each gem Legends Quest needs.
    if (inShilo(q) && q.has(CREST_PREP_ITEMS.chisel) && q.cnt(CREST_PREP_ITEMS.ruby) < CREST_RUBIES) await acquireShiloRuby(q, {}, CREST_RUBIES);
    const firstBank = q.cheb(CATHERBY_BANK.x, CATHERBY_BANK.z) <= 10 ? CATHERBY_BANK : undefined;
    let bank = await openBankChecked(q, 'crest-prep entry bank', firstBank);
    const haveShrimp = q.cnt(CREST_PREP_ITEMS.shrimp) + (bank[CREST_PREP_ITEMS.shrimp] ?? 0);
    const haveBass = q.cnt(CREST_PREP_ITEMS.bass) + (bank[CREST_PREP_ITEMS.bass] ?? 0);
    const haveTuna = q.cnt(CREST_PREP_ITEMS.tuna) + (bank[CREST_PREP_ITEMS.tuna] ?? 0);
    const haveSwordfish = q.cnt(CREST_PREP_ITEMS.swordfish) + (bank[CREST_PREP_ITEMS.swordfish] ?? 0);
    const haveBars = q.cnt(CREST_PREP_ITEMS.perfectBar) + (bank[CREST_PREP_ITEMS.perfectBar] ?? 0);
    const haveRubies = q.cnt(CREST_PREP_ITEMS.ruby) + (bank[CREST_PREP_ITEMS.ruby] ?? 0);
    const haveAnti = CREST_ANTI_IDS.reduce((n, id) => n + q.cnt(id) + (bank[id] ?? 0), 0);
    const needCutRubies = Math.min(Math.max(0, CREST_RUBIES - haveRubies), q.cnt(CREST_PREP_ITEMS.uncutRuby) + (bank[CREST_PREP_ITEMS.uncutRuby] ?? 0));
    const needMineRuby = haveRubies + needCutRubies < CREST_RUBIES;
    const haveRingMould = q.cnt(CREST_PREP_ITEMS.ringMould) + (bank[CREST_PREP_ITEMS.ringMould] ?? 0);
    const haveNeckMould = q.cnt(CREST_PREP_ITEMS.neckMould) + (bank[CREST_PREP_ITEMS.neckMould] ?? 0);
    const magicLevel = q.s.sdk.getSkill?.('Magic')?.baseLevel ?? q.s.sdk.getState?.()?.skills?.find((k: any) => k.name === 'Magic')?.level ?? 1;
    const haveLaw = q.cnt(CREST_PREP_ITEMS.law) + (bank[CREST_PREP_ITEMS.law] ?? 0);
    const haveAir = q.cnt(CREST_PREP_ITEMS.air) + (bank[CREST_PREP_ITEMS.air] ?? 0);
    const haveWater = q.cnt(CREST_PREP_ITEMS.water) + (bank[CREST_PREP_ITEMS.water] ?? 0);
    const haveEarth = q.cnt(CREST_PREP_ITEMS.earth) + (bank[CREST_PREP_ITEMS.earth] ?? 0);
    const haveFire = q.cnt(CREST_PREP_ITEMS.fire) + (bank[CREST_PREP_ITEMS.fire] ?? 0);
    const haveDeath = q.cnt(CREST_PREP_ITEMS.death) + (bank[CREST_PREP_ITEMS.death] ?? 0);
    // Target quest_crest preset rune counts plus 1 Law / 3 Air / 1 Earth for the Lumbridge Teleport to Al Kharid Bank.
    const needLawRunes = Math.max(0, 10 - haveLaw);
    const needAirRunes = Math.max(0, 105 - haveAir);
    const needWaterRunes = Math.max(0, 12 - haveWater);
    const needEarthRunes = Math.max(0, 16 - haveEarth);
    const needFireRunes = Math.max(0, 80 - haveFire);
    const needDeathRunes = Math.max(0, 24 - haveDeath);
    const needRequiredGuildRunes =
        needDeathRunes > 0 || needAirRunes > 0 || needWaterRunes > 0 || needEarthRunes > 0 || needFireRunes > 0;
    const liveServer = Boolean(q.s.lifecycle?.server && !isLocalServer(q.s.lifecycle.server));
    const buyOptionalLaw = needLawRunes > 0 && (
        needRequiredGuildRunes || (!liveServer && !isShopItemDrained('magic store owner', CREST_PREP_ITEMS.law))
    );
    const needGuildRunes = magicLevel >= 66 && (needRequiredGuildRunes || buyOptionalLaw);
    const buyFishAtAlfonse = haveAnti < 2 && (haveTuna < 1 || haveSwordfish < 1);
    if (haveShrimp >= 1 && haveBass >= 1 && haveTuna >= 1 && haveSwordfish >= 1 && haveBars >= 2 && haveAnti >= 2 && needCutRubies <= 0 && !needMineRuby && !needGuildRunes) {
        await depositAllExcept(q, new Set());
        await closeBankChecked(q);
        return;
    }

    await depositAllExcept(q, new Set([
        CREST_PREP_ITEMS.coins,
        CREST_PREP_ITEMS.smallNet,
        CREST_PREP_ITEMS.bigNet,
        CREST_PREP_ITEMS.harpoon,
        CREST_PREP_ITEMS.shrimp,
        CREST_PREP_ITEMS.bass,
        CREST_PREP_ITEMS.rawTuna,
        CREST_PREP_ITEMS.tuna,
        CREST_PREP_ITEMS.rawSwordfish,
        CREST_PREP_ITEMS.swordfish,
        CREST_PREP_ITEMS.perfectOre,
        CREST_PREP_ITEMS.perfectBar,
        CREST_PREP_ITEMS.uncutRuby,
        CREST_PREP_ITEMS.ruby,
        CREST_PREP_ITEMS.chisel,
        CREST_PREP_ITEMS.ringMould,
        CREST_PREP_ITEMS.neckMould,
        CREST_PREP_ITEMS.law,
        CREST_PREP_ITEMS.air,
        CREST_PREP_ITEMS.water,
        CREST_PREP_ITEMS.earth,
        CREST_PREP_ITEMS.fire,
        CREST_PREP_ITEMS.death,
        ...CREST_ANTI_IDS,
        ...PICKS,
    ]));
    bank = bankCounts(q.s);

    const wantCoins = planCrestCoinBudget({
        haveShrimp: haveShrimp >= 1,
        haveBass: haveBass >= 1,
        haveTuna: haveTuna >= 1,
        haveSwordfish: haveSwordfish >= 1,
        haveAnti,
        buyFishAtAlfonse,
        needGuildRunes,
        needLaw: needLawRunes,
        needDeath: needDeathRunes,
        needElemental: needAirRunes + needWaterRunes + needEarthRunes + needFireRunes,
        needMineRuby,
    });
    if (q.cnt(CREST_PREP_ITEMS.coins) + (bank[CREST_PREP_ITEMS.coins] ?? 0) < wantCoins) {
        bank = await topUpCoinsAtFaladorStore(q, wantCoins, firstBank, bank);
    }

    const reqs: Array<{ id: number; amount: number }> = [];
    const needCoins = Math.max(0, wantCoins - q.cnt(CREST_PREP_ITEMS.coins));
    if (needCoins > 0 && (bank[CREST_PREP_ITEMS.coins] ?? 0) > 0) {
        reqs.push({ id: CREST_PREP_ITEMS.coins, amount: Math.min(needCoins, bank[CREST_PREP_ITEMS.coins]!) });
    }
    if (haveShrimp < 1 && !q.has(CREST_PREP_ITEMS.smallNet) && (bank[CREST_PREP_ITEMS.smallNet] ?? 0) > 0) {
        reqs.push({ id: CREST_PREP_ITEMS.smallNet, amount: 1 });
    }
    if (haveBass < 1 && !q.has(CREST_PREP_ITEMS.bigNet) && (bank[CREST_PREP_ITEMS.bigNet] ?? 0) > 0) {
        reqs.push({ id: CREST_PREP_ITEMS.bigNet, amount: 1 });
    }
    if (!buyFishAtAlfonse && (haveTuna < 1 || haveSwordfish < 1) && !q.has(CREST_PREP_ITEMS.harpoon) && (bank[CREST_PREP_ITEMS.harpoon] ?? 0) > 0) {
        reqs.push({ id: CREST_PREP_ITEMS.harpoon, amount: 1 });
    }
    const needUncut = Math.max(0, needCutRubies - q.cnt(CREST_PREP_ITEMS.uncutRuby));
    if (needUncut > 0) reqs.push({ id: CREST_PREP_ITEMS.uncutRuby, amount: needUncut });
    if ((needCutRubies > 0 || needMineRuby) && !q.has(CREST_PREP_ITEMS.chisel) && (bank[CREST_PREP_ITEMS.chisel] ?? 0) > 0) {
        reqs.push({ id: CREST_PREP_ITEMS.chisel, amount: 1 });
    }
    if (haveBars < 2 || needMineRuby) {
        const wornIds = new Set<number>((q.st()?.equipment ?? []).map((e: any) => e?.id).filter((id: unknown) => typeof id === 'number'));
        const holdingPick = PICKS.some((id) => q.has(id) || wornIds.has(id));
        if (!holdingPick) {
            const pick = PICKS.find((id) => (bank[id] ?? 0) > 0);
            if (!pick) await q.fail('crest-prep missing pickaxe in bank');
            reqs.push({ id: pick!, amount: 1 });
        }
        if (haveBars < 2) {
            const food = FOOD_TIERS.find((id) => (bank[id] ?? 0) >= 6) ?? FOOD_TIERS.find((id) => (bank[id] ?? 0) > 0);
            if (food) reqs.push({ id: food, amount: Math.min(6, bank[food]!) });
        }
    }
    if (magicLevel >= 31 && haveLaw >= 1 && haveAir >= 3 && haveEarth >= 1) {
        for (const [id, want] of [[CREST_PREP_ITEMS.law, 1], [CREST_PREP_ITEMS.air, 3], [CREST_PREP_ITEMS.earth, 1]] as const) {
            const needInv = Math.max(0, want - q.cnt(id));
            if (needInv > 0 && (bank[id] ?? 0) >= needInv) reqs.push({ id, amount: needInv });
        }
    }
    await withdrawIdsChecked(q, reqs);
    await closeBankChecked(q);

    // Buy missing jewellery moulds from Dommik in Al Kharid while passing through for the glider.
    if ((haveRingMould < 1 || haveNeckMould < 1) && (q.pos()?.worldX ?? 0) >= 2950) {
        await q.travel('to al kharid dommik', { x: DOMMIK_CRAFTING.x, z: DOMMIK_CRAFTING.z, tol: 2 });
        await buyFromNpcShop(q, /^dommik$/i, [
            ...(haveRingMould < 1 ? [{ id: CREST_PREP_ITEMS.ringMould, pattern: /^ring mould$/i, wantTotal: 1 }] : []),
            ...(haveNeckMould < 1 ? [{ id: CREST_PREP_ITEMS.neckMould, pattern: /^necklace mould$/i, wantTotal: 1 }] : []),
        ]);
    }

    if ((needMineRuby || (needCutRubies > 0 && q.has(CREST_PREP_ITEMS.uncutRuby))) && !q.has(CREST_PREP_ITEMS.chisel)) {
        await q.travel('to catherby arhein chisel', { x: 2803, z: 3430, tol: 2 });
        await buyFromNpcShop(q, /^arhein$/i, [{ id: CREST_PREP_ITEMS.chisel, pattern: /^chisel$/i, wantTotal: 1 }]);
    }
    if (needCutRubies > 0 && q.has(CREST_PREP_ITEMS.uncutRuby)) {
        for (let i = 0; i < 6 && q.has(CREST_PREP_ITEMS.uncutRuby) && q.cnt(CREST_PREP_ITEMS.ruby) < needCutRubies; i++) {
            await q.guard('cut ruby');
            const before = q.cnt(CREST_PREP_ITEMS.ruby);
            await q.useOnItem(CREST_PREP_ITEMS.chisel, CREST_PREP_ITEMS.uncutRuby);
            await q.waitUntil(() => q.cnt(CREST_PREP_ITEMS.ruby) > before, 6);
        }
    }

    const needCatherbyTuna = !buyFishAtAlfonse && haveTuna < 1;
    const needCatherbySwordfish = !buyFishAtAlfonse && haveSwordfish < 1;
    if (haveShrimp < 1 || haveBass < 1 || needCatherbyTuna || needCatherbySwordfish) {
        await q.travel('to catherby harry', { x: 2834, z: 3443, tol: 2 });
        const buySpecs = [];
        if (haveShrimp < 1 && !q.has(CREST_PREP_ITEMS.smallNet)) {
            buySpecs.push({ id: CREST_PREP_ITEMS.smallNet, pattern: /^small fishing net$/i, wantTotal: 1 });
        }
        if (haveBass < 1 && !q.has(CREST_PREP_ITEMS.bigNet)) {
            buySpecs.push({ id: CREST_PREP_ITEMS.bigNet, pattern: /^big fishing net$/i, wantTotal: 1 });
        }
        if ((needCatherbyTuna || needCatherbySwordfish) && !q.has(CREST_PREP_ITEMS.harpoon)) {
            buySpecs.push({ id: CREST_PREP_ITEMS.harpoon, pattern: /^harpoon$/i, wantTotal: 1 });
        }
        if (buySpecs.length) await buyFromNpcShop(q, /^harry$/i, buySpecs);
        if (haveShrimp < 1 && !q.has(CREST_PREP_ITEMS.smallNet)) await q.fail('crest-prep failed to buy small fishing net from Harry');
        if (haveBass < 1 && !q.has(CREST_PREP_ITEMS.bigNet)) await q.fail('crest-prep failed to buy big fishing net from Harry');
        if ((needCatherbyTuna || needCatherbySwordfish) && !q.has(CREST_PREP_ITEMS.harpoon)) await q.fail('crest-prep failed to buy harpoon from Harry');

        for (
            let round = 0;
            round < 3 && (
                (haveShrimp < 1 && q.cnt(CREST_PREP_ITEMS.shrimp) < 1) ||
                (haveBass < 1 && q.cnt(CREST_PREP_ITEMS.bass) < 1) ||
                (needCatherbyTuna && q.cnt(CREST_PREP_ITEMS.tuna) < 1) ||
                (needCatherbySwordfish && q.cnt(CREST_PREP_ITEMS.swordfish) < 1)
            );
            round++
        ) {
            if (haveShrimp < 1 && q.cnt(CREST_PREP_ITEMS.shrimp) < 1) {
                await fishAtSpot(q, CREST_PREP_ITEMS.rawShrimp, 1, /^net$/i, /^bait$/i, { x: 2837, z: 3431 });
            }
            if (haveBass < 1 && q.cnt(CREST_PREP_ITEMS.bass) < 1) {
                await fishAtSpot(q, CREST_PREP_ITEMS.rawBass, 1, /^net$/i, /^harpoon$/i, { x: 2845, z: 3431 });
            }
            if ((needCatherbyTuna && q.cnt(CREST_PREP_ITEMS.tuna) < 1) || (needCatherbySwordfish && q.cnt(CREST_PREP_ITEMS.swordfish) < 1)) {
                await fishHarpoonCatherby(q, needCatherbyTuna && q.cnt(CREST_PREP_ITEMS.tuna) < 1, needCatherbySwordfish && q.cnt(CREST_PREP_ITEMS.swordfish) < 1);
            }
            await cookAtCatherby(q, [
                ...(haveShrimp < 1 ? [{ rawId: CREST_PREP_ITEMS.rawShrimp, cookedId: CREST_PREP_ITEMS.shrimp }] : []),
                ...(haveBass < 1 ? [{ rawId: CREST_PREP_ITEMS.rawBass, cookedId: CREST_PREP_ITEMS.bass }] : []),
                ...(needCatherbyTuna ? [{ rawId: CREST_PREP_ITEMS.rawTuna, cookedId: CREST_PREP_ITEMS.tuna }] : []),
                ...(needCatherbySwordfish ? [{ rawId: CREST_PREP_ITEMS.rawSwordfish, cookedId: CREST_PREP_ITEMS.swordfish }] : []),
            ]);
        }
        if (haveShrimp < 1 && q.cnt(CREST_PREP_ITEMS.shrimp) < 1) await q.fail('crest-prep missing cooked shrimp');
        if (haveBass < 1 && q.cnt(CREST_PREP_ITEMS.bass) < 1) await q.fail('crest-prep missing cooked bass');
        if (needCatherbyTuna && q.cnt(CREST_PREP_ITEMS.tuna) < 1) await q.fail('crest-prep missing cooked tuna');
        if (needCatherbySwordfish && q.cnt(CREST_PREP_ITEMS.swordfish) < 1) await q.fail('crest-prep missing cooked swordfish');
    }

    if (haveBars < 2) {
        await acquirePerfectBars(q, 2 - (bank[CREST_PREP_ITEMS.perfectBar] ?? 0));
    }

    if (haveAnti < 2) {
        if (buyFishAtAlfonse) {
            await q.travel('to brimhaven alfonse', { x: BRIMHAVEN_ALFONSE.x, z: BRIMHAVEN_ALFONSE.z, tol: 2 });
            await buyFromNpcShop(q, /^alfonse the waiter$/i, [
                ...(haveTuna < 1 ? [{ id: CREST_PREP_ITEMS.tuna, pattern: /^tuna$/i, wantTotal: 1 }] : []),
                ...(haveSwordfish < 1 ? [{ id: CREST_PREP_ITEMS.swordfish, pattern: /^swordfish$/i, wantTotal: 1 }] : []),
            ]);
        }
        const needBuy = 2 - haveAnti;
        await q.travel('to jiminua antipoison', { x: 2767, z: 3122, tol: 3 });
        await buyFromNpcShop(q, /^jiminua$/i, [
            { id: CREST_PREP_ITEMS.antipoison3, pattern: /^antipoison\(3\)$/i, wantTotal: q.cnt(CREST_PREP_ITEMS.antipoison3) + needBuy },
        ]);
        if (q.cnt(CREST_PREP_ITEMS.antipoison3) < needBuy) await q.fail('crest-prep failed to buy antipoison from Jiminua');
    }

    // Rubies still in the bank count toward the 2; the pack gathers the rest, the merchant's 1 first.
    const wantPackRubies = CREST_RUBIES - (bank[CREST_PREP_ITEMS.ruby] ?? 0);
    if (needMineRuby && q.cnt(CREST_PREP_ITEMS.ruby) < wantPackRubies) {
        await buyArdougneRuby(q, wantPackRubies);
        await acquireShiloRuby(q, bank, wantPackRubies);
    }

    if (needGuildRunes) {
        await enterYanilleMagicGuild(q);
        await buyFromNpcShop(q, /^magic store owner$/i, [
            ...(needLawRunes > 0 ? [{ id: CREST_PREP_ITEMS.law, pattern: /^law rune$/i, wantTotal: q.cnt(CREST_PREP_ITEMS.law) + needLawRunes }] : []),
            ...(needAirRunes > 0 ? [{ id: CREST_PREP_ITEMS.air, pattern: /^air rune$/i, wantTotal: q.cnt(CREST_PREP_ITEMS.air) + needAirRunes }] : []),
            ...(needWaterRunes > 0 ? [{ id: CREST_PREP_ITEMS.water, pattern: /^water rune$/i, wantTotal: q.cnt(CREST_PREP_ITEMS.water) + needWaterRunes }] : []),
            ...(needEarthRunes > 0 ? [{ id: CREST_PREP_ITEMS.earth, pattern: /^earth rune$/i, wantTotal: q.cnt(CREST_PREP_ITEMS.earth) + needEarthRunes }] : []),
            ...(needFireRunes > 0 ? [{ id: CREST_PREP_ITEMS.fire, pattern: /^fire rune$/i, wantTotal: q.cnt(CREST_PREP_ITEMS.fire) + needFireRunes }] : []),
            ...(needDeathRunes > 0 ? [{ id: CREST_PREP_ITEMS.death, pattern: /^death rune$/i, wantTotal: q.cnt(CREST_PREP_ITEMS.death) + needDeathRunes }] : []),
        ]);
    }

    // Bank east of Varrock East Wall (Al Kharid Bank via Lumbridge Teleport) so sweep walks north cleanly to Dimintheis.
    let finalBank: { x: number; z: number; level: number } = ARDY_NORTH_BANK;
    if (q.teleport && q.canCast?.('magic:lumbridge_teleport')) {
        await q.teleport('crest-prep lumbridge teleport', 'magic:lumbridge_teleport', 3221, 3218);
        finalBank = AL_KHARID_BANK;
    }
    bank = await openBankChecked(q, 'crest-prep final bank', finalBank);
    await depositAllExcept(q, new Set());
    bank = bankCounts(q.s);
    await closeBankChecked(q);

    for (const [id, want] of [
        [CREST_PREP_ITEMS.shrimp, 1],
        [CREST_PREP_ITEMS.bass, 1],
        [CREST_PREP_ITEMS.tuna, 1],
        [CREST_PREP_ITEMS.swordfish, 1],
        [CREST_PREP_ITEMS.perfectBar, 2],
    ] as const) {
        if ((bank[id] ?? 0) < want) await q.fail(`crest-prep short on item ${id}: bank=${bank[id] ?? 0} < ${want}`);
    }
    q.milestone('crest-prep complete');
}

export async function runCrestPrep(account?: string, existingSession?: Session): Promise<void> {
    const q = await openQuest({
        cap: 7000,
        eatAt: 50,
        food: [...FOOD_TIERS],
        lumbridgeOk: true,
        ...(account ? { name: account } : {}),
        ...(existingSession ? { session: existingSession } : {}),
    });
    try {
        const handle: CrestPrepHandle = {
            ...q,
            near: (x, z, tol = 2) => q.near(x, z, tol),
            opLoc: (loc, op = 1) => q.opLoc(loc, op),
            waitTicks: (ticks = 1) => q.waitTicks(ticks),
            waitUntil: (pred, ticks = 10) => q.waitUntil(pred, ticks),
        };
        await ensureCrestPrep(handle);
        if (existingSession) return;
        await q.end(true, 'crest-prep');
    } catch (e) {
        if (existingSession) throw e;
        await q.fail(String(e));
    }
}

if (import.meta.main) {
    const [account] = process.argv.slice(2);
    if (!account) {
        console.error('RESULT fail usage: bun scripts/route/crest-prep.ts <account>');
        process.exit(2);
    }
    await runCrestPrep(account);
}

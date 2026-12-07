// Strict Family Crest preparation: acquires and banks cooked shrimps (315), cooked bass (365),
// and 2x perfect gold bars (2365) from Witchaven Dungeon for sweep('crest', 'Family Crest').
// Usage: bun scripts/route/crest-prep.ts <account>
import type { Session } from '../../packages/core/src/inprocess';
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
} as const;

const CREST_ANTI_IDS = [2446, 175, 177, 179] as const;

const PICKS = [1275, 1271, 1273, 1269, 1267, 1265] as const;
const FOOD_TIERS = [385, 379, 373, 365, 361, 329, 333] as const;
const JUNK_NET_DROPS = new Set([321, 353, 341, 401, 405, 407, 1059, 1061, 685]);

const CATHERBY_BANK = { x: 2809, z: 3441, level: 0 } as const;
const ARDY_NORTH_BANK = { x: 2616, z: 3333, level: 0 } as const;
const ARDY_FURNACE = { x: 2601, z: 3310, level: 0 } as const;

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
    await q.travel(`to spot ${rawId}`, { x: spotCoord.x, z: spotCoord.z, tol: 4 });
    const deadline = q.s.tick() + 600;
    let lastCastTick = -999;
    let lastXp = q.xp('Fishing');
    while (q.cnt(rawId) < wantCount && q.s.tick() < deadline) {
        await q.guard(`fish ${rawId}`);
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
                (n.optionsWithIndex ?? []).some((o: any) => spotOp.test(o.text)) &&
                (n.optionsWithIndex ?? []).some((o: any) => pairOp.test(o.text)),
            )
            .sort((a: any, b: any) => a.distance - b.distance)[0];
        if (!spot) {
            await q.waitTicks(2);
            continue;
        }
        const op = (spot.optionsWithIndex ?? []).find((o: any) => spotOp.test(o.text))?.opIndex ?? 1;
        lastCastTick = q.s.tick();
        await q.s.direct({ type: 'interactNpc', npcIndex: spot.index, optionIndex: op, reason: `crest-prep fish ${rawId}` });
        await q.waitUntil(() => q.cnt(rawId) >= wantCount || q.xp('Fishing') > curXp, 16);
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
        await q.waitUntil(() => done() || q.xp('Fishing') > curXp, 16);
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
    const countMatches = () => (q.st()?.gameMessages ?? []).filter((m: any) => m.type === 0 && expectMsg.test(m.text ?? '')).length;
    const m0 = countMatches();
    for (let i = 0; i < 6 && countMatches() <= m0; i++) {
        await q.guard(label);
        const l = q.findLoc((k: any) => k.x === lx && k.z === lz && /lever/i.test(k.name ?? '')) ?? { id: 2421, x: lx, z: lz };
        await q.opLoc(l, 1);
        await q.waitUntil(() => countMatches() > m0, 10);
    }
    if (countMatches() <= m0) await q.fail(`crest-prep ${label} lever failed`);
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

export async function ensureCrestPrep(q: QuestPrepHandle): Promise<void> {
    const firstBank = q.cheb(CATHERBY_BANK.x, CATHERBY_BANK.z) <= 10 ? CATHERBY_BANK : undefined;
    let bank = await openBankChecked(q, 'crest-prep entry bank', firstBank);
    const haveShrimp = q.cnt(CREST_PREP_ITEMS.shrimp) + (bank[CREST_PREP_ITEMS.shrimp] ?? 0);
    const haveBass = q.cnt(CREST_PREP_ITEMS.bass) + (bank[CREST_PREP_ITEMS.bass] ?? 0);
    const haveTuna = q.cnt(CREST_PREP_ITEMS.tuna) + (bank[CREST_PREP_ITEMS.tuna] ?? 0);
    const haveSwordfish = q.cnt(CREST_PREP_ITEMS.swordfish) + (bank[CREST_PREP_ITEMS.swordfish] ?? 0);
    const haveBars = q.cnt(CREST_PREP_ITEMS.perfectBar) + (bank[CREST_PREP_ITEMS.perfectBar] ?? 0);
    const haveRubies = q.cnt(CREST_PREP_ITEMS.ruby) + (bank[CREST_PREP_ITEMS.ruby] ?? 0);
    const haveAnti = CREST_ANTI_IDS.reduce((n, id) => n + q.cnt(id) + (bank[id] ?? 0), 0);
    const needCutRubies = Math.min(Math.max(0, 2 - haveRubies), q.cnt(CREST_PREP_ITEMS.uncutRuby) + (bank[CREST_PREP_ITEMS.uncutRuby] ?? 0));
    if (haveShrimp >= 1 && haveBass >= 1 && haveTuna >= 1 && haveSwordfish >= 1 && haveBars >= 2 && haveAnti >= 2 && needCutRubies <= 0) {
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
        ...CREST_ANTI_IDS,
        ...PICKS,
    ]));
    bank = bankCounts(q.s);

    const reqs: Array<{ id: number; amount: number }> = [];
    const wantCoins = haveAnti < 2 ? 2500 : 500;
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
    if ((haveTuna < 1 || haveSwordfish < 1) && !q.has(CREST_PREP_ITEMS.harpoon) && (bank[CREST_PREP_ITEMS.harpoon] ?? 0) > 0) {
        reqs.push({ id: CREST_PREP_ITEMS.harpoon, amount: 1 });
    }
    const needUncut = Math.max(0, needCutRubies - q.cnt(CREST_PREP_ITEMS.uncutRuby));
    if (needUncut > 0) reqs.push({ id: CREST_PREP_ITEMS.uncutRuby, amount: needUncut });
    if (needCutRubies > 0 && !q.has(CREST_PREP_ITEMS.chisel) && (bank[CREST_PREP_ITEMS.chisel] ?? 0) > 0) {
        reqs.push({ id: CREST_PREP_ITEMS.chisel, amount: 1 });
    }
    if (haveBars < 2) {
        const wornIds = new Set<number>((q.st()?.equipment ?? []).map((e: any) => e?.id).filter((id: unknown) => typeof id === 'number'));
        const holdingPick = PICKS.some((id) => q.has(id) || wornIds.has(id));
        if (!holdingPick) {
            const pick = PICKS.find((id) => (bank[id] ?? 0) > 0);
            if (!pick) await q.fail('crest-prep missing pickaxe in bank');
            reqs.push({ id: pick!, amount: 1 });
        }
        const food = FOOD_TIERS.find((id) => (bank[id] ?? 0) >= 6) ?? FOOD_TIERS.find((id) => (bank[id] ?? 0) > 0);
        if (food) reqs.push({ id: food, amount: Math.min(6, bank[food]!) });
    }
    await withdrawIdsChecked(q, reqs);
    await closeBankChecked(q);

    if (needCutRubies > 0 && q.has(CREST_PREP_ITEMS.uncutRuby)) {
        if (!q.has(CREST_PREP_ITEMS.chisel)) {
            await q.travel('to catherby arhein chisel', { x: 2803, z: 3430, tol: 2 });
            await buyFromNpcShop(q, /^arhein$/i, [{ id: CREST_PREP_ITEMS.chisel, pattern: /^chisel$/i, wantTotal: 1 }]);
        }
        for (let i = 0; i < 6 && q.has(CREST_PREP_ITEMS.uncutRuby) && q.cnt(CREST_PREP_ITEMS.ruby) < needCutRubies; i++) {
            await q.guard('cut ruby');
            const before = q.cnt(CREST_PREP_ITEMS.ruby);
            await q.useOnItem(CREST_PREP_ITEMS.chisel, CREST_PREP_ITEMS.uncutRuby);
            await q.waitUntil(() => q.cnt(CREST_PREP_ITEMS.ruby) > before, 6);
        }
    }

    if (haveShrimp < 1 || haveBass < 1 || haveTuna < 1 || haveSwordfish < 1) {
        await q.travel('to catherby harry', { x: 2834, z: 3443, tol: 2 });
        const buySpecs = [];
        if (haveShrimp < 1 && !q.has(CREST_PREP_ITEMS.smallNet)) {
            buySpecs.push({ id: CREST_PREP_ITEMS.smallNet, pattern: /^small fishing net$/i, wantTotal: 1 });
        }
        if (haveBass < 1 && !q.has(CREST_PREP_ITEMS.bigNet)) {
            buySpecs.push({ id: CREST_PREP_ITEMS.bigNet, pattern: /^big fishing net$/i, wantTotal: 1 });
        }
        if ((haveTuna < 1 || haveSwordfish < 1) && !q.has(CREST_PREP_ITEMS.harpoon)) {
            buySpecs.push({ id: CREST_PREP_ITEMS.harpoon, pattern: /^harpoon$/i, wantTotal: 1 });
        }
        if (buySpecs.length) await buyFromNpcShop(q, /^harry$/i, buySpecs);

        for (
            let round = 0;
            round < 3 && (
                (haveShrimp < 1 && q.cnt(CREST_PREP_ITEMS.shrimp) < 1) ||
                (haveBass < 1 && q.cnt(CREST_PREP_ITEMS.bass) < 1) ||
                (haveTuna < 1 && q.cnt(CREST_PREP_ITEMS.tuna) < 1) ||
                (haveSwordfish < 1 && q.cnt(CREST_PREP_ITEMS.swordfish) < 1)
            );
            round++
        ) {
            if (haveShrimp < 1 && q.cnt(CREST_PREP_ITEMS.shrimp) < 1) {
                await fishAtSpot(q, CREST_PREP_ITEMS.rawShrimp, 1, /^net$/i, /^bait$/i, { x: 2837, z: 3431 });
            }
            if (haveBass < 1 && q.cnt(CREST_PREP_ITEMS.bass) < 1) {
                await fishAtSpot(q, CREST_PREP_ITEMS.rawBass, 1, /^net$/i, /^harpoon$/i, { x: 2845, z: 3431 });
            }
            if ((haveTuna < 1 && q.cnt(CREST_PREP_ITEMS.tuna) < 1) || (haveSwordfish < 1 && q.cnt(CREST_PREP_ITEMS.swordfish) < 1)) {
                await fishHarpoonCatherby(q, haveTuna < 1 && q.cnt(CREST_PREP_ITEMS.tuna) < 1, haveSwordfish < 1 && q.cnt(CREST_PREP_ITEMS.swordfish) < 1);
            }
            await cookAtCatherby(q, [
                ...(haveShrimp < 1 ? [{ rawId: CREST_PREP_ITEMS.rawShrimp, cookedId: CREST_PREP_ITEMS.shrimp }] : []),
                ...(haveBass < 1 ? [{ rawId: CREST_PREP_ITEMS.rawBass, cookedId: CREST_PREP_ITEMS.bass }] : []),
                ...(haveTuna < 1 ? [{ rawId: CREST_PREP_ITEMS.rawTuna, cookedId: CREST_PREP_ITEMS.tuna }] : []),
                ...(haveSwordfish < 1 ? [{ rawId: CREST_PREP_ITEMS.rawSwordfish, cookedId: CREST_PREP_ITEMS.swordfish }] : []),
            ]);
        }
        if (haveShrimp < 1 && q.cnt(CREST_PREP_ITEMS.shrimp) < 1) await q.fail('crest-prep missing cooked shrimp');
        if (haveBass < 1 && q.cnt(CREST_PREP_ITEMS.bass) < 1) await q.fail('crest-prep missing cooked bass');
        if (haveTuna < 1 && q.cnt(CREST_PREP_ITEMS.tuna) < 1) await q.fail('crest-prep missing cooked tuna');
        if (haveSwordfish < 1 && q.cnt(CREST_PREP_ITEMS.swordfish) < 1) await q.fail('crest-prep missing cooked swordfish');
    }

    if (haveBars < 2) {
        await acquirePerfectBars(q, 2 - (bank[CREST_PREP_ITEMS.perfectBar] ?? 0));
    }

    if (haveAnti < 2) {
        const needBuy = 2 - haveAnti;
        await q.travel('to jiminua antipoison', { x: 2767, z: 3122, tol: 3 });
        await buyFromNpcShop(q, /^jiminua$/i, [
            { id: CREST_PREP_ITEMS.antipoison3, pattern: /^antipoison\(3\)$/i, wantTotal: q.cnt(CREST_PREP_ITEMS.antipoison3) + needBuy },
        ]);
        if (q.cnt(CREST_PREP_ITEMS.antipoison3) < needBuy) await q.fail('crest-prep failed to buy antipoison from Jiminua');
    }

    bank = await openBankChecked(q, 'crest-prep final bank', ARDY_NORTH_BANK);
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
        cap: 6000,
        eatAt: 50,
        food: [...FOOD_TIERS],
        lumbridgeOk: true,
        ...(account ? { name: account } : {}),
        ...(existingSession ? { session: existingSession } : {}),
    });
    try {
        const handle: QuestPrepHandle = {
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

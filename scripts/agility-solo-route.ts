// AGI_ROUTE=solo: strict solo Iron Man Agility 1 -> 52 + food + lever setup for scripts/agility-specialist.ts.
// No trades, no helpers, no unstocked shop buys, no other player's loot. Resumes after any relog from real account state.
import { disembark, sail, sendTalkPlan } from '../packages/core/src/boat';
import { gameTextWatch } from '../packages/core/src/game-messages';
import type { Session } from '../packages/core/src/inprocess';
import { countById } from '../packages/core/src/inventory-count';
import { componentId } from '../packages/core/src/logout';
import { RETALIATE_OFF } from '../packages/core/src/retaliate';
import { waitTicks, waitUntil } from '../packages/core/src/ticks';
import { BRIMHAVEN_ARENA, inBrimhavenArena, inBrimhavenPit } from '../packages/workers/src/agility/courses';
import { brimhavenPaid, payBrimhavenFee } from '../packages/workers/src/agility/entry';
import { stealAtBakerTuck } from '../packages/workers/src/gather/baker-tuck';
import {
    BRONZE_AXE,
    LONGBOW_U,
    SHAFT_LOGS,
    SHORTBOW_LOGS,
    STORE_KEEPER,
    chopLogs,
    clearPack,
    cutBows,
    openShop,
    sellPack,
} from '../packages/workers/src/gather/bow-money';
import type { WildWatch } from './agility-wild-watch';
import {
    BRIMHAVEN_ARENA_EDGES,
    BRIMHAVEN_PILLAR_CYCLE_TICKS,
    DESERTED_KEEP_TO_WILDY_WAY,
    SOLO_BANANAS,
    SOLO_COINS,
    SOLO_ITEMS,
    SOLO_PRE_ARENA_FOOD_TARGET_HP,
    SOLO_PRE_ARENA_MAX_SLOTS,
    SOLO_STARTER_RUNES,
    SOLO_TILES,
    SOLO_WILDY_FOOD_FULL_HP,
    SOLO_WILDY_FOOD_TARGET_HP,
    WILDY_ENTRY_LEVEL,
    brimhavenEdgeKey,
    brimhavenRedeemClicks,
    brimhavenTargetMet,
    chooseBrimhavenStep,
    chooseSoloFoodToEat,
    chooseSoloPhase,
    estimateBettyRuneValue,
    foodHpInPack,
    isBrimhavenSafeOnlyHp,
    longbowsNeededForCoins,
    planBrimhavenPath,
    soloRegionOf,
    soloShopCoinsNeeded,
    type SoloAccountState,
} from './agility-solo-plan';
import { brimhavenOnDestSide, settleBrimhavenTrapLanding } from './route/tbwt-agility-potion';

export interface SoloTools {
    ensureRunOn: (s: Session) => Promise<void>;
    walkNear: (
        s: Session,
        target: { x: number; z: number; level?: number },
        tol?: number,
        maxTicks?: number,
        opts?: { ignoreHunters?: boolean; stop?: () => boolean; quick?: boolean },
    ) => Promise<void>;
    wearItem: (s: Session, id: number) => Promise<void>;
}

const SAILOR_PLAN: readonly ('R' | number)[] = ['R', 'R', 2461, 'R'];
const CUSTOMS_PLAN: readonly ('R' | number)[] = ['R', 2461, 'R', 'R', 2472, 'R', 'R', 2461, 'R'];
const BRIMHAVEN_COINS = [
    { x: 2768, z: 3198 },
    { x: 2767, z: 3199 },
    { x: 2765, z: 3198 },
    { x: 2767, z: 3197 },
    { x: 2772, z: 3197 },
] as const;

const LOW_WALL_ID = 3565;
const ROPESWING_ID = 3566;
const TIMED_BLADE_LOC_ID = 3567;
const PLANK_IDS = new Set([3570, 3571, 3572]);
const TRAP_TRIGGERS: Readonly<Record<string, { readonly a: { x: number; z: number }; readonly b: { x: number; z: number } }>> = {
    '0,2-0,3': { a: { x: 2761, z: 9573 }, b: { x: 2761, z: 9574 } },
    '1,0-1,1': { a: { x: 2772, z: 9551 }, b: { x: 2772, z: 9552 } },
    '3,2-4,2': { a: { x: 2799, z: 9568 }, b: { x: 2800, z: 9568 } },
    '1,3-1,4': { a: { x: 2772, z: 9584 }, b: { x: 2772, z: 9585 } },
    '3,1-4,1': { a: { x: 2799, z: 9557 }, b: { x: 2800, z: 9557 } },
    '3,3-4,3': { a: { x: 2799, z: 9579 }, b: { x: 2800, z: 9579 } },
    '1,1-2,1': { a: { x: 2777, z: 9557 }, b: { x: 2778, z: 9557 } },
    '1,3-2,3': { a: { x: 2777, z: 9579 }, b: { x: 2778, z: 9579 } },
    '2,2-2,3': { a: { x: 2783, z: 9573 }, b: { x: 2783, z: 9574 } },
    '1,2-2,2': { a: { x: 2777, z: 9568 }, b: { x: 2778, z: 9568 } },
    '2,1-3,1': { a: { x: 2788, z: 9557 }, b: { x: 2789, z: 9557 } },
    '3,2-3,3': { a: { x: 2794, z: 9573 }, b: { x: 2794, z: 9574 } },
};

const edgeKey = brimhavenEdgeKey;

export function readSoloAccountState(s: Session): SoloAccountState {
    const st = s.sdk.getState();
    const p = st?.player ?? { worldX: 0, worldZ: 0, level: 0 };
    const inv = (st?.inventory ?? []).map(i => ({ id: i.id, count: i.count }));
    const equip = ((st?.equipment ?? []) as { id: number; count: number }[]).map(e => ({ id: e.id, count: e.count }));
    return {
        pos: { worldX: p.worldX, worldZ: p.worldZ, level: p.level },
        agilityLevel: s.sdk.getSkill('Agility')?.baseLevel ?? 1,
        agilityXp: s.sdk.getSkillXp('Agility') ?? 0,
        thievingLevel: s.sdk.getSkill('Thieving')?.baseLevel ?? 1,
        hp: s.sdk.getSkill('Hitpoints')?.level ?? 10,
        maxHp: s.sdk.getSkill('Hitpoints')?.baseLevel ?? 10,
        coins: countById(inv, SOLO_ITEMS.coins),
        brimhavenPaid: brimhavenPaid(s),
        inventory: inv,
        equipment: equip,
    };
}

async function maybeEatSolo(s: Session): Promise<boolean> {
    const inv = s.sdk.getInventory();
    const curHp = s.sdk.getSkill('Hitpoints')?.level ?? 10;
    const maxHp = s.sdk.getSkill('Hitpoints')?.baseLevel ?? 10;
    const food = chooseSoloFoodToEat(inv, curHp, maxHp);
    if (!food) return false;
    await s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK' });
    if (curHp <= 6) {
        await waitUntil(s, () => (s.sdk.getSkill('Hitpoints')?.level ?? curHp) > curHp, { timeoutTicks: 2 });
    }
    return true;
}

async function takeGroundItem(s: Session, id: number, at: { x: number; z: number }, maxTicks: number, stop: () => boolean): Promise<boolean> {
    const before = countById(s.sdk.getInventory(), id);
    for (let t = 0; t < maxTicks && !stop() && countById(s.sdk.getInventory(), id) <= before; t++) {
        const g = (s.sdk.getState()?.groundItems ?? []).find(
            (o: { id: number; x: number; z: number }) => o.id === id && Math.abs(o.x - at.x) <= 2 && Math.abs(o.z - at.z) <= 2,
        );
        if (g) {
            await s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: id, reason: 'SDK' });
            await waitUntil(s, () => countById(s.sdk.getInventory(), id) > before, { timeoutTicks: 5 });
        } else {
            await waitTicks(s, 1);
        }
    }
    return countById(s.sdk.getInventory(), id) > before;
}

async function sailShip(
    s: Session,
    npc: RegExp,
    choices: RegExp[],
    deck: { x: number; z: number },
    plan: readonly ('R' | number)[],
    stop: () => boolean,
): Promise<void> {
    const talk = async () => {
        const n = (s.sdk.getState()?.nearbyNpcs ?? [])
            .filter(q => npc.test(q.name) && q.optionsWithIndex.some(o => /^talk-to$/i.test(o.text)))
            .sort((a, b) => a.distance - b.distance)[0];
        if (!n) return { success: false, message: 'no sailor in view' };
        await s.direct({
            type: 'interactNpc',
            npcIndex: n.index,
            optionIndex: n.optionsWithIndex.find(o => /^talk-to$/i.test(o.text))!.opIndex,
            reason: 'SDK',
        });
        return { success: await waitUntil(s, () => stop() || !!s.sdk.getState()?.dialog?.isOpen, { timeoutTicks: 12 }) };
    };
    const crossed = await sail(s, { npc, choices, deck, stop, retryTicks: 1, talk, answerAll: () => sendTalkPlan(s.client, plan) });
    if (!crossed.ok) throw Error(`solo sail failed: ${crossed.detail}`);
    const ashore = await disembark(s, { stop, attempts: 6, missTicks: 1 });
    if (!ashore.ok) throw Error(`solo disembark failed: ${ashore.detail}`);
}

async function earnCoinsInLumbridge(s: Session, tools: SoloTools, stop: () => boolean): Promise<void> {
    clearPack(s);
    await s.direct({ type: 'clickComponent', componentId: RETALIATE_OFF, reason: 'SDK' }).catch(() => {});
    if (countById(s.sdk.getInventory(), SOLO_ITEMS.bronzeSword) > 0) {
        await tools.wearItem(s, SOLO_ITEMS.bronzeSword);
    }
    // The cake stall needs Thieving 5. Two men stand beside the first tile in Lumbridge, and none near the stall.
    if ((s.sdk.getSkill('Thieving')?.baseLevel ?? 1) < 5) await thieveMenTo5(s, tools, stop);
    if (countById(s.sdk.getInventory(), SOLO_ITEMS.knife) < 1) {
        await tools.walkNear(s, SOLO_TILES.knifeSpawn, 1, 80, { stop });
        if (!await takeGroundItem(s, SOLO_ITEMS.knife, SOLO_TILES.knifeSpawn, 150, stop)) {
            throw Error('solo agility: Lumbridge castle knife spawn unavailable');
        }
    }
    const targetTotal = soloShopCoinsNeeded({
        region: 'mainland',
        agilityLevel: s.sdk.getSkill('Agility')?.baseLevel ?? 1,
        agilityXp: s.sdk.getSkillXp('Agility') ?? 0,
        tickets: 0,
        brimhavenPaid: brimhavenPaid(s),
        includePreArenaCakes: false,
        includeWydinFood: false,
    });
    const keepWhileChopping = new Set<number>([
        SOLO_ITEMS.coins,
        SOLO_ITEMS.bronzeSword,
        SOLO_ITEMS.knife,
        BRONZE_AXE,
        SOLO_ITEMS.logs,
        SOLO_ITEMS.shafts,
        SOLO_ITEMS.shrimps,
        SOLO_ITEMS.bread,
        ...SOLO_STARTER_RUNES,
    ]);
    // Round 1 fills 14 log slots (2 shafts + 5 shortbows(u) + 7 longbows(u) = 199 gp + 73 gp Betty runes = 272 gp);
    // round 2 chops exact remaining longbows(u) (+ optional Bronze axe 6 gp) to reach >= 320 gp (4x30 boat fares + 200 arena fee).
    let wantLogs = SHAFT_LOGS + SHORTBOW_LOGS + 7;
    for (let round = 0; round < 4 && !stop(); round++) {
        const curInv = s.sdk.getInventory();
        const effective = countById(curInv, SOLO_ITEMS.coins) + estimateBettyRuneValue(curInv);
        if (effective >= targetTotal) break;
        await chopLogs(s, wantLogs, SOLO_TILES.lumbridgeStore, stop);
        await tools.walkNear(s, SOLO_TILES.lumbridgeStore, 2, 80, { stop });
        await cutBows(s, 0, stop);
        await openShop(s, STORE_KEEPER, stop);
        await sellPack(s, keepWhileChopping, stop);
        const shelf = s.sdk.getState()?.shop?.shopItems.find(i => i.id === LONGBOW_U)?.count ?? 0;
        const afterInv = s.sdk.getInventory();
        const missing = targetTotal - (countById(afterInv, SOLO_ITEMS.coins) + estimateBettyRuneValue(afterInv));
        if (missing <= 6 && countById(afterInv, BRONZE_AXE) > 0) {
            await sellPack(s, new Set([...keepWhileChopping].filter(id => id !== BRONZE_AXE)), stop);
        }
        await s.direct({ type: 'closeModal', reason: 'SDK' });
        const finalInv = s.sdk.getInventory();
        const stillShort = targetTotal - (countById(finalInv, SOLO_ITEMS.coins) + estimateBettyRuneValue(finalInv));
        if (stillShort <= 0) break;
        wantLogs = Math.min(14, longbowsNeededForCoins(stillShort, shelf) + 1);
    }
    // Free shaft and bronze axe slots once coin goal is met so Ardougne cake stealing has maximum pack space.
    for (const dropId of [SOLO_ITEMS.shafts, BRONZE_AXE]) {
        const item = s.sdk.getInventory().find(i => i.id === dropId);
        if (item) {
            await s.direct({ type: 'dropItem', slot: item.slot, reason: 'SDK' });
            await waitTicks(s, 1);
        }
    }
}

async function travelMainlandToBrimhaven(s: Session, tools: SoloTools, stop: () => boolean): Promise<void> {
    const p = s.sdk.getState()!.player!;
    if (soloRegionOf(p) === 'ardougne') {
        // Emergency coin recovery after a mid-arena restock if boat fare is short: pickpocket Ardougne Men (3 gp each).
        if (countById(s.sdk.getInventory(), SOLO_ITEMS.coins) < SOLO_COINS.boatFare) {
            await pickMenPockets(s, tools, SOLO_TILES.ardougneMen, () => countById(s.sdk.getInventory(), SOLO_ITEMS.coins) >= SOLO_COINS.boatFare, stop);
        }
        await tools.walkNear(s, SOLO_TILES.ardougneDock, 2, 160, { stop });
        await sailShip(s, /^captain barnaby$/i, [/^yes please/i], SOLO_TILES.brimhavenDeck, SAILOR_PLAN, stop);
        return;
    }
    // Safe northern road past Draynor (avoids jail guards and dark wizards).
    if (p.worldX > 3060) {
        for (const pt of [
            { x: 3150, z: 3240 },
            { x: 3104, z: 3262 },
            { x: 3060, z: 3265 },
        ]) {
            if (s.sdk.getState()!.player!.worldX > pt.x + 4) {
                await tools.walkNear(s, pt, 3, 120, { stop });
            }
        }
    }
    if (SOLO_STARTER_RUNES.some(id => countById(s.sdk.getInventory(), id) > 0)) {
        await tools.walkNear(s, SOLO_TILES.bettyShop, 2, 80, { stop });
        await openShop(s, /^betty$/i, stop);
        for (let round = 0; round < 5 && !stop() && SOLO_STARTER_RUNES.some(id => countById(s.sdk.getInventory(), id) > 0); round++) {
            const rows = SOLO_STARTER_RUNES
                .map(id => s.sdk.getInventory().find(i => i.id === id))
                .filter((r): r is NonNullable<typeof r> => !!r);
            for (const row of rows.slice(0, 5)) {
                void s.direct({ type: 'shopSell', slot: row.slot, amount: 10, reason: 'SDK' }).catch(() => {});
            }
            await waitTicks(s, 1);
        }
        await s.direct({ type: 'closeModal', reason: 'SDK' });
    }
    // Skip Wydin when carrying enough coins for the pre-arena Ardougne cake boat trip (saves ~34t and 18 gp).
    const needForPreArenaArdy = SOLO_COINS.boatFare * 3 + (brimhavenPaid(s) ? 0 : SOLO_COINS.brimhavenFee);
    const reserveLegacy = SOLO_COINS.boatFare * 2 + (brimhavenPaid(s) ? 0 : SOLO_COINS.brimhavenFee);
    const curCoins = countById(s.sdk.getInventory(), SOLO_ITEMS.coins);
    if (curCoins < needForPreArenaArdy
        && curCoins >= reserveLegacy + SOLO_COINS.wydinFoodReserve
        && foodHpInPack(s.sdk.getInventory()) < 24) {
        await tools.walkNear(s, SOLO_TILES.wydinShop, 2, 60, { stop });
        await openShop(s, /^wydin$/i, stop);
        for (const buyId of [SOLO_ITEMS.cheese, SOLO_ITEMS.banana]) {
            for (let k = 0; k < 3; k++) {
                if (countById(s.sdk.getInventory(), SOLO_ITEMS.coins) <= reserveLegacy + 4) break;
                const line = s.sdk.getState()?.shop?.shopItems.find(i => i.id === buyId && i.count > 0);
                if (!line) break;
                await s.direct({ type: 'shopBuy', slot: line.slot, amount: 1, reason: 'SDK' });
                await waitTicks(s, 1);
            }
        }
        await s.direct({ type: 'closeModal', reason: 'SDK' });
    }
    await tools.walkNear(s, SOLO_TILES.portSarimDock, 2, 60, { stop });
    await sailShip(s, /^(seaman|captain tobias)/i, [/^yes please/i], SOLO_TILES.karamjaDeck, SAILOR_PLAN, stop);
}

function brimhavenGridOf(wx: number, wz: number): { gx: number; gz: number; cx: number; cz: number } {
    const xs = BRIMHAVEN_ARENA.platformX;
    const zs = BRIMHAVEN_ARENA.platformZ;
    let gx = 0;
    let gz = 0;
    for (let i = 1; i < 5; i++) {
        if (Math.abs(wx - xs[i]!) < Math.abs(wx - xs[gx]!)) gx = i;
        if (Math.abs(wz - zs[i]!) < Math.abs(wz - zs[gz]!)) gz = i;
    }
    return { gx, gz, cx: xs[gx]!, cz: zs[gz]! };
}

function onBrimhavenPlatform(p: { worldX: number; worldZ: number }, gx: number, gz: number): boolean {
    return Math.abs(p.worldX - BRIMHAVEN_ARENA.platformX[gx]!) <= 2
        && Math.abs(p.worldZ - BRIMHAVEN_ARENA.platformZ[gz]!) <= 2;
}

function activeEdgeBlocks(edgeCooldownUntil: Map<string, number>, now: number): Set<string> {
    const blocked = new Set<string>();
    for (const [k, until] of edgeCooldownUntil) {
        if (until > now) blocked.add(k);
        else edgeCooldownUntil.delete(k);
    }
    return blocked;
}

async function waitBrimhavenNotDelayed(s: Session): Promise<void> {
    if ((s.sdk.getState()?.player as { delayed?: boolean } | undefined)?.delayed) {
        await waitUntil(s, () => !(s.sdk.getState()?.player as { delayed?: boolean } | undefined)?.delayed, { timeoutTicks: 10 });
    }
}

async function climbOutBrimhavenPit(s: Session): Promise<boolean> {
    const p = s.sdk.getState()!.player!;
    if (!inBrimhavenPit(p)) return false;
    const rope = (s.sdk.getState()?.nearbyLocs ?? [])
        .filter(l => l.id === BRIMHAVEN_ARENA.climbRopeId && l.reachable !== false)
        .sort((a, b) => a.distance - b.distance)[0];
    if (rope) {
        await s.direct({ type: 'interactLoc', x: rope.x, z: rope.z, locId: rope.id, optionIndex: 1, reason: 'SDK' });
        await waitUntil(s, () => inBrimhavenArena(s.sdk.getState()!.player!), { timeoutTicks: 12 });
    } else {
        await waitTicks(s, 1);
    }
    return true;
}

async function stepBrimhavenAdjacentEdge(
    s: Session,
    nx: number,
    nz: number,
    brokenPlanks: Set<string>,
    edgeCooldownUntil: Map<string, number>,
    inPlace = false,
): Promise<void> {
    const xs = BRIMHAVEN_ARENA.platformX;
    const zs = BRIMHAVEN_ARENA.platformZ;
    await waitBrimhavenNotDelayed(s);
    const p0 = s.sdk.getState()!.player!;
    const { gx, gz, cx, cz } = brimhavenGridOf(p0.worldX, p0.worldZ);
    if (Math.abs(nx - gx) + Math.abs(nz - gz) !== 1) {
        await waitTicks(s, 1);
        return;
    }
    const ncx = xs[nx]!;
    const ncz = zs[nz]!;
    const dx = nx - gx;
    const dz = nz - gz;
    const ek = edgeKey(gx, gz, nx, nz);
    const kind = BRIMHAVEN_ARENA_EDGES[ek];

    if (kind === 'timedblade') {
        // Timed blade spawns at t%7==0 for 5 ticks (despawns end of t%7==4) and hits players on the 2 blade tiles
        // at t%7==0 before processPlayers runs. Standing at (cx+dx*4, cz+dz*4) and starting on the true->false
        // transition crosses both blade tiles on t%7==5..6 with 0 damage.
        const midX = (cx + ncx) >> 1;
        const midZ = (cz + ncz) >> 1;
        const nearX = cx + dx * 4;
        const nearZ = cz + dz * 4;
        const entryX = ncx - dx * 2;
        const entryZ = ncz - dz * 2;
        const bladeUp = () => (s.sdk.getState()?.nearbyLocs ?? []).some(
            l => l.id === TIMED_BLADE_LOC_ID && Math.abs(l.x - midX) <= 1 && Math.abs(l.z - midZ) <= 1,
        );
        let sawUp = bladeUp();
        if (Math.abs(p0.worldX - nearX) + Math.abs(p0.worldZ - nearZ) > 0) {
            await s.direct({ type: 'walkTo', x: nearX, z: nearZ, running: true, reason: 'SDK' });
            await waitUntil(s, () => {
                if (bladeUp()) sawUp = true;
                const cur = s.sdk.getState()!.player!;
                return (cur.worldX === nearX && cur.worldZ === nearZ) || cur.level < 3;
            }, { timeoutTicks: 6 });
        }
        // If we did not witness the blade up yet, wait up to 3t for it to rise so we never step onto it on t%7==5.
        for (let w = 0; w < 3 && !sawUp && !bladeUp(); w++) {
            await waitTicks(s, 1);
            if (bladeUp()) sawUp = true;
        }
        for (let b = 0; b < 6 && bladeUp(); b++) {
            sawUp = true;
            await waitTicks(s, 1);
        }
        await waitBrimhavenNotDelayed(s);
        await s.direct({ type: 'walkTo', x: entryX, z: entryZ, running: true, reason: 'SDK' });
        await waitUntil(s, () => {
            const cur = s.sdk.getState()!.player!;
            return brimhavenOnDestSide(cur, ncx, ncz, dx, dz) || cur.level < 3;
        }, { timeoutTicks: 10 });
        if (!brimhavenOnDestSide(s.sdk.getState()!.player!, ncx, ncz, dx, dz)) {
            edgeCooldownUntil.set(ek, s.tick() + 14);
        } else {
            edgeCooldownUntil.delete(ek);
        }
        return;
    }

    const trap = TRAP_TRIGGERS[ek];
    if (trap) {
        const target = dx > 0 || dz > 0 ? trap.a : trap.b;
        let xp0 = s.sdk.getSkillXp('Agility') ?? 0;
        await s.direct({ type: 'walkTo', x: target.x, z: target.z, running: true, reason: 'SDK' });
        let lastX = p0.worldX;
        let lastZ = p0.worldZ;
        let movedTick = s.tick();
        let retried = false;
        const endTick = s.tick() + 14;
        while (s.tick() < endTick) {
            const hit = await waitUntil(s, () => {
                const cur = s.sdk.getState()!.player!;
                if (!brimhavenOnDestSide(cur, ncx, ncz, dx, dz)) {
                    xp0 = s.sdk.getSkillXp('Agility') ?? xp0;
                }
                const delayed = Boolean((cur as { delayed?: boolean }).delayed);
                if (cur.worldX !== lastX || cur.worldZ !== lastZ || cur.animId !== -1 || delayed) movedTick = s.tick();
                lastX = cur.worldX;
                lastZ = cur.worldZ;
                if (brimhavenOnDestSide(cur, ncx, ncz, dx, dz) || cur.level < 3) return true;
                return !retried && s.tick() - movedTick >= 2 && cur.animId === -1 && !delayed;
            }, { timeoutTicks: Math.max(1, endTick - s.tick()) });
            const cur = s.sdk.getState()!.player!;
            if (brimhavenOnDestSide(cur, ncx, ncz, dx, dz) || cur.level < 3) break;
            if (!retried && s.tick() - movedTick >= 2 && cur.animId === -1 && !(cur as { delayed?: boolean }).delayed) {
                retried = true;
                await s.direct({ type: 'walkTo', x: target.x, z: target.z, running: true, reason: 'SDK' });
                continue;
            }
            if (!hit) break;
        }
        await settleBrimhavenTrapLanding(s, xp0);
        const pAfter = s.sdk.getState()!.player!;
        // A failed roll is chance: a second try is shorter than another way, so it leaves no block on the edge.
        if (brimhavenOnDestSide(pAfter, ncx, ncz, dx, dz)) edgeCooldownUntil.delete(ek);
        return;
    }

    const pNow = s.sdk.getState()!.player!;
    const locs = s.sdk.getState()?.nearbyLocs ?? [];
    const minX = Math.min(cx, ncx), maxX = Math.max(cx, ncx);
    const minZ = Math.min(cz, ncz), maxZ = Math.max(cz, ncz);
    const broken = locs.filter(l => l.id === 3576 && (dx !== 0 ? l.x > minX && l.x < maxX : l.z > minZ && l.z < maxZ));
    const curAgilLv = s.sdk.getSkill('Agility')?.level ?? 1;
    const isRopeSwing = kind === 'ropeswing';
    const obs = locs
        .filter(l => BRIMHAVEN_ARENA.obstacleIds.has(l.id)
            && (isRopeSwing && l.id === ROPESWING_ID ? true : l.reachable !== false)
            && curAgilLv >= (BRIMHAVEN_ARENA.obstacleMinLevel.get(l.id) ?? 1)
            && !brokenPlanks.has(`${l.id}:${l.x},${l.z}`)
            && !(PLANK_IDS.has(l.id) && broken.some(b => (dx !== 0 ? b.z === l.z : b.x === l.x)))
            && (dx !== 0
                ? l.x >= minX + 2 && l.x <= maxX - 2 && Math.abs(l.z - cz) <= 2
                : l.z >= minZ + 2 && l.z <= maxZ - 2 && Math.abs(l.x - cx) <= 2))
        .sort((a, b) => {
            // Each ropeswing edge has two opposing 3566 locs; the one closer to our start platform swings forward.
            if (isRopeSwing) {
                const da = dx > 0 ? a.x - cx : dx < 0 ? cx - a.x : dz > 0 ? a.z - cz : cz - a.z;
                const db = dx > 0 ? b.x - cx : dx < 0 ? cx - b.x : dz > 0 ? b.z - cz : cz - b.z;
                return da - db;
            }
            return (Math.abs(a.x - pNow.worldX) + Math.abs(a.z - pNow.worldZ))
                - (Math.abs(b.x - pNow.worldX) + Math.abs(b.z - pNow.worldZ));
        })[0];
    if (!obs) {
        edgeCooldownUntil.set(ek, s.tick() + 20);
        await waitTicks(s, 1);
        return;
    }

    // Step cardinal-adjacent for oploc1 obstacles (skip for aploc1 ropeswing whose loc hangs over the pit).
    if (obs.id === LOW_WALL_ID) {
        // Low wall (loc 3565) has length=2 along the bridge axis: approach tiles are obs-1 (positive dir) and obs+2 (negative dir).
        const ax = dx > 0 ? obs.x - 1 : dx < 0 ? obs.x + 2 : obs.x;
        const az = dz > 0 ? obs.z - 1 : dz < 0 ? obs.z + 2 : obs.z;
        if (pNow.worldX !== ax || pNow.worldZ !== az) {
            await s.direct({ type: 'walkTo', x: ax, z: az, running: true, reason: 'SDK' });
            await waitUntil(s, () => {
                const cur = s.sdk.getState()!.player!;
                return (cur.worldX === ax && cur.worldZ === az) || cur.level < 3;
            }, { timeoutTicks: 6 });
        }
    } else if (obs.id !== ROPESWING_ID) {
        const dObs = Math.abs(pNow.worldX - obs.x) + Math.abs(pNow.worldZ - obs.z);
        if (dObs === 0 || dObs > 2) {
            await s.direct({ type: 'walkTo', x: obs.x - dx, z: obs.z - dz, running: true, reason: 'SDK' });
            await waitUntil(s, () => {
                const cur = s.sdk.getState()!.player!;
                const d = Math.abs(cur.worldX - obs.x) + Math.abs(cur.worldZ - obs.z);
                return (d >= 1 && d <= 2) || cur.level < 3;
            }, { timeoutTicks: 6 });
        }
    } else if (Math.abs(pNow.worldX - (cx + dx * 2)) + Math.abs(pNow.worldZ - (cz + dz * 2)) > 2) {
        await s.direct({ type: 'walkTo', x: cx + dx * 2, z: cz + dz * 2, running: true, reason: 'SDK' });
        await waitTicks(s, 2);
    }

    const cantReach = gameTextWatch(() => s.sdk.getState()?.gameMessages, /can't reach that|can't use that rope swing/i);
    const clickObs = () => s.direct({ type: 'interactLoc', x: obs.x, z: obs.z, locId: obs.id, optionIndex: 1, reason: 'SDK' }) as Promise<{ success?: boolean; data?: { routed?: boolean } } | undefined>;
    let reply = await clickObs();
    if (isRopeSwing && (reply?.success === false || reply?.data?.routed === false)) {
        await s.direct({ type: 'walkTo', x: cx + dx * 2, z: cz + dz * 2, running: true, reason: 'SDK' });
        await waitUntil(s, () => s.sdk.getState()!.player!.worldX === cx + dx * 2 && s.sdk.getState()!.player!.worldZ === cz + dz * 2, { timeoutTicks: 4 });
        reply = await clickObs();
    }
    if (reply?.success === false || reply?.data?.routed === false || cantReach()) {
        edgeCooldownUntil.set(ek, s.tick() + 25);
        await waitTicks(s, 1);
        return;
    }

    const pClick = s.sdk.getState()!.player!;
    let xp0 = s.sdk.getSkillXp('Agility') ?? 0;
    const arrivedDest = (cur: { worldX: number; worldZ: number; animId?: number }) => {
        if (cur.animId !== -1) return false;
        if (onBrimhavenPlatform(cur, nx, nz)) return true;
        return brimhavenOnDestSide(cur, ncx, ncz, dx, dz);
    };
    const isStuckIdle = (cur: { worldX: number; worldZ: number; animId?: number; delayed?: boolean }) =>
        cur.worldX === pClick.worldX && cur.worldZ === pClick.worldZ && cur.animId === -1 && !cur.delayed;
    const waitEnd = s.tick() + 20;
    let movedTick = s.tick();
    let started = false;
    let retriedClick = false;
    while (s.tick() < waitEnd) {
        const done = await waitUntil(s, () => {
            const cur = s.sdk.getState()!.player!;
            if (!brimhavenOnDestSide(cur, ncx, ncz, dx, dz)) {
                xp0 = s.sdk.getSkillXp('Agility') ?? xp0;
            }
            const curState = cur as { worldX: number; worldZ: number; animId?: number; delayed?: boolean };
            if (!isStuckIdle(curState)) {
                started = true;
                movedTick = s.tick();
            }
            return cantReach()
                || arrivedDest(cur)
                || cur.level < 3
                || (s.sdk.getSkillXp('Agility') ?? 0) > xp0
                || (started && isStuckIdle(curState) && s.tick() - movedTick >= 1)
                || (!retriedClick && s.tick() - movedTick >= 2 && isStuckIdle(curState))
                || (s.tick() - movedTick >= 6 && isStuckIdle(curState));
        }, { timeoutTicks: Math.max(1, waitEnd - s.tick()) });
        const cur = s.sdk.getState()!.player!;
        const curState = cur as { worldX: number; worldZ: number; animId?: number; delayed?: boolean };
        if (cantReach() || arrivedDest(cur) || cur.level < 3 || (s.sdk.getSkillXp('Agility') ?? 0) > xp0) break;
        if (started && isStuckIdle(curState) && s.tick() - movedTick >= 1) break;
        if (!retriedClick && s.tick() - movedTick >= 2 && isStuckIdle(curState)) {
            retriedClick = true;
            await clickObs();
            continue;
        }
        if (!done) break;
    }
    const pEnd = s.sdk.getState()!.player!;
    if (inBrimhavenPit(pEnd) && PLANK_IDS.has(obs.id)) {
        brokenPlanks.add(`${obs.id}:${obs.x},${obs.z}`);
    }
    if (pEnd.level === 3 && (arrivedDest(pEnd) || (s.sdk.getSkillXp('Agility') ?? 0) > xp0)) {
        edgeCooldownUntil.delete(ek);
        await settleBrimhavenTrapLanding(s, xp0);
    } else if (pEnd.level === 3 && !inPlace && !started) {
        edgeCooldownUntil.set(ek, s.tick() + 20);
    }
}

async function runBrimhavenTo52(s: Session, tools: SoloTools, stop: () => boolean): Promise<void> {
    const p0 = s.sdk.getState()!.player!;
    if (!inBrimhavenArena(p0) && !inBrimhavenPit(p0)) {
        await tools.walkNear(s, SOLO_TILES.brimhavenArena, 2, 160, { ignoreHunters: true, stop });
        const deadline = s.tick() + 60;
        await payBrimhavenFee(s, deadline, () => { if (stop()) throw Error('stopped'); }, () => waitTicks(s, 1).then(() => {}));
        for (let t = 0; t < 20 && !inBrimhavenArena(s.sdk.getState()!.player!) && !stop(); t++) {
            const ladder = (s.sdk.getState()?.nearbyLocs ?? []).find(l => l.id === BRIMHAVEN_ARENA.ladderDown.id) ?? BRIMHAVEN_ARENA.ladderDown;
            await s.direct({ type: 'interactLoc', x: ladder.x, z: ladder.z, locId: ladder.id, optionIndex: 1, reason: 'SDK' });
            await waitUntil(s, () => inBrimhavenArena(s.sdk.getState()!.player!), { timeoutTicks: 4 });
        }
        if (!inBrimhavenArena(s.sdk.getState()!.player!)) throw Error('solo agility: failed to descend Brimhaven ladder');
    }

    const brokenPlanks = new Set<string>();
    const edgeCooldownUntil = new Map<string, number>();
    const arenaStartTick = s.tick();
    let lastArenaLog = -Infinity;
    let taggedHint = '';
    let lastHintKey = '';
    let lastHintAt = s.tick();
    let eligible = false;
    let pillarsTagged = 0;
    const toGrid = (wx = s.sdk.getState()!.player!.worldX, wz = s.sdk.getState()!.player!.worldZ) => brimhavenGridOf(wx, wz);

    const logArena = (force = false) => {
        const now = s.tick();
        if (!force && now - lastArenaLog < 100) return;
        lastArenaLog = now;
        const p = s.sdk.getState()?.player;
        const xp = s.sdk.getSkillXp('Agility') ?? 0;
        const lvl = s.sdk.getSkill('Agility')?.level ?? 1;
        const hp = s.sdk.getSkill('Hitpoints')?.level ?? 10;
        const maxHp = s.sdk.getSkill('Hitpoints')?.baseLevel ?? 10;
        const food = foodHpInPack(s.sdk.getInventory());
        const tickets = countById(s.sdk.getInventory(), SOLO_ITEMS.ticket);
        console.log(`SOLO_ARENA t=${now} arenaTicks=${now - arenaStartTick} lvl=${lvl} xp=${xp} hp=${hp}/${maxHp} food=${food} tickets=${tickets} pillars=${pillarsTagged} pos=${p?.worldX ?? 0},${p?.worldZ ?? 0},${p?.level ?? 0}`);
    };

    const doneArena = () => {
        const xp = s.sdk.getSkillXp('Agility') ?? 0;
        const tickets = countById(s.sdk.getInventory(), SOLO_ITEMS.ticket);
        return (s.sdk.getSkill('Agility')?.baseLevel ?? 1) >= WILDY_ENTRY_LEVEL || brimhavenTargetMet(xp, tickets);
    };

    logArena(true);
    for (let iter = 0; iter < 1500 && !stop() && !doneArena(); iter++) {
        await tools.ensureRunOn(s);
        await maybeEatSolo(s);
        logArena(false);
        const p = s.sdk.getState()!.player!;
        if (await climbOutBrimhavenPit(s)) continue;
        if (!inBrimhavenArena(p)) break;
        if (s.sdk.getState()?.dialog?.isOpen) {
            await s.direct({ type: 'closeModal', reason: 'SDK' });
        }

        const client = s.client as { hintType?: number; hintTileX?: number; hintTileZ?: number } | undefined;
        const hint = client?.hintType === 2 && Number.isInteger(client.hintTileX) && Number.isInteger(client.hintTileZ)
            ? { x: client.hintTileX!, z: client.hintTileZ! }
            : undefined;
        const hintKey = hint ? `${hint.x},${hint.z}` : '';
        if (hintKey && hintKey !== lastHintKey) {
            if (lastHintKey && taggedHint !== lastHintKey) eligible = false;
            lastHintKey = hintKey;
            lastHintAt = s.tick();
            brokenPlanks.clear(); // agilityarena_clerk.rs2:86 rebuilds planks on every 98-tick rotation.
        }

        const { gx, gz } = toGrid(p.worldX, p.worldZ);
        const tg = hint ? toGrid(hint.x, hint.z) : null;
        const inv = s.sdk.getInventory();
        const decision = chooseBrimhavenStep({
            gx,
            gz,
            agilityLevel: s.sdk.getSkill('Agility')?.level ?? 1,
            hp: s.sdk.getSkill('Hitpoints')?.level ?? 10,
            foodHp: foodHpInPack(inv),
            currentXp: s.sdk.getSkillXp('Agility') ?? 0,
            tickets: countById(inv, SOLO_ITEMS.ticket),
            eligible,
            currentTagged: Boolean(hintKey && hintKey === taggedHint),
            pillar: tg ? { gx: tg.gx, gz: tg.gz } : null,
            ticksToNextPillar: Math.max(0, BRIMHAVEN_PILLAR_CYCLE_TICKS - (s.tick() - lastHintAt)),
            blocked: activeEdgeBlocks(edgeCooldownUntil, s.tick()),
            idleMode: 'low_wall',
            chaseAllPillarsFromLevel: 20,
            opportunisticMaxTicks: 35,
            damageWeightOverride: foodHpInPack(inv) > 30 ? 1.5 : 5,
        });

        if (decision.kind === 'leave_for_food') {
            logArena(true);
            return;
        }
        if (decision.kind === 'tag_pillar' && hint && tg) {
            const pillar = (s.sdk.getState()?.nearbyLocs ?? [])
                .filter(l => BRIMHAVEN_ARENA.pillarLocIds.includes(l.id) && Math.abs(l.x - hint.x) <= 1 && Math.abs(l.z - hint.z) <= 1)
                .sort((a, b) => (a.reachable === false ? 1 : 0) - (b.reachable === false ? 1 : 0))[0];
            if (pillar && pillar.reachable !== false && (onBrimhavenPlatform(p, tg.gx, tg.gz) || pillar.distance <= 3)) {
                const tBefore = countById(s.sdk.getInventory(), SOLO_ITEMS.ticket);
                const cantReach = gameTextWatch(() => s.sdk.getState()?.gameMessages, /can't reach that/i);
                let failed = false;
                // A level-up box is also an open box, so only the text of the pillar counts as a tag.
                const pillarBox = () => {
                    const box = s.sdk.getState()?.dialog;
                    return !!box?.isOpen && /pillar|agility arena ticket/i.test(JSON.stringify(box));
                };
                // A watch stays true after its first hit, so each click needs a new one.
                const tagMsgWatch = gameTextWatch(
                    () => s.sdk.getState()?.gameMessages,
                    /more than one pillar|tag the next|received an Agility Arena Ticket|only get one ticket at a time/i,
                );
                await s.direct({ type: 'interactLoc', x: pillar.x, z: pillar.z, locId: pillar.id, optionIndex: 1, reason: 'SDK' });
                const tagged = await waitUntil(
                    s,
                    () => countById(s.sdk.getInventory(), SOLO_ITEMS.ticket) > tBefore
                        || tagMsgWatch()
                        || pillarBox()
                        || (failed ||= cantReach()),
                    { timeoutTicks: 8 },
                );
                if (s.sdk.getState()?.dialog?.isOpen) await s.direct({ type: 'closeModal', reason: 'SDK' });
                if (tagged && !failed) {
                    taggedHint = hintKey;
                    pillarsTagged++;
                    eligible = true;
                    continue;
                }
            }
            // Step onto a walkable tile beside the pillar before interacting so bridge-stub positions never trigger cant_reach.
            await s.direct({ type: 'walkTo', x: tg.cx, z: Math.max(9545, tg.cz - 1), running: true, reason: 'SDK' });
            await waitTicks(s, 2);
            continue;
        }
        if (decision.kind === 'step_edge') {
            await stepBrimhavenAdjacentEdge(s, decision.nx, decision.nz, brokenPlanks, edgeCooldownUntil, decision.inPlace);
            continue;
        }
        await waitTicks(s, 2);
    }
    logArena(true);
}

async function leaveBrimhavenAndRedeem(s: Session, tools: SoloTools, stop: () => boolean): Promise<void> {
    const brokenPlanks = new Set<string>();
    const edgeCooldownUntil = new Map<string, number>();
    for (let t = 0; t < 180 && !stop() && (inBrimhavenArena(s.sdk.getState()!.player!) || inBrimhavenPit(s.sdk.getState()!.player!)); t++) {
        await maybeEatSolo(s);
        if (await climbOutBrimhavenPit(s)) continue;
        const p = s.sdk.getState()!.player!;
        if (!inBrimhavenArena(p)) break;
        const { gx, gz } = brimhavenGridOf(p.worldX, p.worldZ);
        if (gx === 4 && gz === 4) {
            const up = (s.sdk.getState()?.nearbyLocs ?? []).find(l => l.id === BRIMHAVEN_ARENA.ladderUp.id);
            if (up && up.reachable !== false && onBrimhavenPlatform(p, 4, 4)) {
                await s.direct({ type: 'interactLoc', x: up.x, z: up.z, locId: up.id, optionIndex: 1, reason: 'SDK' });
                await waitUntil(s, () => !inBrimhavenArena(s.sdk.getState()!.player!), { timeoutTicks: 10 });
                continue;
            }
            await s.direct({ type: 'walkTo', x: BRIMHAVEN_ARENA.ladderUp.x, z: BRIMHAVEN_ARENA.ladderUp.z - 1, running: true, reason: 'SDK' });
            await waitTicks(s, 2);
            continue;
        }
        const curAgil = s.sdk.getSkill('Agility')?.level ?? 1;
        const hp = s.sdk.getSkill('Hitpoints')?.level ?? 10;
        const foodHp = foodHpInPack(s.sdk.getInventory());
        // Without food two hits on the way out can kill, so such a walk needs 9 Hitpoints.
        const riskFrom = foodHp > 0 ? 7 : 9;
        const safeOnly = isBrimhavenSafeOnlyHp(hp, foodHp) || foodHp <= 0 && hp < riskFrom;
        const blocked = activeEdgeBlocks(edgeCooldownUntil, s.tick());
        const plan = planBrimhavenPath(gx, gz, 4, 4, { agilityLevel: curAgil, hp, foodHp, safeOnly, damageWeight: 30, blocked })
            ?? (hp >= riskFrom ? planBrimhavenPath(gx, gz, 4, 4, { agilityLevel: curAgil, hp, foodHp, safeOnly: false, damageWeight: 40, blocked }) : undefined);
        if (!plan) {
            // Too few Hitpoints and no exit edge without damage: wait safely for natural HP regen instead of risking HP_FLOOR.
            await waitTicks(s, 4);
            continue;
        }
        await stepBrimhavenAdjacentEdge(s, plan.next.nx, plan.next.nz, brokenPlanks, edgeCooldownUntil, false);
    }
    const tickets = countById(s.sdk.getInventory(), SOLO_ITEMS.ticket);
    if (tickets <= 0 || (s.sdk.getSkill('Agility')?.baseLevel ?? 1) >= WILDY_ENTRY_LEVEL) return;
    await tools.walkNear(s, BRIMHAVEN_ARENA.traderTile, 2, 30, { stop });
    const trader = (s.sdk.getState()?.nearbyNpcs ?? []).find(n => /jack/i.test(n.name));
    if (!trader) throw Error('solo agility: Pirate Jackie the Fruit not found');
    const op = trader.optionsWithIndex.find(o => /trade/i.test(o.text)) ?? trader.optionsWithIndex[0];
    if (op) await s.sdk.sendInteractNpc(trader.index, op.opIndex);
    await waitUntil(s, () => !!s.sdk.getState()?.interface?.isOpen, { timeoutTicks: 10 });
    const clicks = brimhavenRedeemClicks(tickets);
    const btn10 = componentId('agilityarena_trade:com_96');
    const btn1 = componentId('agilityarena_trade:com_94');
    for (let k = 0; k < clicks.tens && !stop(); k++) {
        await s.direct({ type: 'clickComponent', componentId: btn10, reason: 'SDK' });
        await waitTicks(s, 1);
    }
    for (let k = 0; k < clicks.ones && !stop(); k++) {
        await s.direct({ type: 'clickComponent', componentId: btn1, reason: 'SDK' });
        await waitTicks(s, 1);
    }
    await s.direct({ type: 'closeModal', reason: 'SDK' });
    await waitUntil(s, () => countById(s.sdk.getInventory(), SOLO_ITEMS.ticket) < tickets, { timeoutTicks: 4 });
}

async function travelKaramjaToArdougne(s: Session, tools: SoloTools, stop: () => boolean): Promise<void> {
    if (countById(s.sdk.getInventory(), SOLO_ITEMS.coins) < SOLO_COINS.boatFare) {
        for (const at of BRIMHAVEN_COINS) {
            if (countById(s.sdk.getInventory(), SOLO_ITEMS.coins) >= SOLO_COINS.boatFare) break;
            await tools.walkNear(s, at, 1, 60, { stop });
            await takeGroundItem(s, SOLO_ITEMS.coins, at, 6, stop);
        }
    }
    await tools.walkNear(s, SOLO_TILES.brimhavenDock, 2, 200, { ignoreHunters: true, stop });
    await sailShip(
        s,
        /^customs officer$/i,
        [/journey on this ship/i, /search away/i, /^ok\.?$/i],
        SOLO_TILES.ardougneDeck,
        CUSTOMS_PLAN,
        stop,
    );
}

async function pickMenPockets(s: Session, tools: SoloTools, at: { x: number; z: number; level: number }, done: () => boolean, stop: () => boolean): Promise<void> {
    await tools.walkNear(s, at, 3, 160, { stop });
    const stunWatch = () => gameTextWatch(() => s.sdk.getState()?.gameMessages, /you've been stunned/i);
    let stunned = stunWatch();
    let stunUntil = -1;
    // A man behind a closed door takes no click: leave him for a while, or the account stands until the idle guard ends the run.
    const leaveUntil = new Map<number, number>();
    for (let t = 0; t < 160 && !stop() && !done(); t++) {
        await maybeEatSolo(s);
        if (stunned()) {
            stunned = stunWatch();
            stunUntil = s.tick() + 8;
        }
        if (s.tick() < stunUntil) {
            await waitTicks(s, 1);
            continue;
        }
        if (s.sdk.getState()?.dialog?.isOpen) await s.direct({ type: 'closeModal', reason: 'SDK' });
        const target = (s.sdk.getState()?.nearbyNpcs ?? [])
            .filter(n => /^(man|woman)$/i.test(n.name) && n.hp !== 0 && n.reachable !== false && (leaveUntil.get(n.index) ?? 0) <= s.tick() && n.optionsWithIndex.some(o => /^pickpocket$/i.test(o.text)))
            .sort((a, b) => a.distance - b.distance)[0];
        if (!target) {
            await waitTicks(s, 1);
            continue;
        }
        const xp0 = s.sdk.getSkillXp('Thieving') ?? 0;
        const op = target.optionsWithIndex.find(o => /^pickpocket$/i.test(o.text))!.opIndex;
        const reply = await s.direct({ type: 'interactNpc', npcIndex: target.index, optionIndex: op, reason: 'SDK' }) as { success?: boolean; data?: { routed?: boolean } } | undefined;
        if (reply?.success === false || reply?.data?.routed === false) {
            leaveUntil.set(target.index, s.tick() + 15);
            await waitTicks(s, 1);
            continue;
        }
        await waitUntil(s, () => (s.sdk.getSkillXp('Thieving') ?? 0) > xp0 || stunned(), { timeoutTicks: 4 });
    }
}

async function thieveMenTo5(s: Session, tools: SoloTools, stop: () => boolean): Promise<void> {
    const at = soloRegionOf(s.sdk.getState()!.player!) === 'ardougne' ? SOLO_TILES.ardougneMen : SOLO_TILES.lumbridgeMen;
    await pickMenPockets(s, tools, at, () => (s.sdk.getSkill('Thieving')?.baseLevel ?? 1) >= 5, stop);
}

async function stockCakesAtArdougne(s: Session, tools: SoloTools, stop: () => boolean): Promise<void> {
    if (countById(s.sdk.getInventory(), SOLO_ITEMS.bronzeSword) > 0) {
        await tools.wearItem(s, SOLO_ITEMS.bronzeSword);
    }
    const preArena = (s.sdk.getSkill('Agility')?.baseLevel ?? 1) < WILDY_ENTRY_LEVEL;
    const leaveHp = preArena ? SOLO_PRE_ARENA_FOOD_TARGET_HP : SOLO_WILDY_FOOD_TARGET_HP;
    const targetHp = preArena ? SOLO_PRE_ARENA_FOOD_TARGET_HP : SOLO_WILDY_FOOD_FULL_HP;
    const deadline = s.tick() + 550;
    const foodHp = () => foodHpInPack(s.sdk.getInventory());
    const maxSlots = preArena ? SOLO_PRE_ARENA_MAX_SLOTS : 28;
    const hasSwapFood = () => s.sdk.getInventory().some(i => i.id === SOLO_ITEMS.bread || i.id === SOLO_ITEMS.chocSlice);
    await tools.walkNear(s, SOLO_TILES.bakerTuck, 2, 60, { stop });
    const steal = () => stealAtBakerTuck(s, {
        done: () => stop()
            || foodHp() >= targetHp
            || (s.sdk.getInventory().length >= maxSlots && !hasSwapFood()),
        // Swap 5-HP bread/chocolate slices for 12-HP cakes during the 8t respawn if pack nears the slot cap.
        keep: id => id === SOLO_ITEMS.cake || s.sdk.getInventory().length < maxSlots - 2,
        deadline,
        maxWatched: 12,
        hpLow: () => (s.sdk.getSkill('Hitpoints')?.level ?? 10) <= 5,
        eat: () => maybeEatSolo(s),
        walkTo: async dest => tools.walkNear(s, dest, 1, 60, { stop }),
    });
    // A guard can stand at the stall for hundreds of ticks. With enough food for the course, go; without it, look again.
    for (let look = 0; look < 40 && !stop() && s.tick() < deadline; look++) {
        const r = await steal();
        if (r.why !== 'guard' || foodHp() >= leaveHp) break;
    }
}

async function pullArdyLeverAndEnterWildy(s: Session, tools: SoloTools, watch: WildWatch | undefined, stop: () => boolean): Promise<string[]> {
    if (countById(s.sdk.getInventory(), SOLO_ITEMS.bronzeSword) > 0) {
        await tools.wearItem(s, SOLO_ITEMS.bronzeSword);
    }
    await tools.walkNear(s, SOLO_TILES.ardyLever, 1, 100, { stop });
    const combat = (s.sdk.getState()?.player as { combatLevel?: number } | undefined)?.combatLevel ?? 3;
    const hunters = watch ? watch.soloHunters(s.sdk.getState() as never, combat) : [];
    if (hunters.length > 0) return hunters;
    for (let t = 0; t < 40 && !stop() && (s.sdk.getState()?.player?.worldZ ?? 0) < 3800; t++) {
        const dlg = s.sdk.getDialog();
        if (dlg?.isOpen) {
            if (!dlg.isWaiting) {
                const yes = (dlg.options ?? []).find(o => /yes please, don't show|yes i'm brave/i.test(o.text));
                await s.sdk.sendClickDialog(yes ? yes.index : 0);
            }
            await waitTicks(s, 1);
            continue;
        }
        const lever = (s.sdk.getState()?.nearbyLocs ?? []).find(l => l.id === SOLO_TILES.ardyLeverLoc.id) ?? SOLO_TILES.ardyLeverLoc;
        await s.direct({ type: 'interactLoc', x: lever.x, z: lever.z, locId: lever.id, optionIndex: 1, reason: 'SDK' });
        await waitUntil(s, () => (s.sdk.getState()?.player?.worldZ ?? 0) >= 3800 || !!s.sdk.getDialog()?.isOpen, { timeoutTicks: 8 });
    }
    if ((s.sdk.getState()?.player?.worldZ ?? 0) < 3800) {
        throw Error('solo agility: Ardougne Wilderness lever pull failed');
    }
    return [];
}

async function walkDesertedKeepToWildyGate(s: Session, tools: SoloTools, stop: () => boolean): Promise<void> {
    const p0 = s.sdk.getState()!.player!;
    if (p0.worldX >= 3145 && p0.worldZ >= 3900 && p0.worldZ <= 3951) {
        await tools.walkNear(s, { x: 3158, z: 3950, level: 0 }, 1, 40, { ignoreHunters: true, stop });
        const swordWorn = ((s.sdk.getState()?.equipment ?? []) as { id: number }[]).some(e => e.id === SOLO_ITEMS.bronzeSword);
        for (let t = 0; t < 30 && !stop() && (s.sdk.getState()?.player?.worldZ ?? 0) < 3952; t++) {
            await maybeEatSolo(s);
            const web = (s.sdk.getState()?.nearbyLocs ?? []).find(
                l => l.id === SOLO_TILES.desertedKeepWeb.id && l.x === SOLO_TILES.desertedKeepWeb.x && l.z === SOLO_TILES.desertedKeepWeb.z,
            );
            if (web) {
                const knife = s.sdk.getInventory().find(i => i.id === SOLO_ITEMS.knife);
                if (!swordWorn && knife) {
                    await s.direct({ type: 'useItemOnLoc', itemSlot: knife.slot, x: web.x, z: web.z, locId: web.id, reason: 'SDK' });
                } else {
                    await s.direct({ type: 'interactLoc', x: web.x, z: web.z, locId: web.id, optionIndex: 1, reason: 'SDK' });
                }
                await waitTicks(s, 2);
            } else {
                await s.direct({ type: 'walkTo', x: 3158, z: 3952, running: true, reason: 'SDK' });
                await waitUntil(s, () => (s.sdk.getState()?.player?.worldZ ?? 0) >= 3952, { timeoutTicks: 5 });
            }
        }
    }
    const cur = s.sdk.getState()!.player!;
    if (cur.worldZ >= 3900) {
        for (const wp of DESERTED_KEEP_TO_WILDY_WAY) {
            if (s.sdk.getState()!.player!.worldX > wp.x + wp.tol || wp === DESERTED_KEEP_TO_WILDY_WAY.at(-1)) {
                await tools.walkNear(s, wp, wp.tol, 120, { ignoreHunters: true, stop });
            }
        }
    } else {
        await tools.walkNear(s, SOLO_TILES.wildyCourseGate, 1, 520, { ignoreHunters: true, stop });
    }
}

const BANANA_TREES = new Set([2073, 2074, 2075, 2076, 2077]);

/** Picks the trees of the Musa Point plantation from east to west, on the road to Brimhaven. */
async function pickBananas(s: Session, tools: SoloTools, stop: () => boolean): Promise<void> {
    await tools.walkNear(s, { x: 2929, z: 3159, level: 0 }, 2, 80, { stop });
    const have = () => countById(s.sdk.getInventory(), SOLO_ITEMS.banana);
    for (let t = 0; t < 90 && !stop() && have() < SOLO_BANANAS && s.sdk.getInventory().length < 27; t++) {
        const p = s.sdk.getState()!.player!;
        const tree = (s.sdk.getState()?.nearbyLocs ?? [])
            .filter(l => BANANA_TREES.has(l.id) && l.reachable !== false)
            .sort((a, b) => Math.max(Math.abs(a.x - p.worldX), Math.abs(a.z - p.worldZ)) - Math.max(Math.abs(b.x - p.worldX), Math.abs(b.z - p.worldZ)) || a.x - b.x)[0];
        if (!tree) { await waitTicks(s, 1); continue; }
        const n = have();
        await s.direct({ type: 'interactLoc', x: tree.x, z: tree.z, locId: tree.id, optionIndex: 1, reason: 'SDK' });
        await waitUntil(s, () => have() > n, { timeoutTicks: Math.max(3, tree.distance + 1) });
    }
}

/** Runs the entire solo setup from any relog state until the account is ready for Wilderness laps at Agility >= 52. */
export async function runSoloAgilitySetup(
    s: Session,
    tools: SoloTools,
    watch: WildWatch | undefined,
    stop: () => boolean,
): Promise<{ hunters: string[] }> {
    // Handle a relog while standing on a boat deck (level 1 outside Brimhaven Arena).
    const startPos = s.sdk.getState()?.player;
    if (startPos && startPos.level === 1 && !inBrimhavenArena(startPos)) {
        await disembark(s, { stop, attempts: 6, missTicks: 1 });
    }
    for (let step = 0; step < 30 && !stop(); step++) {
        const state = readSoloAccountState(s);
        const phase = chooseSoloPhase(state);
        console.log(`SOLO_AGI phase=${phase} t=${s.tick()} agi=${state.agilityLevel} xp=${state.agilityXp} hp=${state.hp}/${state.maxHp} coins=${state.coins} foodHp=${foodHpInPack(state.inventory)} at=${state.pos.worldX},${state.pos.worldZ},${state.pos.level}`);
        if (phase === 'wilderness_laps') return { hunters: [] };
        switch (phase) {
            case 'tutorial':
                return { hunters: [] };
            case 'earn_coins':
                await earnCoinsInLumbridge(s, tools, stop);
                break;
            case 'travel_to_brimhaven':
                await travelMainlandToBrimhaven(s, tools, stop);
                break;
            case 'pick_bananas':
                await pickBananas(s, tools, stop);
                break;
            case 'brimhaven_arena':
                await runBrimhavenTo52(s, tools, stop);
                break;
            case 'leave_brimhaven':
            case 'redeem_tickets':
                await leaveBrimhavenAndRedeem(s, tools, stop);
                break;
            case 'travel_karamja_to_ardougne':
                await travelKaramjaToArdougne(s, tools, stop);
                break;
            case 'thieve_to_5':
                await thieveMenTo5(s, tools, stop);
                break;
            case 'steal_cakes':
                await stockCakesAtArdougne(s, tools, stop);
                break;
            case 'get_slash_item':
                await tools.walkNear(s, SOLO_TILES.knifeSpawn, 1, 240, { stop });
                await takeGroundItem(s, SOLO_ITEMS.knife, SOLO_TILES.knifeSpawn, 120, stop);
                break;
            case 'pull_ardy_lever': {
                const hunters = await pullArdyLeverAndEnterWildy(s, tools, watch, stop);
                if (hunters.length > 0) return { hunters };
                break;
            }
            case 'wilderness_walk_in': {
                const state = s.sdk.getState();
                const hunters = watch?.soloHunters(state as never, (state?.player as { combatLevel?: number } | undefined)?.combatLevel ?? 3);
                if (hunters?.length) return { hunters };
                await walkDesertedKeepToWildyGate(s, tools, stop);
                break;
            }
        }
    }
    throw Error('solo agility setup did not reach Wilderness laps within phase budget');
}

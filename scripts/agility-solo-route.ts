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
    BRIMHAVEN_PILLAR_CYCLE_TICKS,
    DESERTED_KEEP_TO_WILDY_WAY,
    SOLO_COINS,
    SOLO_ITEMS,
    SOLO_STARTER_RUNES,
    SOLO_TILES,
    SOLO_WILDY_FOOD_TARGET_HP,
    WILDY_ENTRY_LEVEL,
    brimhavenRedeemClicks,
    brimhavenTargetMet,
    chooseBrimhavenIdleActivity,
    chooseSoloFoodToEat,
    chooseSoloPhase,
    estimateBettyRuneValue,
    foodHpInPack,
    longbowsNeededForCoins,
    soloRegionOf,
    soloShopCoinsNeeded,
    type SoloAccountState,
} from './agility-solo-plan';
import { bfsNextPlatform, brimhavenOnDestSide, settleBrimhavenTrapLanding } from './route/tbwt-agility-potion';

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
const PLANK_IDS = new Set([3570, 3571, 3572]);
const TIMED_BLADE_EDGES = new Set(['0,3-0,4', '2,0-2,1', '2,3-3,3']);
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
const LOW_WALL_ANCHORS = [
    { gx: 2, gz: 2, x: 2783, z: 9562 },
    { gx: 4, gz: 2, x: 2805, z: 9562 },
    { gx: 2, gz: 4, x: 2777, z: 9590 },
] as const;

const edgeKey = (ax: number, az: number, bx: number, bz: number) =>
    ax < bx || (ax === bx && az < bz) ? `${ax},${az}-${bx},${bz}` : `${bx},${bz}-${ax},${az}`;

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
        includeWydinFood: true,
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
    // 2 shafts + 5 shortbows(u) + 6 longbows(u) = 13 logs -> ~152 gp + ~34 gp starter items + ~73 gp Betty runes + 6 gp axe >= 265 gp.
    let wantLogs = SHAFT_LOGS + SHORTBOW_LOGS + 6;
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
        wantLogs = longbowsNeededForCoins(stillShort, shelf) + 1;
    }
    // Free shaft slot once coin goal is met so Ardougne cake stealing has maximum pack space.
    const shafts = s.sdk.getInventory().find(i => i.id === SOLO_ITEMS.shafts);
    if (shafts) {
        await s.direct({ type: 'dropItem', slot: shafts.slot, reason: 'SDK' });
        await waitTicks(s, 1);
    }
}

async function travelMainlandToBrimhaven(s: Session, tools: SoloTools, stop: () => boolean): Promise<void> {
    const p = s.sdk.getState()!.player!;
    if (soloRegionOf(p) === 'ardougne') {
        await tools.walkNear(s, { x: 2683, z: 3275, level: 0 }, 2, 160, { stop });
        await sailShip(s, /^captain barnaby$/i, [/^yes please/i], { x: 2772, z: 3234 }, SAILOR_PLAN, stop);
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
    // Optional cheap food at Wydin (3 cheese + 3 bananas = 18 gp, 18 HP) for Brimhaven floor spikes safety.
    const reserveForBoatsAndArena = SOLO_COINS.boatFare * 2 + (brimhavenPaid(s) ? 0 : SOLO_COINS.brimhavenFee);
    if (countById(s.sdk.getInventory(), SOLO_ITEMS.coins) >= reserveForBoatsAndArena + SOLO_COINS.wydinFoodReserve
        && foodHpInPack(s.sdk.getInventory()) < 24) {
        await tools.walkNear(s, SOLO_TILES.wydinShop, 2, 60, { stop });
        await openShop(s, /^wydin$/i, stop);
        for (const buyId of [SOLO_ITEMS.cheese, SOLO_ITEMS.banana]) {
            for (let k = 0; k < 3; k++) {
                if (countById(s.sdk.getInventory(), SOLO_ITEMS.coins) <= reserveForBoatsAndArena + 4) break;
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

async function stepBrimhavenEdge(
    s: Session,
    tx: number,
    tz: number,
    brokenPlanks: Set<string>,
    edgeCooldownUntil: Map<string, number>,
): Promise<void> {
    const xs = BRIMHAVEN_ARENA.platformX;
    const zs = BRIMHAVEN_ARENA.platformZ;
    const p = s.sdk.getState()!.player!;
    if ((p as { delayed?: boolean }).delayed) {
        await waitUntil(s, () => !(s.sdk.getState()?.player as { delayed?: boolean } | undefined)?.delayed, { timeoutTicks: 8 });
    }
    const { gx, gz, cx, cz } = brimhavenGridOf(s.sdk.getState()!.player!.worldX, s.sdk.getState()!.player!.worldZ);
    const blocked = new Set<string>();
    const now = s.tick();
    for (const [k, until] of edgeCooldownUntil) {
        if (until > now) blocked.add(k);
        else edgeCooldownUntil.delete(k);
    }
    const next = bfsNextPlatform(gx, gz, tx, tz, blocked) ?? bfsNextPlatform(gx, gz, tx, tz);
    if (!next) {
        edgeCooldownUntil.clear();
        await waitTicks(s, 1);
        return;
    }
    const { nx, nz } = next;
    const ncx = xs[nx]!;
    const ncz = zs[nz]!;
    const dx = nx - gx;
    const dz = nz - gz;
    const ek = edgeKey(gx, gz, nx, nz);
    if (TIMED_BLADE_EDGES.has(ek)) {
        const midX = (cx + ncx) >> 1;
        const midZ = (cz + ncz) >> 1;
        const bladeUp = () => (s.sdk.getState()?.nearbyLocs ?? []).some(
            l => l.id === 3567 && Math.abs(l.x - midX) <= 1 && Math.abs(l.z - midZ) <= 1,
        );
        for (let b = 0; b < 5 && bladeUp(); b++) await waitTicks(s, 1);
        await s.direct({ type: 'walkTo', x: ncx - dx * 2, z: ncz - dz * 2, running: true, reason: 'SDK' });
        await waitUntil(s, () => {
            const cur = s.sdk.getState()!.player!;
            return brimhavenOnDestSide(cur, ncx, ncz, dx, dz) || cur.level < 3;
        }, { timeoutTicks: 10 });
        return;
    }
    const trap = TRAP_TRIGGERS[ek];
    if (trap) {
        const target = dx > 0 || dz > 0 ? trap.a : trap.b;
        const xp0 = s.sdk.getSkillXp('Agility') ?? 0;
        await s.direct({ type: 'walkTo', x: target.x, z: target.z, running: true, reason: 'SDK' });
        await waitUntil(s, () => {
            const cur = s.sdk.getState()!.player!;
            return brimhavenOnDestSide(cur, ncx, ncz, dx, dz) || cur.level < 3 || (s.sdk.getSkillXp('Agility') ?? 0) > xp0;
        }, { timeoutTicks: 12 });
        await settleBrimhavenTrapLanding(s, xp0);
        if (!brimhavenOnDestSide(s.sdk.getState()!.player!, ncx, ncz, dx, dz)) {
            edgeCooldownUntil.set(ek, s.tick() + 20);
        }
        return;
    }
    const locs = s.sdk.getState()?.nearbyLocs ?? [];
    const minX = Math.min(cx, ncx), maxX = Math.max(cx, ncx);
    const minZ = Math.min(cz, ncz), maxZ = Math.max(cz, ncz);
    const broken = locs.filter(l => l.id === 3576 && (dx !== 0 ? l.x > minX && l.x < maxX : l.z > minZ && l.z < maxZ));
    const agilLv = s.sdk.getSkill('Agility')?.baseLevel ?? 1;
    const obs = locs
        .filter(l => BRIMHAVEN_ARENA.obstacleIds.has(l.id)
            && l.reachable !== false
            && agilLv >= (BRIMHAVEN_ARENA.obstacleMinLevel.get(l.id) ?? 1)
            && !brokenPlanks.has(`${l.id}:${l.x},${l.z}`)
            && !(PLANK_IDS.has(l.id) && broken.some(b => (dx !== 0 ? b.z === l.z : b.x === l.x)))
            && (dx !== 0
                ? l.x >= minX + 2 && l.x <= maxX - 2 && Math.abs(l.z - cz) <= 2
                : l.z >= minZ + 2 && l.z <= maxZ - 2 && Math.abs(l.x - cx) <= 2))
        .sort((a, b) => a.distance - b.distance)[0];
    if (!obs) {
        edgeCooldownUntil.set(ek, s.tick() + 25);
        await waitTicks(s, 1);
        return;
    }
    const xp0 = s.sdk.getSkillXp('Agility') ?? 0;
    await s.direct({ type: 'interactLoc', x: obs.x, z: obs.z, locId: obs.id, optionIndex: 1, reason: 'SDK' });
    await waitUntil(s, () => {
        const cur = s.sdk.getState()!.player!;
        return cur.level < 3 || (brimhavenOnDestSide(cur, ncx, ncz, dx, dz) && cur.animId === -1) || (s.sdk.getSkillXp('Agility') ?? 0) > xp0;
    }, { timeoutTicks: 16 });
    if (inBrimhavenPit(s.sdk.getState()!.player!) && PLANK_IDS.has(obs.id)) {
        brokenPlanks.add(`${obs.id}:${obs.x},${obs.z}`);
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
    let taggedHint = '';
    let lastHintKey = '';
    let lastHintAt = s.tick();
    const firstTagMsg = gameTextWatch(() => s.sdk.getState()?.gameMessages, /tag the next/i);
    const stepEdge = (tx: number, tz: number) => stepBrimhavenEdge(s, tx, tz, brokenPlanks, edgeCooldownUntil);
    const toGrid = (wx = s.sdk.getState()!.player!.worldX, wz = s.sdk.getState()!.player!.worldZ) => brimhavenGridOf(wx, wz);

    const doneArena = () => {
        const xp = s.sdk.getSkillXp('Agility') ?? 0;
        const tickets = countById(s.sdk.getInventory(), SOLO_ITEMS.ticket);
        return (s.sdk.getSkill('Agility')?.baseLevel ?? 1) >= WILDY_ENTRY_LEVEL || brimhavenTargetMet(xp, tickets);
    };

    for (let iter = 0; iter < 1500 && !stop() && !doneArena(); iter++) {
        await tools.ensureRunOn(s);
        await maybeEatSolo(s);
        const p = s.sdk.getState()!.player!;
        if (inBrimhavenPit(p)) {
            const rope = (s.sdk.getState()?.nearbyLocs ?? [])
                .filter(l => l.id === BRIMHAVEN_ARENA.climbRopeId)
                .sort((a, b) => a.distance - b.distance)[0];
            if (rope) {
                await s.direct({ type: 'interactLoc', x: rope.x, z: rope.z, locId: rope.id, optionIndex: 1, reason: 'SDK' });
                await waitUntil(s, () => inBrimhavenArena(s.sdk.getState()!.player!), { timeoutTicks: 12 });
            } else {
                await waitTicks(s, 1);
            }
            continue;
        }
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
            lastHintKey = hintKey;
            lastHintAt = s.tick();
        }
        const { gx, gz } = toGrid(p.worldX, p.worldZ);
        if (hint && hintKey !== taggedHint) {
            const tg = toGrid(hint.x, hint.z);
            if (gx === tg.gx && gz === tg.gz) {
                const pillar = (s.sdk.getState()?.nearbyLocs ?? []).find(
                    l => BRIMHAVEN_ARENA.pillarLocIds.includes(l.id) && l.x === hint.x && l.z === hint.z,
                );
                if (pillar) {
                    const tBefore = countById(s.sdk.getInventory(), SOLO_ITEMS.ticket);
                    await s.direct({ type: 'interactLoc', x: pillar.x, z: pillar.z, locId: pillar.id, optionIndex: 1, reason: 'SDK' });
                    const tagged = await waitUntil(
                        s,
                        () => countById(s.sdk.getInventory(), SOLO_ITEMS.ticket) > tBefore || firstTagMsg() || !!s.sdk.getState()?.dialog?.isOpen,
                        { timeoutTicks: 8 },
                    );
                    if (tagged) taggedHint = hintKey;
                    if (s.sdk.getState()?.dialog?.isOpen) await s.direct({ type: 'closeModal', reason: 'SDK' });
                    continue;
                }
            }
            await stepEdge(tg.gx, tg.gz);
            continue;
        }

        // Between pillar rotations: farm floor spikes (600 XP / ~4.5t) at L20+ when healthy, else zero-damage low wall (200 XP / ~5t).
        const tickets = countById(s.sdk.getInventory(), SOLO_ITEMS.ticket);
        const activity = chooseBrimhavenIdleActivity({
            agilityLevel: s.sdk.getSkill('Agility')?.baseLevel ?? 1,
            hp: s.sdk.getSkill('Hitpoints')?.level ?? 10,
            foodHp: foodHpInPack(s.sdk.getInventory()),
            currentXp: s.sdk.getSkillXp('Agility') ?? 0,
            tickets,
            ticksToNextPillar: Math.max(0, BRIMHAVEN_PILLAR_CYCLE_TICKS - (s.tick() - lastHintAt)),
        });
        if (activity === 'wait_pillar') {
            if (gx !== 2 || gz !== 2) await stepEdge(2, 2);
            else await waitTicks(s, 1);
            continue;
        }
        if (activity === 'spikes') {
            if ((gx === 3 && gz === 2) || (gx === 4 && gz === 2)) {
                await stepEdge(gx === 3 ? 4 : 3, 2);
            } else {
                await stepEdge(3, 2);
            }
            continue;
        }
        const nearWall = (s.sdk.getState()?.nearbyLocs ?? [])
            .filter(l => l.id === LOW_WALL_ID && l.reachable !== false && l.distance <= 5)
            .sort((a, b) => a.distance - b.distance)[0];
        if (nearWall) {
            const xp0 = s.sdk.getSkillXp('Agility') ?? 0;
            await s.direct({ type: 'interactLoc', x: nearWall.x, z: nearWall.z, locId: nearWall.id, optionIndex: 1, reason: 'SDK' });
            await waitUntil(s, () => (s.sdk.getSkillXp('Agility') ?? 0) > xp0, { timeoutTicks: 7 });
            continue;
        }
        const anchor = [...LOW_WALL_ANCHORS].sort((a, b) => (Math.abs(a.gx - gx) + Math.abs(a.gz - gz)) - (Math.abs(b.gx - gx) + Math.abs(b.gz - gz)))[0]!;
        await stepEdge(anchor.gx, anchor.gz);
    }
}

async function leaveBrimhavenAndRedeem(s: Session, tools: SoloTools, stop: () => boolean): Promise<void> {
    const brokenPlanks = new Set<string>();
    const edgeCooldownUntil = new Map<string, number>();
    for (let t = 0; t < 160 && !stop() && (inBrimhavenArena(s.sdk.getState()!.player!) || inBrimhavenPit(s.sdk.getState()!.player!)); t++) {
        await maybeEatSolo(s);
        const p = s.sdk.getState()!.player!;
        if (inBrimhavenPit(p)) {
            const rope = (s.sdk.getState()?.nearbyLocs ?? [])
                .filter(l => l.id === BRIMHAVEN_ARENA.climbRopeId)
                .sort((a, b) => a.distance - b.distance)[0];
            if (rope) await s.direct({ type: 'interactLoc', x: rope.x, z: rope.z, locId: rope.id, optionIndex: 1, reason: 'SDK' });
            await waitTicks(s, 3);
            continue;
        }
        const { gx, gz } = brimhavenGridOf(p.worldX, p.worldZ);
        if (gx === 4 && gz === 4) {
            const up = (s.sdk.getState()?.nearbyLocs ?? []).find(l => l.id === BRIMHAVEN_ARENA.ladderUp.id) ?? BRIMHAVEN_ARENA.ladderUp;
            await s.direct({ type: 'interactLoc', x: up.x, z: up.z, locId: up.id, optionIndex: 1, reason: 'SDK' });
            await waitUntil(s, () => !inBrimhavenArena(s.sdk.getState()!.player!), { timeoutTicks: 10 });
            continue;
        }
        await stepBrimhavenEdge(s, 4, 4, brokenPlanks, edgeCooldownUntil);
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
    await waitUntil(s, () => (s.sdk.getSkill('Agility')?.baseLevel ?? 1) >= WILDY_ENTRY_LEVEL, { timeoutTicks: 4 });
}

async function travelKaramjaToArdougne(s: Session, tools: SoloTools, stop: () => boolean): Promise<void> {
    if (countById(s.sdk.getInventory(), SOLO_ITEMS.coins) < SOLO_COINS.boatFare) {
        for (const at of BRIMHAVEN_COINS) {
            if (countById(s.sdk.getInventory(), SOLO_ITEMS.coins) >= SOLO_COINS.boatFare) break;
            await tools.walkNear(s, at, 1, 60, { stop });
            await takeGroundItem(s, SOLO_ITEMS.coins, at, 6, stop);
        }
    }
    await tools.walkNear(s, SOLO_TILES.brimhavenDock, 2, 80, { ignoreHunters: true, stop });
    await sailShip(
        s,
        /^customs officer$/i,
        [/journey on this ship/i, /search away/i, /^ok\.?$/i],
        SOLO_TILES.ardougneDeck,
        CUSTOMS_PLAN,
        stop,
    );
}

async function thieveMenTo5(s: Session, tools: SoloTools, stop: () => boolean): Promise<void> {
    await tools.walkNear(s, { x: 2662, z: 3305, level: 0 }, 3, 60, { stop });
    const stunWatch = () => gameTextWatch(() => s.sdk.getState()?.gameMessages, /you've been stunned/i);
    let stunned = stunWatch();
    let stunUntil = -1;
    for (let t = 0; t < 80 && !stop() && (s.sdk.getSkill('Thieving')?.baseLevel ?? 1) < 5; t++) {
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
            .filter(n => /^(man|woman)$/i.test(n.name) && n.hp !== 0 && n.optionsWithIndex.some(o => /^pickpocket$/i.test(o.text)))
            .sort((a, b) => a.distance - b.distance)[0];
        if (!target) {
            await waitTicks(s, 1);
            continue;
        }
        const xp0 = s.sdk.getSkillXp('Thieving') ?? 0;
        const op = target.optionsWithIndex.find(o => /^pickpocket$/i.test(o.text))!.opIndex;
        await s.direct({ type: 'interactNpc', npcIndex: target.index, optionIndex: op, reason: 'SDK' });
        await waitUntil(s, () => (s.sdk.getSkillXp('Thieving') ?? 0) > xp0 || stunned(), { timeoutTicks: 4 });
    }
}

async function stockCakesAtArdougne(s: Session, tools: SoloTools, stop: () => boolean): Promise<void> {
    if (countById(s.sdk.getInventory(), SOLO_ITEMS.bronzeSword) > 0) {
        await tools.wearItem(s, SOLO_ITEMS.bronzeSword);
    }
    await tools.walkNear(s, SOLO_TILES.bakerTuck, 2, 60, { stop });
    await stealAtBakerTuck(s, {
        done: () => stop() || foodHpInPack(s.sdk.getInventory()) >= SOLO_WILDY_FOOD_TARGET_HP || s.sdk.getInventory().length >= 28,
        deadline: s.tick() + 450,
        hpLow: () => (s.sdk.getSkill('Hitpoints')?.level ?? 10) <= 5,
        eat: () => maybeEatSolo(s),
        walkTo: async dest => tools.walkNear(s, dest, 1, 60, { stop }),
    });
}

async function pullArdyLeverAndEnterWildy(s: Session, tools: SoloTools, watch: WildWatch | undefined, stop: () => boolean): Promise<string[]> {
    if (countById(s.sdk.getInventory(), SOLO_ITEMS.bronzeSword) > 0) {
        await tools.wearItem(s, SOLO_ITEMS.bronzeSword);
    }
    await tools.walkNear(s, SOLO_TILES.ardyLever, 1, 100, { stop });
    const combat = (s.sdk.getState()?.player as { combatLevel?: number } | undefined)?.combatLevel ?? 3;
    const hunters = watch ? watch.wayHunters(s.sdk.getState() as never, combat) : [];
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
            case 'wilderness_walk_in':
                await walkDesertedKeepToWildyGate(s, tools, stop);
                break;
        }
    }
    throw Error('solo agility setup did not reach Wilderness laps within phase budget');
}

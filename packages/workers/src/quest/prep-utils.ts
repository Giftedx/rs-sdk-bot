// Shared banking, shopping, equipment, and ground-pickup helpers for strict quest preparation.
import { ensureBankOpen, withdrawBatchFast, type BankTargetPoint } from '../../../core/src/bank-trip';
import { depositPack } from '../../../core/src/deposit';
import type { Session } from '../../../core/src/inprocess';
import { canSessionLootGroundItem, isOwnKillLootBlockedResult } from '../../../core/src/loot';
import { clearShopItemDrained, isShopItemDrained, markShopItemDrained } from '../../../core/src/shop-memory';

export interface QuestPrepHandle {
    s: Session;
    st: () => any;
    pos: () => { worldX: number; worldZ: number; level: number } | undefined;
    inv: () => Array<{ id: number; name: string; count: number; slot: number; optionsWithIndex?: Array<{ text: string; opIndex: number }> }>;
    hp: () => number;
    xp: (skill: string) => number;
    cnt: (id: number) => number;
    has: (id: number) => boolean;
    slot: (id: number) => number | undefined;
    cheb: (x: number, z: number) => number;
    near: (x: number, z: number, tol?: number) => boolean;
    lvl: () => number;
    dialogOpen: () => boolean;
    milestone: (label: string) => void;
    guard: (label: string) => Promise<void>;
    walk: (label: string, pts: Array<{ x: number; z: number; tol?: number }>) => Promise<void>;
    travel: (label: string, to: { x: number; z: number; level?: number; tol?: number }, opts?: { reserve?: ReadonlyMap<number, number> }) => Promise<void>;
    opLoc: (loc: any, op?: number) => Promise<unknown>;
    findLoc: (pred: (l: any) => boolean) => any;
    talkTo: (npc: any) => Promise<unknown>;
    opIndex: (target: any, re: RegExp) => number;
    useOnLoc: (itemId: number, loc: any) => Promise<unknown>;
    useOnItem: (a: number, b: number) => Promise<unknown>;
    attackNpc: (npc: any) => Promise<unknown>;
    waitTicks: (ticks?: number) => Promise<void>;
    waitUntil: (pred: () => boolean, ticks?: number) => Promise<boolean>;
    fail: (msg: string) => Promise<never>;
}

export function bankCounts(s: Session): Record<number, number> {
    const out: Record<number, number> = {};
    for (const row of s.sdk.getState()?.bank?.items ?? []) {
        out[row.id] = (out[row.id] ?? 0) + row.count;
    }
    return out;
}

export async function openBankChecked(q: QuestPrepHandle, label: string, targetBank?: BankTargetPoint, reserve?: ReadonlyMap<number, number>): Promise<Record<number, number>> {
    await q.guard(`open bank: ${label}`);
    let resolvedTarget = targetBank;
    if (!resolvedTarget) {
        const hasNearbyBank =
            (q.st()?.nearbyLocs ?? []).some((l: any) => /bank/i.test(l.name ?? '') && (l.distance ?? 99) <= 10) ||
            (q.st()?.nearbyNpcs ?? []).some((n: any) => /banker/i.test(n.name ?? '') && (n.distance ?? 99) <= 10);
        if (!hasNearbyBank) {
            const p = q.pos();
            if (p) {
                const { knownBankRecords } = await import('../../../core/src/trip');
                const banks = knownBankRecords().filter((b) => !/duel-arena|chest|mage-bank/i.test(b.site ?? ''));
                const sameLevel = banks.filter((b) => b.level === p.level);
                const pool = sameLevel.length ? sameLevel : banks;
                resolvedTarget = [...pool].sort(
                    (a, b) => Math.max(Math.abs(a.x - p.worldX), Math.abs(a.z - p.worldZ)) - Math.max(Math.abs(b.x - p.worldX), Math.abs(b.z - p.worldZ)),
                )[0];
            }
        }
    }
    if (resolvedTarget && (q.lvl() !== (resolvedTarget.level ?? 0) || q.cheb(resolvedTarget.x, resolvedTarget.z) > 6)) {
        if (q.cheb(resolvedTarget.x, resolvedTarget.z) > 40 || q.lvl() !== (resolvedTarget.level ?? 0)) {
            await q.travel(`travel ${label}`, { x: resolvedTarget.x, z: resolvedTarget.z, level: resolvedTarget.level ?? 0, tol: 3 }, reserve ? { reserve } : undefined);
        } else {
            await q.walk(`walk ${label}`, [{ x: resolvedTarget.x, z: resolvedTarget.z, tol: 3 }]);
        }
    }
    const res = await ensureBankOpen(q.s, {
        targetBank: resolvedTarget ?? null,
        boundsRadius: 10,
        waitUntilFn: (pred, ticks) => q.waitUntil(pred, ticks),
        timeoutTicks: 16,
    });
    if (!res.ok) await q.fail(`bank open failed (${label}): ${res.message ?? 'unknown'}`);
    await q.waitUntil(() => Boolean(q.st()?.bank?.isOpen) && Array.isArray(q.st()?.bank?.items), 8);
    return bankCounts(q.s);
}

export async function closeBankChecked(q: QuestPrepHandle): Promise<void> {
    for (let i = 0; i < 6 && q.st()?.bank?.isOpen; i++) {
        await q.s.direct({ type: 'closeModal', reason: 'SDK close bank' });
        await q.waitUntil(() => !q.st()?.bank?.isOpen, 4);
    }
}

export async function depositAllExcept(q: QuestPrepHandle, keepIds: ReadonlySet<number>): Promise<void> {
    if (!q.inv().some((it) => !keepIds.has(it.id))) return;
    if (!q.st()?.bank?.isOpen) await openBankChecked(q, 'reopen for deposit');
    await depositPack(q.s, (it) => keepIds.has(it.id));
    await q.waitUntil(() => !q.inv().some((it) => !keepIds.has(it.id)), 8);
}

export async function withdrawIdsChecked(
    q: QuestPrepHandle,
    requests: ReadonlyArray<{ id: number; amount: number }>,
): Promise<void> {
    const filtered = requests.filter((r) => r.amount > 0);
    if (!filtered.length) return;
    const res = await withdrawBatchFast(q.s, filtered, (pred, ticks) => q.waitUntil(pred, ticks), { timeoutTicks: 10 });
    if (!res.ok && res.missing !== undefined) {
        await q.fail(`bank withdraw short on item ${res.missing}`);
    }
}

export async function unequipAll(q: QuestPrepHandle): Promise<void> {
    const eqs = [...(q.s.sdk.getEquipment?.() ?? [])];
    if (!eqs.length) return;
    const wasBankOpen = Boolean(q.st()?.bank?.isOpen);
    if (wasBankOpen) await closeBankChecked(q);
    for (const eq of eqs) {
        if (!eq?.slot && eq?.slot !== 0) continue;
        await q.s.sdk.sendUseEquipmentItem(eq.slot, 1);
    }
    await q.waitUntil(() => (q.s.sdk.getEquipment?.() ?? []).length === 0, 5);
    if (wasBankOpen) await openBankChecked(q, 'reopen after unequip');
}

export async function equipFirstOwned(q: QuestPrepHandle, candidates: readonly number[]): Promise<number | undefined> {
    const worn = new Set<number>((q.st()?.equipment ?? []).map((e: any) => e?.id).filter((id: unknown) => typeof id === 'number'));
    for (const id of candidates) {
        if (worn.has(id)) return id;
        const item = q.inv().find((it) => it.id === id);
        if (!item) continue;
        await q.s.bot.equipItem(item as any);
        await q.waitUntil(() => (q.st()?.equipment ?? []).some((e: any) => e?.id === id), 5);
        return id;
    }
    return undefined;
}

export interface ShopBuySpec {
    id: number;
    pattern: RegExp;
    wantTotal: number;
}

export function findNearestNpc(q: QuestPrepHandle, pred: (n: any) => boolean): any {
    return (q.st()?.nearbyNpcs ?? [])
        .filter(pred)
        .sort((a: any, b: any) => (a.distance ?? 999) - (b.distance ?? 999))[0];
}

export async function buyFromNpcShop(q: QuestPrepHandle, npcPattern: RegExp, specs: readonly ShopBuySpec[]): Promise<void> {
    const pending = specs.filter((s) => q.cnt(s.id) < s.wantTotal);
    if (!pending.length) return;
    for (let attempt = 0; attempt < 4 && !q.st()?.shop?.isOpen; attempt++) {
        await q.guard('open shop');
        if (attempt > 0) {
            await q.s.bot.openShop(npcPattern).catch(() => undefined);
            if (q.st()?.shop?.isOpen) break;
        }
        const keeper = findNearestNpc(q, (n: any) => npcPattern.test(n.name ?? ''));
        if (!keeper) { await q.waitTicks(2); continue; }
        const tradeOp = q.opIndex(keeper, /^trade$/i);
        if (tradeOp > 0) await q.s.direct({ type: 'interactNpc', npcIndex: keeper.index, optionIndex: tradeOp, reason: 'open shop' });
        else await q.talkTo(keeper);
        await q.waitUntil(() => Boolean(q.st()?.shop?.isOpen) || q.dialogOpen(), 10);
        if (q.dialogOpen() && !q.st()?.shop?.isOpen) {
            await q.s.direct({ type: 'closeModal', reason: 'close keeper dialog' });
            await q.waitTicks(1);
        }
    }
    if (!q.st()?.shop?.isOpen) await q.fail(`failed opening shop matching ${npcPattern}`);
    try {
        for (const spec of pending) {
            const need = spec.wantTotal - q.cnt(spec.id);
            if (need <= 0) continue;
            const shopItems = (q.st()?.shop?.shopItems ?? []) as Array<{ id: number; name: string; count: number }>;
            const match = shopItems.find((si) => si.id === spec.id || spec.pattern.test(si.name ?? ''));
            if (!match || match.count <= 0) {
                markShopItemDrained(npcPattern, spec.id);
                continue;
            }
            const buyAmt = Math.min(need, match.count);
            const before = q.cnt(spec.id);
            await q.s.bot.buyFromShop(spec.pattern, buyAmt);
            const bought = await q.waitUntil(() => q.cnt(spec.id) > before, 6);
            if (bought) clearShopItemDrained(npcPattern, spec.id);
        }
    } finally {
        if (q.st()?.shop?.isOpen) {
            await q.s.bot.closeShop();
            await q.waitUntil(() => !q.st()?.shop?.isOpen, 6);
        }
    }
}

export const VIAL_OF_WATER_SHOPS: ReadonlyArray<{ label: string; pattern: RegExp; tile: { x: number; z: number; tol: number } }> = [
    { label: 'to aemad vials', pattern: /^aemad$/i, tile: { x: 2613, z: 3294, tol: 2 } },
    { label: 'to jatix vials', pattern: /^jatix$/i, tile: { x: 2899, z: 3427, tol: 2 } },
    { label: 'to jiminua vials', pattern: /^jiminua$/i, tile: { x: 2767, z: 3122, tol: 2 } },
];

/** Buys vials of water (227) across fallback shops while skipping shelves recently seen drained. */
export async function buyVialsOfWaterWithFallback(
    q: QuestPrepHandle,
    wantTotal: number,
    shops = VIAL_OF_WATER_SHOPS,
): Promise<number> {
    const VIAL_OF_WATER = 227;
    if (q.cnt(VIAL_OF_WATER) >= wantTotal) return q.cnt(VIAL_OF_WATER);
    const fresh = shops.filter((sh) => !isShopItemDrained(sh.pattern, VIAL_OF_WATER));
    const order = fresh.length ? fresh : shops;
    for (const sh of order) {
        if (q.cnt(VIAL_OF_WATER) >= wantTotal) break;
        await q.travel(sh.label, sh.tile);
        await buyFromNpcShop(q, sh.pattern, [{ id: VIAL_OF_WATER, pattern: /^vial of water$/i, wantTotal }]);
    }
    return q.cnt(VIAL_OF_WATER);
}

export async function pickupGroundItem(
    q: QuestPrepHandle,
    label: string,
    itemId: number,
    area: { x: number; z: number; tol?: number; door?: {x:number; z:number; id:number} },
    wantTotal: number,
    maxWaitTicks = 80,
): Promise<boolean> {
    if (q.cnt(itemId) >= wantTotal) return true;
    const approach = area.door ?? area;
    await q.travel(label, { x: approach.x, z: approach.z, tol: area.tol ?? 2 });
    // Travel can end within four tiles on the wrong side of a wall. Open
    // the observed door and confirm the client walk before sending a pickup.
    if (area.tol === 0 && !q.near(area.x, area.z, 0)) {
        const door = area.door;
        const shut = () => door && q.findLoc(l => l.x === door.x && l.z === door.z && l.id === door.id);
        const closed = shut();
        if (closed) {
            await q.opLoc(closed, q.opIndex(closed, /^open$/i));
            if (!await q.waitUntil(() => !shut(), 8)) return false;
        }
        await q.s.direct({type:'walkTo', x:area.x, z:area.z, running:true, reason:'SDK'});
        if (!await q.waitUntil(() => q.near(area.x, area.z, 0), 8)) return false;
    }
    const deadline = q.s.tick() + maxWaitTicks;
    const failedLootUntil = new Map<string, number>();
    while (q.cnt(itemId) < wantTotal && q.s.tick() < deadline) {
        await q.guard(label);
        const curTick = q.s.tick();
        const g = (q.st()?.groundItems ?? [])
            .filter((it: any) =>
                it.id === itemId
                && Math.max(Math.abs(it.x - area.x), Math.abs(it.z - area.z)) <= 10
                && canSessionLootGroundItem(q.s, it)
                && (failedLootUntil.get(`${it.id}:${it.x}:${it.z}`) ?? 0) <= curTick,
            )
            .sort((a: any, b: any) => Math.max(Math.abs(a.x - (q.pos()?.worldX ?? 0)), Math.abs(a.z - (q.pos()?.worldZ ?? 0))) - Math.max(Math.abs(b.x - (q.pos()?.worldX ?? 0)), Math.abs(b.z - (q.pos()?.worldZ ?? 0))))[0];
        if (g) {
            const before = q.cnt(itemId);
            const r: any = await q.s.bot.pickupItem(g);
            if (!r?.success || !(await q.waitUntil(() => q.cnt(itemId) > before, 10))) {
                failedLootUntil.set(`${g.id}:${g.x}:${g.z}`, q.s.tick() + (isOwnKillLootBlockedResult(r) ? 300 : 12));
            }
        } else {
            await q.waitTicks(2);
        }
    }
    return q.cnt(itemId) >= wantTotal;
}

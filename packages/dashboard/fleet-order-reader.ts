import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { compactExpiredOrderSummary } from './fleet-view';
import { folderScan } from './folder-scan';
import { tradeSettlement, validOrder } from '../core/src/fleet-trade-settlement';

type SettledOrderStamp = { mtimeMs: number; size: number; receiptSig: string };
type ExpiredUnsettledEntry = { mtimeMs: number; size: number; receiptSig: string; order: any; receipts: any[] };
type OpenOrderProjection = { order: any; receipts: any[]; receiptFiles: string[] };

function readJsonOnce(file: string): any {
    try {
        return JSON.parse(readFileSync(file, 'utf8'));
    } catch {
        return null;
    }
}

function readJsonWithStat(cache: Map<string, { mtimeMs: number; size: number; value: any }>, file: string, mtimeMs: number, size: number, nowWall: number): { value: any; fromCache: boolean } {
    const hit = cache.get(file);
    if (hit && nowWall - mtimeMs > 1000 && hit.mtimeMs === mtimeMs && hit.size === size) return { value: hit.value, fromCache: true };
    const value = readJsonOnce(file);
    if (!value) cache.delete(file);
    return { value, fromCache: false };
}

function isSettledOrder(order: any, receipts: any[], now: number): boolean {
    if (!order || typeof order.id !== 'string') return false;
    if (receipts.some(r => r?.version !== undefined)) {
        return validOrder(order) && tradeSettlement(order, receipts, now).state === 'settled';
    }
    if (receipts.some(r => r?.ok === false)) return false;
    const ok = new Set(receipts.filter(r => r?.ok === true).map(r => r.role));
    return ok.has('from') && ok.has('to');
}

function projectCompactOrder(raw: any): any {
    if (!raw || typeof raw !== 'object') return raw;
    return {
        id: raw.id,
        server: raw.server,
        from: raw.from,
        to: raw.to,
        item: raw.item,
        count: raw.count,
        start: raw.start,
        end: raw.end,
        ...(raw.itemId !== undefined ? { itemId: raw.itemId } : {}),
        ...(raw.extra !== undefined ? { extra: raw.extra } : {}),
        ...(raw.meet !== undefined ? { meet: raw.meet } : {}),
    };
}

function receiptOrderId(filename: string): string | null {
    if (!filename.endsWith('.json')) return null;
    const dot = filename.lastIndexOf('.', filename.length - 6);
    return dot > 0 ? filename.slice(0, dot) : null;
}

// Keep only unresolved orders and their receipts in memory; settled orders retain only a stat stamp and expired
// unsettled orders keep a compact pre-projected summary. folderScan limits warm ticks to changed files and a small
// rotating slice instead of statting every historical order and receipt every 10 s.
export function createOpenFleetOrderReader(
    fleetDir: string,
    opts?: { cycle?: number; listMs?: number; now?: () => number; statFile?: (path: string) => { mtimeMs: number; size: number } },
) {
    const ordersDir = join(fleetDir, 'orders');
    const receiptsDir = join(fleetDir, 'receipts');
    const statFile = opts?.statFile ?? ((p: string) => statSync(p));
    const nowWallFn = opts?.now ?? Date.now;
    const ordersScan = folderScan(ordersDir, { cycle: opts?.cycle ?? 60, listMs: opts?.listMs ?? 10_000, now: nowWallFn });
    const receiptsScan = folderScan(receiptsDir, { cycle: opts?.cycle ?? 60, listMs: opts?.listMs ?? 10_000, now: nowWallFn });
    const knownOrderFiles = new Set<string>();
    const receiptsByPrefix = new Map<string, Set<string>>();
    const receiptStats = new Map<string, { mtimeMs: number; size: number }>();
    const settledOrdersCache = new Map<string, SettledOrderStamp>();
    const expiredUnsettledCache = new Map<string, ExpiredUnsettledEntry>();
    const openOrderJsonCache = new Map<string, { mtimeMs: number; size: number; value: any }>();
    const openReceiptJsonCache = new Map<string, { mtimeMs: number; size: number; value: any }>();
    const openProjections = new Map<string, OpenOrderProjection>();
    let activeReceiptsDir = false;

    const reset = () => {
        knownOrderFiles.clear();
        receiptsByPrefix.clear();
        receiptStats.clear();
        settledOrdersCache.clear();
        expiredUnsettledCache.clear();
        openOrderJsonCache.clear();
        openReceiptJsonCache.clear();
        openProjections.clear();
        activeReceiptsDir = false;
    };

    const removeOrder = (f: string) => {
        knownOrderFiles.delete(f);
        settledOrdersCache.delete(f);
        expiredUnsettledCache.delete(f);
        openOrderJsonCache.delete(join(ordersDir, f));
        const prev = openProjections.get(f);
        if (prev) {
            for (const rf of prev.receiptFiles) openReceiptJsonCache.delete(join(receiptsDir, rf));
            openProjections.delete(f);
        }
    };

    const read = (now: number): { orders: any[]; receipts: any[] } => {
        if (!existsSync(ordersDir)) {
            reset();
            return { orders: [], receipts: [] };
        }
        const nowWall = nowWallFn();
        const ordersToCheck = new Set<string>();
        const { check: orderCheck, gone: orderGone } = ordersScan();
        for (const f of orderGone) removeOrder(f);
        for (const f of orderCheck) {
            if (!f.endsWith('.json')) continue;
            knownOrderFiles.add(f);
            ordersToCheck.add(f);
        }

        const hasReceiptsDir = existsSync(receiptsDir);
        if (hasReceiptsDir) {
            activeReceiptsDir = true;
            const { check: receiptCheck, gone: receiptGone } = receiptsScan();
            for (const rf of receiptGone) {
                const orderId = receiptOrderId(rf);
                receiptStats.delete(rf);
                openReceiptJsonCache.delete(join(receiptsDir, rf));
                if (!orderId) continue;
                const set = receiptsByPrefix.get(orderId);
                if (set) {
                    set.delete(rf);
                    if (!set.size) receiptsByPrefix.delete(orderId);
                }
                const orderFile = `${orderId}.json`;
                if (knownOrderFiles.has(orderFile)) ordersToCheck.add(orderFile);
            }
            for (const rf of receiptCheck) {
                const orderId = receiptOrderId(rf);
                if (!orderId) continue;
                const rFull = join(receiptsDir, rf);
                try {
                    const rst = statFile(rFull);
                    const prev = receiptStats.get(rf);
                    const changed = !prev || prev.mtimeMs !== rst.mtimeMs || prev.size !== rst.size || nowWall - rst.mtimeMs <= 1000;
                    receiptStats.set(rf, { mtimeMs: rst.mtimeMs, size: rst.size });
                    let set = receiptsByPrefix.get(orderId);
                    if (!set) { set = new Set(); receiptsByPrefix.set(orderId, set); }
                    const isNew = !set.has(rf);
                    set.add(rf);
                    const orderFile = `${orderId}.json`;
                    if ((changed || isNew) && knownOrderFiles.has(orderFile)) ordersToCheck.add(orderFile);
                } catch {
                    receiptStats.delete(rf);
                    openReceiptJsonCache.delete(rFull);
                    const set = receiptsByPrefix.get(orderId);
                    if (set) {
                        set.delete(rf);
                        if (!set.size) receiptsByPrefix.delete(orderId);
                    }
                    const orderFile = `${orderId}.json`;
                    if (knownOrderFiles.has(orderFile)) ordersToCheck.add(orderFile);
                }
            }
        } else if (activeReceiptsDir) {
            for (const orderId of receiptsByPrefix.keys()) {
                const orderFile = `${orderId}.json`;
                if (knownOrderFiles.has(orderFile)) ordersToCheck.add(orderFile);
            }
            receiptsByPrefix.clear();
            receiptStats.clear();
            openReceiptJsonCache.clear();
            activeReceiptsDir = false;
        }

        // Open orders must be re-evaluated as `now` advances past their expiry even when no files change.
        for (const f of openProjections.keys()) {
            if (knownOrderFiles.has(f)) ordersToCheck.add(f);
        }

        let parsedOrders = 0;
        for (const f of ordersToCheck) {
            const full = join(ordersDir, f);
            let st: { mtimeMs: number; size: number };
            try { st = statFile(full); } catch { removeOrder(f); continue; }
            const orderId = f.slice(0, -5);
            const rSet = receiptsByPrefix.get(orderId);
            const rStats: { rf: string; full: string; mtimeMs: number; size: number }[] = [];
            let receiptSig = '';
            if (rSet && rSet.size) {
                const parts: string[] = [];
                for (const rf of [...rSet]) {
                    const rFull = join(receiptsDir, rf);
                    let rst = receiptStats.get(rf);
                    if (!rst || nowWall - rst.mtimeMs <= 1000) {
                        try {
                            const fresh = statFile(rFull);
                            rst = { mtimeMs: fresh.mtimeMs, size: fresh.size };
                            receiptStats.set(rf, rst);
                        } catch {
                            rSet.delete(rf);
                            receiptStats.delete(rf);
                            openReceiptJsonCache.delete(rFull);
                            continue;
                        }
                    }
                    rStats.push({ rf, full: rFull, mtimeMs: rst.mtimeMs, size: rst.size });
                    parts.push(`${rf}:${rst.size}:${rst.mtimeMs}`);
                }
                if (!rSet.size) receiptsByPrefix.delete(orderId);
                parts.sort();
                receiptSig = parts.join('|');
            }
            const settled = settledOrdersCache.get(f);
            if (settled && nowWall - st.mtimeMs > 1000 && settled.mtimeMs === st.mtimeMs && settled.size === st.size && settled.receiptSig === receiptSig) {
                continue;
            }
            const expiredHit = expiredUnsettledCache.get(f);
            if (expiredHit && nowWall - st.mtimeMs > 1000 && expiredHit.mtimeMs === st.mtimeMs && expiredHit.size === st.size && expiredHit.receiptSig === receiptSig) {
                continue;
            }
            const { value: order, fromCache: orderCached } = readJsonWithStat(openOrderJsonCache, full, st.mtimeMs, st.size, nowWall);
            if (!order) {
                settledOrdersCache.delete(f);
                expiredUnsettledCache.delete(f);
                openProjections.delete(f);
                continue;
            }
            if (!orderCached) parsedOrders++;
            const orderReceipts: any[] = [];
            const loadedReceipts: { rf: string; full: string; mtimeMs: number; size: number; value: any; fromCache: boolean }[] = [];
            for (const rs of rStats) {
                const { value: rec, fromCache } = readJsonWithStat(openReceiptJsonCache, rs.full, rs.mtimeMs, rs.size, nowWall);
                if (rec) {
                    orderReceipts.push(rec);
                    loadedReceipts.push({ rf: rs.rf, full: rs.full, mtimeMs: rs.mtimeMs, size: rs.size, value: rec, fromCache });
                }
            }
            if (isSettledOrder(order, orderReceipts, now)) {
                settledOrdersCache.set(f, { mtimeMs: st.mtimeMs, size: st.size, receiptSig });
                expiredUnsettledCache.delete(f);
                openOrderJsonCache.delete(full);
                openProjections.delete(f);
                for (const rs of rStats) openReceiptJsonCache.delete(rs.full);
                continue;
            }
            settledOrdersCache.delete(f);
            if (Number.isFinite(order.end) && now > order.end && orderReceipts.every(r => !Number.isFinite(r?.at) || r.at <= now)) {
                const { order: slimOrder, receipts: slimReceipts } = compactExpiredOrderSummary(order, orderReceipts, now);
                expiredUnsettledCache.set(f, { mtimeMs: st.mtimeMs, size: st.size, receiptSig, order: slimOrder, receipts: slimReceipts });
                openOrderJsonCache.delete(full);
                openProjections.delete(f);
                for (const rs of rStats) openReceiptJsonCache.delete(rs.full);
                continue;
            }
            expiredUnsettledCache.delete(f);
            if (!orderCached) openOrderJsonCache.set(full, { mtimeMs: st.mtimeMs, size: st.size, value: order });
            for (const lr of loadedReceipts) {
                if (!lr.fromCache) openReceiptJsonCache.set(lr.full, { mtimeMs: lr.mtimeMs, size: lr.size, value: lr.value });
            }
            openProjections.set(f, { order: projectCompactOrder(order), receipts: orderReceipts, receiptFiles: loadedReceipts.map(lr => lr.rf) });
        }

        const orders: any[] = [];
        const receipts: any[] = [];
        for (const entry of expiredUnsettledCache.values()) {
            orders.push(entry.order);
            if (entry.receipts.length) receipts.push(...entry.receipts);
        }
        for (const entry of openProjections.values()) {
            orders.push(entry.order);
            if (entry.receipts.length) receipts.push(...entry.receipts);
        }
        if (parsedOrders >= 200) Bun.gc(true);
        return { orders, receipts };
    };

    return {
        read,
        close: () => { ordersScan.close(); receiptsScan.close(); },
    };
}

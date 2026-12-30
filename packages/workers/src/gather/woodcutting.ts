// Consolidated woodcutting module: Seers yews / Draynor oak & normal, Edgeville oaks, Lumbridge supply logs->shafts, and basic chop loop.
import { healthFell } from '../../../core/src/hp-floor';
import { isFleetAccountName } from '../../../core/src/account-name';
import { accountOf, countItems, finish, getWorld, openBot, settle } from '../../../core/src/bot';
import {
    depositBatchFast,
    ensureBankOpen,
    fastBankWaitUntil,
    hasFastBankDirect,
    tryOpenBankerNpc,
    walkFromBank,
    withdrawBatchFast,
} from '../../../core/src/bank-trip';
import { bankCargo } from '../../../core/src/cargo';
import { depositObserved } from '../../../core/src/deposit';
import type { Session } from '../../../core/src/inprocess';
import { componentId } from '../../../core/src/logout';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { expandPath, goTo, sessionWalker, walkPath } from '../../../core/src/walk';
import { BotActions } from '../../../../vendor/rs-sdk/sdk/actions';
import type { NearbyLoc } from '../../../../vendor/rs-sdk/sdk/types';
import {
    KNIFE,
    NORMAL_LOGS,
    droppableSlotsWithProtectedLog,
    dropSlotsBurst,
    hasKnifeAndLogs,
    knifeCut,
    protectedLogSlot,
    runWcKnifeCycle,
} from './knife-reset';
import { defaultApproach, defaultWalkTargetPersist, productionStopRequested } from './runtime';
import { isStopFilePresent } from '../stop';
import {
    type ShopRetryGate,
    WOODCUTTING_AXES_DESC,
    bestWoodcuttingAxe,
    crossedTierBoundary,
    executeShopToolPurchase,
    planToolShopUpgrade,
    readSkillLevels,
    reconcileBankTool,
    recordShopAttempt,
    sessionShopGate,
    sessionToolHooks,
    shouldAttemptShopUpgrade,
    tierBoundaryOf,
} from './tools';
import { CONTESTED_WORD, offlineRespawnAsk, progressText, respawnWatch, type RespawnWatch } from '../../../core/src/wait-offline';
import { cheapestSite, readWorldRoster, siteCrowd, type SiteBox } from '../../../core/src/site-census';
import { RELOG_PENALTY_TICKS } from '../../../core/src/relog-cost';
import { accountServer } from '../../../core/src/quest-complete';
import { isLiveWorld } from '../../../core/src/websocket-proxy';
import { respawnTicks } from './mining-rotation';
import { type GatherExternalDeps, type GatherOutcome, type NormalizedGatherConfig, resolveSetting } from './types';
import { countById } from '../../../core/src/inventory-count';

// Exact Rev 289 tree footprints (`skill_woodcutting/configs/trees/*.loc`): Oak and Yew are 3x3; Normal, Willow, Maple, Magic are 2x2.
export function treeFootprintSize(
    tree: { id?: number; name?: string },
    client?: { locTypeOf?: (id: number) => { width?: number; length?: number } },
): { width: number; length: number } {
    const locType = tree.id !== undefined ? client?.locTypeOf?.(tree.id) : undefined;
    if (
        locType
        && typeof locType.width === 'number'
        && locType.width > 0
        && typeof locType.length === 'number'
        && locType.length > 0
    ) {
        return { width: locType.width, length: locType.length };
    }
    if (/^(oak|yew)\b/i.test(tree.name ?? '')) return { width: 3, length: 3 };
    return { width: 2, length: 2 };
}

/** True when (px, pz) is cardinally adjacent to the tree's true Rev 289 footprint perimeter (not diagonal or inside). */
export function isBesideTreeLoc(
    px: number,
    pz: number,
    tree: { id?: number; name?: string; x: number; z: number },
    client?: { locTypeOf?: (id: number) => { width?: number; length?: number } },
): boolean {
    const { width: w, length: l } = treeFootprintSize(tree, client);
    if (px >= tree.x && px < tree.x + w && pz >= tree.z && pz < tree.z + l) return false;
    const onX = px >= tree.x && px < tree.x + w;
    const onZ = pz >= tree.z && pz < tree.z + l;
    return (onX && (pz === tree.z - 1 || pz === tree.z + l)) || (onZ && (px === tree.x - 1 || px === tree.x + w));
}

/** Exact Chebyshev walk distance from (px, pz) to the nearest cardinal perimeter tile of the tree's footprint (0 when beside). */
export function treeEdgeDistance(
    px: number,
    pz: number,
    tree: { id?: number; name?: string; x: number; z: number },
    client?: { locTypeOf?: (id: number) => { width?: number; length?: number } },
): number {
    const { width: w, length: l } = treeFootprintSize(tree, client);
    const dx = px < tree.x ? tree.x - px : px >= tree.x + w ? px - (tree.x + w - 1) : 0;
    const dz = pz < tree.z ? tree.z - pz : pz >= tree.z + l ? pz - (tree.z + l - 1) : 0;
    if (dx === 0 && dz === 0) return 0;
    if (dx === 0) return dz - 1;
    if (dz === 0) return dx - 1;
    return Math.min(Math.max(dx, dz - 1), Math.max(dx - 1, dz));
}

/** Pick direct-open bank option, preferring Bank / Use-quickly (op2) over booth Use (op1 starts Banker chat). */
export function pickWoodcutBankOption(
    loc: { name: string; optionsWithIndex?: readonly { text: string; opIndex: number }[] },
): { text: string; opIndex: number } | undefined {
    const opts = loc.optionsWithIndex ?? [];
    return (
        opts.find(o => /^bank$/i.test(o.text))
        ?? opts.find(o => /use.quickly/i.test(o.text))
        ?? (/^bank chest$/i.test(loc.name) ? opts.find(o => /^use$/i.test(o.text)) : undefined)
    );
}

/** Decompose a positive count into instant preset bank button amounts (10, 5, 1) to avoid p_countdialog stalls. */
export function decomposeInstantBankAmounts(amount: number): number[] {
    let rem = Math.max(0, Math.trunc(amount));
    const out: number[] = [];
    for (const step of [10, 5, 1] as const) {
        while (rem >= step) {
            out.push(step);
            rem -= step;
        }
    }
    return out;
}

function canDirectBank(s: Session): boolean {
    if (!hasFastBankDirect(s)) return false;
    const sdk = s.sdk as { sendBankDeposit?: unknown };
    const client = (s as { client?: { executeBotAction?: unknown } }).client;
    return typeof sdk?.sendBankDeposit === 'function' || typeof client?.executeBotAction === 'function';
}

/**
 * Open the nearest reachable bank booth/chest via direct Use-quickly/Bank OPLOC without dismissBlockingUI() or
 * intermediate walkTo() stops. Falls back to `s.bot.openBank()` when no booth is in range or direct open stalls.
 */
export async function openBankBoothDirect(
    s: Session,
    options: {
        bankTile?: { x: number; z: number; level?: number };
        maxDist?: number;
        timeoutTicks?: number;
        requireObservation?: boolean;
        reuseOpen?: boolean;
        stop?: () => boolean;
        fallback?: boolean;
    } = {},
): Promise<boolean> {
    const stop = options.stop ?? (() => false);
    const timeoutTicks = options.timeoutTicks ?? 18;
    const maxDist = options.maxDist ?? 14;
    const requireObs = options.requireObservation === true && typeof s.bankObservation === 'function';
    const st = () => s.sdk.getState();
    const isReady = (genBefore: number) =>
        !!st()?.bank?.isOpen && (!requireObs || (s.bankObservation?.()?.generation ?? 0) > genBefore);

    if (options.reuseOpen !== false && st()?.bank?.isOpen) {
        if (!requireObs || s.bankObservation?.()) return true;
        const okObs = await waitUntil(s, () => stop() || (!!st()?.bank?.isOpen && !!s.bankObservation?.()), { timeoutTicks });
        if (okObs && !stop() && st()?.bank?.isOpen) return true;
    }

    const p = st()?.player;
    const plane = options.bankTile?.level ?? p?.level ?? 0;
    if (
        p
        && !stop()
        && (await tryOpenBankerNpc(s as any, {
            targetBank: options.bankTile,
            boundsRadius: 4,
            maxDistance: 2,
            requireObservation: requireObs,
            timeoutTicks: Math.min(timeoutTicks, 4),
            stop,
        }))
    ) {
        return true;
    }
    const canSendLoc = typeof s.sdk?.sendInteractLoc === 'function' || typeof s.direct === 'function';
    if (p && canSendLoc && !stop()) {
        const isDraynorNorthEntry =
            options.bankTile?.x === 3092
            && options.bankTile?.z === 3243
            && plane === 0
            && p.worldX <= 3092;
        const booth = (st()?.nearbyLocs ?? [])
            .filter(
                l =>
                    /^bank (booth|chest)$/i.test(l.name)
                    && (l.level === undefined || l.level === plane)
                    && l.reachable !== false
                    && Math.max(Math.abs(l.x - p.worldX), Math.abs(l.z - p.worldZ)) <= maxDist
                    && (!options.bankTile || Math.max(Math.abs(l.x - options.bankTile.x), Math.abs(l.z - options.bankTile.z)) <= 10)
                    && pickWoodcutBankOption(l) !== undefined,
            )
            .sort((a, b) => (isDraynorNorthEntry ? b.z - a.z : a.distance - b.distance))[0];
        const op = booth ? pickWoodcutBankOption(booth) : undefined;
        if (booth && op) {
            const genBefore = requireObs ? (s.bankObservation?.()?.generation ?? 0) : -1;
            const msgCursor = Math.max(0, ...(st()?.gameMessages ?? []).map(m => m.observationId ?? 0));
            const sent =
                typeof s.sdk?.sendInteractLoc === 'function'
                    ? (await s.sdk.sendInteractLoc(booth.x, booth.z, booth.id, op.opIndex)).success !== false
                    : (await s.direct({ type: 'interactLoc', x: booth.x, z: booth.z, locId: booth.id, optionIndex: op.opIndex, reason: 'SDK' }), true);
            if (sent) {
                let prevX = p.worldX;
                let prevZ = p.worldZ;
                let lastTick = s.tick();
                let idleTicks = 0;
                await waitUntil(
                    s,
                    cur => {
                        if (stop() || isReady(genBefore)) return true;
                        if ((cur?.gameMessages ?? []).some((m: { observationId?: number; text: string }) => (m.observationId ?? 0) > msgCursor && /can't reach/i.test(m.text))) return true;
                        const tNow = s.tick();
                        if (tNow > lastTick) {
                            lastTick = tNow;
                            const cp = cur?.player;
                            const moved = !!cp && (cp.worldX !== prevX || cp.worldZ !== prevZ);
                            prevX = cp?.worldX ?? prevX;
                            prevZ = cp?.worldZ ?? prevZ;
                            if (moved) idleTicks = 0;
                            else if (++idleTicks >= 3) return true;
                        }
                        return false;
                    },
                    { timeoutTicks },
                );
                if (!stop() && isReady(genBefore)) return true;
            }
        }
    }

    if (options.fallback === false || stop() || typeof s.bot?.openBank !== 'function') return false;
    const genBefore = requireObs ? (s.bankObservation?.()?.generation ?? 0) : -1;
    if (!(await s.bot.openBank()).success) return false;
    if (!requireObs) return !stop();
    if (!isReady(genBefore)) {
        await waitUntil(s, () => stop() || isReady(genBefore), { timeoutTicks });
    }
    return !stop() && isReady(genBefore);
}

// ---------------------------------------------------------------------------
// 1. Edgeville Woodcutting 36 (`woodcutting:edgeville`)
// ---------------------------------------------------------------------------
const EDGEVILLE_BANK = { x: 3094, z: 3492, tol: 1 };
const EDGEVILLE_GROVE = { x: 3125, z: 3434, tol: 2 };
const EDGEVILLE_APPROACH = [
    { x: 3082, z: 3490, tol: 1 },
    { x: 3080, z: 3470, tol: 1 },
    { x: 3101, z: 3421, tol: 3 },
];
const EDGEVILLE_OAKS = new Set(['3120,3428', '3126,3437', '3131,3432']);
const OAK_LOGS = 1521;
const EDGEVILLE_TARGET = 36;
const EDGEVILLE_CAP = 900;
const AXE_IDS: readonly number[] = WOODCUTTING_AXES_DESC;
const AXE_ID_SET = new Set<number>(WOODCUTTING_AXES_DESC);
const CHOP_OP_RE = /^chop/i;
const CHOP_DOWN_OP_RE = /^chop down$/i;
const TREE_RE = /^tree$/i;
const WC_BANK_FOOD_RE = /^(bread|shrimps|trout|salmon|cooked chicken)$/i;
const WC_KEEP_ITEM_RE = /axe$|^(shrimps|bread|trout|salmon|lobster|cooked chicken)$/i;

const countAxes = (items: readonly { id: number; count: number }[]) => {
    let total = 0;
    for (let i = 0; i < items.length; i++) {
        const item = items[i]!;
        if (AXE_ID_SET.has(item.id)) total += item.count;
    }
    return total;
};

function checkAssert(value: unknown, detail: string): asserts value {
    if (!value) throw Error(detail);
}

export function selectEdgevilleWoodcutAxe(
    stock: readonly { id: number; count: number }[],
    levels: ReturnType<typeof readSkillLevels>,
) {
    return bestWoodcuttingAxe(stock, levels);
}

export async function runEdgevilleWoodcut(s: Session, stopped: () => boolean) {
    const start = s.tick();
    const pos = () => s.sdk.getState()?.player;
    const level = () => s.sdk.getSkill('Woodcutting')?.baseLevel ?? 0;
    const xp = () => s.sdk.getSkillXp('Woodcutting') ?? 0;
    const pack = () => s.sdk.getInventory();
    const eq = () => s.sdk.getEquipment();
    const held = (id: number) => countById(pack(), id);
    const activeAxes = () => countAxes(pack()) + countAxes(eq().filter(e => e.slot === 3));
    const directBank = canDirectBank(s);
    const atBank = () => {
        const p = pos();
        return Boolean(p?.level === 0 && Math.max(Math.abs(p.worldX - EDGEVILLE_BANK.x), Math.abs(p.worldZ - EDGEVILLE_BANK.z)) <= 3);
    };
    const from = level();
    const initialXp = xp();
    const initialHp = pos()?.hp ?? 0;
    let hpMin = initialHp;
    let gathered = 0;
    let banked = 0;
    let failure: string | undefined;
    let toolLevels = readSkillLevels(s.sdk);
    let activeAxeId: number | null = null;
    let lastBankRows: readonly { id: number; count: number }[] = [];
    const off = s.onTick(() => {
        hpMin = Math.min(hpMin, pos()?.hp ?? 0);
    });
    const safe = () => {
        const p = pos();
        return (
            !stopped() &&
            p?.level === 0 &&
            p.worldZ >= 3405 &&
            p.worldZ < 3520 &&
            p.worldX >= 3050 &&
            p.worldX <= 3140 &&
            !p.isDead &&
            hpMin >= initialHp &&
            s.tick() - start < EDGEVILLE_CAP
        );
    };
    const walk = async (returning: boolean) => {
        const points = returning ? [...EDGEVILLE_APPROACH].reverse().concat(EDGEVILLE_BANK) : [...EDGEVILLE_APPROACH, EDGEVILLE_GROVE];
        const result = await walkPath(await sessionWalker(s), points, {
            maxTicks: 165,
            idleMs: 8_000,
            stop: () => !safe(),
        });
        checkAssert(result.ok && safe(), 'Edgeville route failed: ' + result.detail);
    };
    const openBank = async () => {
        checkAssert(
            safe()
                && atBank()
                && (await openBankBoothDirect(s, {
                    bankTile: EDGEVILLE_BANK,
                    requireObservation: true,
                    timeoutTicks: 14,
                    stop: () => !safe(),
                })),
            'Fresh Edgeville bank unavailable',
        );
        const bank = s.bankObservation?.();
        checkAssert(bank, 'Edgeville bank observation unavailable');
        lastBankRows = bank.items;
        return bank.items;
    };
    const oakStanding = (locs: readonly NearbyLoc[] | undefined, target: { id: number; x: number; z: number }) =>
        !!(locs ?? []).some(
            l => l.id === target.id && l.x === target.x && l.z === target.z && l.optionsWithIndex.some(op => CHOP_OP_RE.test(op.text)),
        );
    try {
        checkAssert(
            atBank() &&
                safe() &&
                initialHp > 0 &&
                from >= 15 &&
                from < EDGEVILLE_TARGET &&
                activeAxes() === 0 &&
                held(OAK_LOGS) === 0 &&
                pack().length <= 14,
            'Woodcutting entry changed',
        );
        const openingBank = await openBank();
        const originalAxes = countAxes(openingBank);
        const originalLogs = countById(openingBank, OAK_LOGS);
        // Keep the best owned axe in the pack: woodcut.rs2:220-240 uses inventory axes identically without
        // close/equip/reopen/unequip bank churn.
        const activateBestOwnedAxe = async (bankRows: readonly { id: number; count: number }[]) => {
            const levelsNow = readSkillLevels(s.sdk);
            const rec = selectEdgevilleWoodcutAxe([...bankRows, ...pack(), ...eq().filter(e => e.slot === 3)], levelsNow).current;
            checkAssert(rec, 'No owned woodcutting axe in Edgeville bank');
            const targetId = rec.item.id;
            const worsePackAxes = [...new Set(pack().filter(i => AXE_ID_SET.has(i.id) && i.id !== targetId).map(i => i.id))];
            const hasTarget = held(targetId) > 0 || eq().some(e => e.slot === 3 && e.id === targetId);
            if (worsePackAxes.length > 0) {
                if (directBank) {
                    const dep = await depositBatchFast(
                        s,
                        worsePackAxes.map(id => ({ id, amount: -1 })),
                        fastBankWaitUntil(s),
                        { timeoutTicks: 10, requireObservation: true },
                    );
                    checkAssert(dep.ok, 'Worse axe deposit unconfirmed');
                } else {
                    for (const id of worsePackAxes) {
                        const row = pack().find(i => i.id === id);
                        if (row) checkAssert((await depositObserved(s, row)) === row.count, 'Worse axe deposit unconfirmed');
                    }
                }
            }
            if (!hasTarget) {
                if (directBank) {
                    const w = await withdrawBatchFast(s, [{ id: targetId, amount: 1 }], fastBankWaitUntil(s), {
                        timeoutTicks: 10,
                        requireObservation: true,
                        asNote: false,
                    });
                    checkAssert(w.ok && held(targetId) >= 1, 'Edgeville axe withdrawal unconfirmed');
                } else {
                    const bankItem = (s.sdk.getState()?.bank?.items ?? []).find(i => i.id === targetId && i.count > 0);
                    checkAssert(bankItem, 'Owned woodcutting axe slot unavailable');
                    const genBefore = s.bankObservation?.()?.generation ?? 0;
                    checkAssert(
                        (await s.bot.withdrawItem(bankItem, 1, { asNote: false })).success
                            && (await waitUntil(
                                s,
                                () => !safe() || (held(targetId) >= 1 && (s.bankObservation?.()?.generation ?? 0) > genBefore),
                                { timeoutTicks: 10 },
                            ))
                            && held(targetId) >= 1,
                        'Edgeville axe withdrawal unconfirmed',
                    );
                }
            }
            activeAxeId = targetId;
            toolLevels = levelsNow;
            lastBankRows = s.bankObservation?.()?.items ?? bankRows;
        };
        await activateBestOwnedAxe(openingBank);
        if (!directBank) await s.bot.closeBank();
        let stalled = false;
        while (safe() && level() < EDGEVILLE_TARGET && !stalled) {
            await walk(false);
            let lastGain = s.tick();
            let activeTree: { id: number; x: number; z: number } | undefined;
            while (safe() && level() < EDGEVILLE_TARGET && pack().length < 28) {
                const stNow = s.sdk.getState();
                if (stNow?.dialog?.isOpen && !stNow?.modalOpen) activeTree = undefined;
                const locs = stNow?.nearbyLocs ?? [];
                const sameActive = activeTree
                    ? locs.find(
                          loc =>
                              loc.id === activeTree!.id
                              && loc.x === activeTree!.x
                              && loc.z === activeTree!.z
                              && loc.optionsWithIndex.some(op => CHOP_OP_RE.test(op.text)),
                      )
                    : undefined;
                let tree = sameActive;
                if (!tree) {
                    activeTree = undefined;
                    for (let i = 0; i < locs.length; i++) {
                        const loc = locs[i]!;
                        if (loc.id !== 1281 || loc.reachable === false) continue;
                        if (!EDGEVILLE_OAKS.has(`${loc.x},${loc.z}`)) continue;
                        if (!loc.optionsWithIndex.some(op => CHOP_OP_RE.test(op.text))) continue;
                        if (!tree || loc.distance < tree.distance) tree = loc;
                    }
                }
                const action = tree?.optionsWithIndex.find(op => CHOP_OP_RE.test(op.text));
                if (tree && action) {
                    const before = held(OAK_LOGS);
                    if (typeof s.sdk.sendInteractLoc === 'function') {
                        if (stNow?.modalOpen) {
                            if (typeof s.direct === 'function') {
                                await s.direct({ type: 'closeModal', reason: 'SDK' });
                            } else {
                                await s.bot.dismissBlockingUI();
                            }
                            activeTree = undefined;
                        }
                        const hadDialog = !!stNow?.dialog?.isOpen;
                        const hadModal = !!stNow?.modalOpen;
                        if (!sameActive) {
                            // Direct OPLOC1 clears chatbox level-up dialogs synchronously on the next server tick
                            // (OpLocHandler.clearPendingAction) and lets woodcut.rs2:191 auto-chain across standing oak logs.
                            const sent = await s.sdk.sendInteractLoc(tree.x, tree.z, tree.id, action.opIndex);
                            if (!sent.success) {
                                activeTree = undefined;
                                await waitTicks(s, 1);
                                continue;
                            }
                            activeTree = { id: tree.id, x: tree.x, z: tree.z };
                        }
                        let idleStreak = 0;
                        const waitStart = s.tick();
                        let lastTick = waitStart;
                        let prevX = pos()?.worldX;
                        let prevZ = pos()?.worldZ;
                        await waitUntil(
                            s,
                            st => {
                                const freshDialog = !!st?.dialog?.isOpen && (!hadDialog || s.tick() > waitStart);
                                const freshModal = !!st?.modalOpen && (!hadModal || s.tick() > waitStart);
                                if (
                                    !safe()
                                    || level() >= EDGEVILLE_TARGET
                                    || pack().length >= 28
                                    || held(OAK_LOGS) > before
                                    || freshDialog
                                    || freshModal
                                ) {
                                    return true;
                                }
                                if (!oakStanding(st?.nearbyLocs, tree!)) {
                                    activeTree = undefined;
                                    return true;
                                }
                                const tNow = s.tick();
                                if (tNow > lastTick) {
                                    lastTick = tNow;
                                    const cur = st?.player;
                                    const moved = !!cur && (cur.worldX !== prevX || cur.worldZ !== prevZ);
                                    prevX = cur?.worldX;
                                    prevZ = cur?.worldZ;
                                    if ((typeof cur?.animId === 'number' && cur.animId !== -1) || moved) {
                                        idleStreak = 0;
                                    } else if (typeof cur?.animId === 'number' && ++idleStreak >= 6) {
                                        activeTree = undefined;
                                        return true;
                                    }
                                }
                                return false;
                            },
                            { timeoutTicks: 28 },
                        );
                        const gain = held(OAK_LOGS) - before;
                        if (gain > 0) {
                            gathered += gain;
                            lastGain = s.tick();
                            if (!oakStanding(s.sdk.getState()?.nearbyLocs, tree) || s.sdk.getState()?.dialog?.isOpen || s.sdk.getState()?.modalOpen) {
                                activeTree = undefined;
                            }
                        } else if (s.sdk.getState()?.modalOpen) {
                            await s.bot.dismissBlockingUI();
                            activeTree = undefined;
                        } else if (s.sdk.getState()?.dialog?.isOpen) {
                            activeTree = undefined;
                        } else if (!oakStanding(s.sdk.getState()?.nearbyLocs, tree)) {
                            activeTree = undefined;
                        }
                    } else {
                        await s.bot.dismissBlockingUI();
                        await s.bot.interactLoc(tree, action.text);
                        await waitUntil(
                            s,
                            st =>
                                held(OAK_LOGS) > before
                                || !safe()
                                || !!st?.dialog?.isOpen
                                || !!st?.modalOpen
                                || !oakStanding(st?.nearbyLocs, tree!),
                            { timeoutTicks: 28 },
                        );
                        const gain = held(OAK_LOGS) - before;
                        if (gain > 0) {
                            gathered += gain;
                            lastGain = s.tick();
                        }
                    }
                    const nowLevels = readSkillLevels(s.sdk);
                    if (crossedTierBoundary(toolLevels, nowLevels, ['attack', 'woodcutting'], 'woodcutting-axe')) {
                        toolLevels = nowLevels;
                        const bestNow = selectEdgevilleWoodcutAxe([...lastBankRows, ...pack(), ...eq().filter(e => e.slot === 3)], nowLevels).current;
                        if (bestNow && bestNow.item.id !== activeAxeId) break;
                    }
                } else {
                    await waitUntil(
                        s,
                        st =>
                            !safe()
                            || (st?.nearbyLocs ?? []).some((loc: any) => loc.id === 1281 && loc.reachable !== false && EDGEVILLE_OAKS.has(`${loc.x},${loc.z}`)),
                        { timeoutTicks: 4 },
                    );
                }
                if (s.tick() - lastGain >= 180) {
                    stalled = true;
                    break;
                }
            }
            if (!directBank) await s.bot.dismissBlockingUI();
            await walk(true);
            let currentBank = await openBank();
            const finishing = level() >= EDGEVILLE_TARGET || stalled;
            if (finishing) {
                const wornAxe = eq().find(item => item.slot === 3 && AXE_IDS.includes(item.id));
                if (wornAxe) {
                    await s.bot.closeBank();
                    checkAssert(
                        (await s.bot.unequipItem(wornAxe)).success &&
                            (await waitUntil(s, () => !eq().some(e => e.slot === 3 && e.id === wornAxe.id), { timeoutTicks: 8 })),
                        'Worn axe unequip unconfirmed',
                    );
                    currentBank = await openBank();
                }
                const logQty = held(OAK_LOGS);
                const packAxeIds = [...new Set(pack().filter(item => AXE_ID_SET.has(item.id)).map(item => item.id))];
                const depIds = [...(logQty > 0 ? [OAK_LOGS] : []), ...packAxeIds];
                if (directBank && depIds.length > 0) {
                    const dep = await depositBatchFast(
                        s,
                        depIds.map(id => ({ id, amount: -1 })),
                        fastBankWaitUntil(s),
                        { timeoutTicks: 10, requireObservation: true },
                    );
                    checkAssert(dep.ok && held(OAK_LOGS) === 0 && countAxes(pack()) === 0, 'Final Edgeville deposit unconfirmed');
                    banked += logQty;
                } else {
                    const product = pack().find(item => item.id === OAK_LOGS);
                    if (product) {
                        const deposited = await depositObserved(s, product);
                        checkAssert(deposited === logQty, 'Oak log deposit unconfirmed');
                        banked += deposited;
                    }
                    for (const axe of [...pack()].filter(item => AXE_ID_SET.has(item.id))) {
                        checkAssert((await depositObserved(s, axe)) === axe.count, 'Axe deposit unconfirmed');
                    }
                }
            } else {
                const product = pack().find(item => item.id === OAK_LOGS);
                if (product) {
                    const quantity = held(OAK_LOGS);
                    if (directBank) {
                        const dep = await depositBatchFast(s, [{ id: OAK_LOGS, amount: -1 }], fastBankWaitUntil(s), {
                            timeoutTicks: 10,
                            requireObservation: true,
                        });
                        checkAssert(dep.ok && held(OAK_LOGS) === 0, 'Oak log deposit unconfirmed');
                        banked += quantity;
                    } else {
                        const deposited = await depositObserved(s, product);
                        checkAssert(deposited === quantity, 'Oak log deposit unconfirmed');
                        banked += deposited;
                    }
                    currentBank = s.bankObservation?.()?.items ?? currentBank;
                }
                await activateBestOwnedAxe(currentBank);
            }
            if (directBank) {
                await waitUntil(
                    s,
                    () => {
                        const obs = s.bankObservation?.()?.items ?? [];
                        return !safe() || (countById(obs, OAK_LOGS) === originalLogs + banked && countAxes(obs) + activeAxes() === originalAxes);
                    },
                    { timeoutTicks: 4 },
                );
            }
            const saved = s.bankObservation?.()?.items ?? [];
            lastBankRows = saved;
            checkAssert(
                countById(saved, OAK_LOGS) === originalLogs + banked && countAxes(saved) + activeAxes() === originalAxes,
                'Woodcutting bank totals differ',
            );
            if (finishing || !directBank) await s.bot.closeBank();
        }
        checkAssert(
            level() >= EDGEVILLE_TARGET &&
                xp() > initialXp &&
                banked === gathered &&
                banked > 0 &&
                activeAxes() === 0 &&
                held(OAK_LOGS) === 0 &&
                atBank(),
            'Woodcutting target incomplete',
        );
    } catch (error) {
        failure = String(error);
    } finally {
        off();
    }
    return {
        ok: !failure,
        failure,
        from,
        level: level(),
        xp: xp() - initialXp,
        gathered,
        banked,
        hpMin,
        ticks: s.tick() - start,
        atBank: atBank(),
    };
}

// ---------------------------------------------------------------------------
// 2. Lumbridge Supply Logs -> Shafts -> Headless (`woodcutting:woodcut-supply`)
// ---------------------------------------------------------------------------
const SUPPLY_BANK = { x: 3092, z: 3243, level: 0 };
const SUPPLY_KNIFE = { x: 3224, z: 3202, level: 0 };
const SUPPLY_TREES = { x: 3226, z: 3237, level: 0 };
const SUPPLY_CORRIDOR = [
    { x: 3092, z: 3266, level: 0 },
    { x: 3140, z: 3270, level: 0 },
    { x: 3180, z: 3258, level: 0 },
    { x: 3218, z: 3256, level: 0 },
];

export function supplyPlan(logs: number, headless: number, cap: number) {
    if (
        !Number.isSafeInteger(logs) ||
        logs < 1 ||
        logs > 25 ||
        !Number.isSafeInteger(headless) ||
        headless < 0 ||
        headless % 15 ||
        headless > Math.floor(Math.max(0, logs * 15 - 200) / 15) * 15 ||
        !Number.isSafeInteger(cap) ||
        cap < 100 ||
        cap > 10000
    ) {
        throw Error('supply requires LOGS1..25, HEADLESS multiple15 within shaft reserve200, CAP100..10000');
    }
    return { logs, headless, shafts: logs * 15 };
}

export async function takeOwnedSupplyKnife(s: Session, check: () => void): Promise<'held' | 'withdrawn' | 'missing'> {
    const held = () => countById(s.sdk.getInventory(), 946);
    check();
    if (held() > 0) return 'held';
    const before = s.bankObservation?.();
    if (!before || !s.sdk.getState()?.bank?.isOpen) throw Error('supply owned knife bank unobserved');
    const bankBefore = countById(before.items, 946);
    const generationBefore = before.generation;
    const packBefore = held();
    if (bankBefore === 0) return 'missing';
    const knife = s.sdk.getState()!.bank.items.find(i => i.id === 946);
    if (!knife) throw Error('supply owned knife slot unobserved');
    check();
    if (!(await s.bot.withdrawItem(knife, 1, { asNote: false })).success) {
        throw Error('supply owned knife withdrawal refused');
    }
    check();
    const observed = await waitUntil(
        s,
        () => {
            const bank = s.bankObservation?.();
            return (
                !!bank &&
                bank.generation > generationBefore &&
                countById(bank.items, 946) === bankBefore - 1 &&
                held() === packBefore + 1
            );
        },
        { timeoutTicks: 5 },
    );
    check();
    if (!observed) throw Error('supply owned knife withdrawal unobserved');
    console.log(
        'WOOD_SUPPLY_KNIFE_RECEIPT ' +
            JSON.stringify({
                account: s.name,
                itemId: 946,
                amount: 1,
                bankBefore,
                bankAfter: bankBefore - 1,
                packBefore,
                packAfter: held(),
                generationBefore,
                generationAfter: s.bankObservation!()!.generation,
                tick: s.tick(),
            }),
    );
    return 'withdrawn';
}

export function selectWoodSupplyAxe(
    stock: readonly { id: number; count: number }[],
    levels: ReturnType<typeof readSkillLevels>,
) {
    return bestWoodcuttingAxe(stock, levels);
}

const woodSupplyShopGates = new WeakMap<object, ShopRetryGate>();

export async function reconcileWoodSupplyAxe(
    s: Session,
    options: {
        bankSpot?: { x: number; z: number; level?: number };
        walkTo?: (spot: { x: number; z: number; level?: number }) => Promise<boolean>;
        check: () => void;
        allowShop?: boolean;
        shopGate?: ShopRetryGate;
    },
) {
    options.check();
    const bankItems = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items ?? [];
    const inv = s.sdk.getInventory();
    const eq = s.sdk.getEquipment?.() ?? [];
    const levels = readSkillLevels(s.sdk);
    const stock = [...inv, ...eq.filter(e => e.slot === 3), ...bankItems];
    const coins = countById(stock, 995);
    const axeTier = tierBoundaryOf(levels.woodcutting, [1, 6, 21, 31, 41]);
    const shopGate = sessionShopGate(woodSupplyShopGates, s, options.shopGate);
    const stopCheck = () => {
        try {
            options.check();
            return false;
        } catch {
            return true;
        }
    };
    if (options.allowShop !== false && shouldAttemptShopUpgrade(shopGate, axeTier, s.tick?.() ?? 0)) {
        const shopPlan = planToolShopUpgrade('woodcutting-axe', stock, coins, levels, {
            allowedShops: ['axeshop'],
            onlyWhenStarterOrMissing: true,
        });
        if (shopPlan) {
            options.check();
            const hooks = sessionToolHooks(s, {
                walkTo: options.walkTo,
                waitUntil: (pred, timeoutTicks) => waitUntil(s, pred, { timeoutTicks }),
                stop: stopCheck,
            });
            const res = await executeShopToolPurchase(hooks, {
                targetId: shopPlan.target.id,
                shop: 'axeshop',
                maxBudget: shopPlan.coinBudgetNeeded,
                returnBankSpot: options.bankSpot ?? SUPPLY_BANK,
            });
            recordShopAttempt(shopGate, axeTier, s.tick?.() ?? 0, res.bought);
            if (res.bought) {
                console.log('WOOD_SUPPLY_SHOP_AXE ' + JSON.stringify(res));
                options.check();
                if (!(await s.bot.openBank()).success) throw Error('supply bank unavailable after axe purchase');
                options.check();
                const spareCoins = s.sdk.getInventory().find(i => i.id === 995);
                if (spareCoins) await depositObserved(s, spareCoins);
            }
        }
    }
    options.check();
    const latestBank = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items ?? [];
    const rec = bestWoodcuttingAxe([...s.sdk.getInventory(), ...(s.sdk.getEquipment?.() ?? []).filter(e => e.slot === 3), ...latestBank], levels).current;
    if (!rec) return null;
    await reconcileBankTool(
        sessionToolHooks(s, {
            waitUntil: (pred, timeoutTicks) => waitUntil(s, pred, { timeoutTicks }),
            stop: stopCheck,
        }),
        {
            targetId: rec.item.id,
            canWield: rec.canWield,
            toolGroupIds: WOODCUTTING_AXES_DESC,
        },
    );
    return rec.item.id;
}

export async function runWoodSupply(
    s: Session,
    logs: number,
    headless: number,
    cap: number,
    deps?: GatherExternalDeps,
    callerStop: () => boolean = () => false,
) {
    const plan = supplyPlan(logs, headless, cap);
    const start = s.tick();
    const hp = s.sdk.getSkill('Hitpoints')?.level ?? 0;
    let hpMin = hp;
    let last = hp;
    const damage: {
        tick: number;
        hp: number;
        pos: { x: number; z: number; level: number } | undefined;
        combat: unknown;
        npcs: { name: string; x: number; z: number; distance: number }[];
    }[] = [];
    const off = s.onTick(() => {
        const now = s.sdk.getSkill('Hitpoints')?.level ?? 0;
        const hit = now < last;
        last = now;
        if (hit) {
            const p = s.sdk.getState()?.player;
            damage.push({
                tick: s.tick() - start,
                hp: now,
                pos: p ? { x: p.worldX, z: p.worldZ, level: p.level } : undefined,
                combat: p?.combat,
                npcs: s.sdk.getState()?.nearbyNpcs.map(n => ({ name: n.name, x: n.x, z: n.z, distance: n.distance })) ?? [],
            });
            console.log('WOOD_SUPPLY_DAMAGE ' + JSON.stringify(damage.at(-1)));
        }
        hpMin = Math.min(hpMin, now);
    });
    let ended = false;
    void s.ended?.then(() => { ended = true; });
    const stop = () => ended || productionStopRequested(s.name, callerStop);
    const held = (id: number) => countById(s.sdk.getInventory(), id);
    // Damage latches: a later heal does not clear it. Every guard reads halt().
    const halt = () =>
        stop() ||
        s.tick() - start >= cap ||
        damage.length > 0 ||
        (s.sdk.getSkill('Hitpoints')?.level ?? 0) < hp ||
        !!s.sdk.getState()?.player?.isDead;
    const check = () => {
        if (halt()) throw Error('supply stopped, capped or damaged');
    };
    const walk = async (t: typeof SUPPLY_BANK) => {
        check();
        const abort = new AbortController();
        const watch = s.onTick(() => {
            if (halt()) abort.abort('supply stopped, capped or damaged');
        });
        try {
            const r = await goTo(s, await getWorld(), t, accountOf(s), { legTimeoutTicks: 100, signal: abort.signal });
            check();
            if (!r.ok) throw Error('supply route ' + r.reason + ' ' + r.detail);
        } finally {
            watch();
        }
    };
    const travel = async (t: typeof SUPPLY_BANK) => {
        check();
        const p = s.sdk.getState()?.player;
        if (p && p.level === t.level && Math.max(Math.abs(p.worldX - t.x), Math.abs(p.worldZ - t.z)) <= 2) return;
        // North-bank lane avoids the jail/road spiders.
        if (t.x === SUPPLY_BANK.x && t.z === SUPPLY_BANK.z) {
            // Walk only the lane steps west of the player; a start in Draynor goes straight to the bank.
            const from = p?.worldX ?? Infinity;
            for (const step of [...SUPPLY_CORRIDOR].reverse().filter(c => from > c.x + 8)) await walk(step);
        } else if (t === SUPPLY_TREES || t === SUPPLY_KNIFE || t.x > 3150) {
            for (const step of SUPPLY_CORRIDOR) await walk(step);
        }
        await walk(t);
    };
    const bank = async () => {
        await travel(SUPPLY_BANK);
        check();
        const opened = await openBankBoothDirect(s, {
            bankTile: SUPPLY_BANK,
            timeoutTicks: 15,
            reuseOpen: false,
            stop: halt,
        });
        check();
        if (!opened) throw Error('supply bank unavailable');
    };
    const deposit = async () => {
        for (const id of [1511, 946]) {
            check();
            const item = s.sdk.getInventory().find(i => i.id === id);
            if (item) await depositObserved(s, item);
        }
        await s.bot.closeBank();
    };
    const activeAxeId = () => {
        const levels = readSkillLevels(s.sdk);
        const eq = s.sdk.getEquipment?.() ?? [];
        return bestWoodcuttingAxe([...s.sdk.getInventory(), ...eq.filter(e => e.slot === 3)], levels).current?.item.id ?? null;
    };
    const walkToSpot = async (spot: { x: number; z: number; level?: number }) => {
        await travel({ x: spot.x, z: spot.z, level: spot.level ?? 0 });
        return true;
    };
    let gathered = 0;
    let shafts: any;
    let arrows: any;
    try {
        const needAxeCheck = !activeAxeId() || activeAxeId() === 1351;
        const needKnifeCheck = !held(946);
        const hasInitialDeposit = () => held(1511) > 0 || held(946) > 0;
        if (needAxeCheck || needKnifeCheck || hasInitialDeposit()) {
            await bank();
            if (needAxeCheck) {
                const picked = await reconcileWoodSupplyAxe(s, { bankSpot: SUPPLY_BANK, walkTo: walkToSpot, check });
                if (!picked) throw Error('supply owned or shop axe required');
            }
            let needSpawnKnife = false;
            if (needKnifeCheck) {
                if (!s.sdk.getState()?.bank?.isOpen) await bank();
                const owned = await takeOwnedSupplyKnife(s, check);
                check();
                if (owned === 'missing') needSpawnKnife = true;
            }
            if (needSpawnKnife) {
                check();
                await walkFromBank(s, () => travel(SUPPLY_KNIFE));
                for (let n = 0; n < 8 && !held(946); n++) {
                    check();
                    const k = s.sdk.findGroundItem(/^knife$/i);
                    if (k) await s.bot.pickupItem(k);
                    await waitTicks(s, 2);
                }
                if (!held(946)) throw Error('supply knife spawn unavailable');
                await bank();
            }
            if (hasInitialDeposit()) {
                if (!s.sdk.getState()?.bank?.isOpen) await bank();
                await deposit();
            } else if (s.sdk.getState()?.bank?.isOpen) {
                await s.bot.closeBank();
            }
        }
        let lastGain = s.tick();
        while (gathered < plan.logs) {
            if (s.sdk.getInventory().length >= 27) throw Error('supply pack has no free gathering slot after deposit');
            await travel(SUPPLY_TREES);
            lastGain = s.tick();
            while (gathered < plan.logs && s.sdk.getInventory().length < 27) {
                check();
                if (s.sdk.getDialog()?.isOpen) {
                    await s.sdk.sendClickDialog(0);
                    await waitTicks(s, 1);
                }
                const old = held(1511);
                const locs = s.sdk.getState()?.nearbyLocs;
                let tree: NonNullable<typeof locs>[number] | undefined;
                if (locs) {
                    for (let i = 0; i < locs.length; i++) {
                        const l = locs[i]!;
                        if (
                            l.x >= 3214
                            && l.x <= 3239
                            && l.z >= 3226
                            && l.z <= 3250
                            && l.reachable !== false
                            && TREE_RE.test(l.name)
                            && l.optionsWithIndex.some(o => CHOP_OP_RE.test(o.text))
                            && (!tree || l.distance < tree.distance)
                        ) {
                            tree = l;
                        }
                    }
                }
                if (!tree) {
                    if (s.tick() - lastGain > 240) throw Error('supply no normal tree after respawn budget');
                    await waitUntil(
                        s,
                        st =>
                            halt()
                            || (st?.nearbyLocs ?? []).some(
                                (l: any) =>
                                    l.x >= 3214
                                    && l.x <= 3239
                                    && l.z >= 3226
                                    && l.z <= 3250
                                    && l.reachable !== false
                                    && TREE_RE.test(l.name)
                                    && l.optionsWithIndex.some((o: any) => CHOP_OP_RE.test(o.text)),
                            ),
                        { timeoutTicks: 4 },
                    );
                    continue;
                }
                const result = await s.bot.interactLoc(tree, tree.optionsWithIndex.find(o => CHOP_OP_RE.test(o.text))!.text);
                if (!result.success) {
                    console.log('WOOD_SUPPLY_CHOP_REFUSED ' + JSON.stringify({ tree: { id: tree.id, x: tree.x, z: tree.z }, result }));
                }
                await waitUntil(
                    s,
                    st =>
                        held(1511) > old
                        || stop()
                        || !!st?.dialog?.isOpen
                        || !!st?.modalOpen
                        || !(st?.nearbyLocs ?? []).some((l: any) => l.id === tree!.id && l.x === tree!.x && l.z === tree!.z),
                    { timeoutTicks: 12 },
                );
                const gain = held(1511) - old;
                if (gain > 0) {
                    gathered += gain;
                    lastGain = s.tick();
                }
                if (s.tick() - lastGain > 80) throw Error('supply no log progress');
            }
            await bank();
            await reconcileWoodSupplyAxe(s, { bankSpot: SUPPLY_BANK, walkTo: walkToSpot, check });
            await deposit();
        }
        check();
        if (!deps?.runShafts) throw Error('woodcut-supply requires deps.runShafts');
        shafts = await deps.runShafts(s, {
            cap: Math.max(1, cap - (s.tick() - start)),
            maximum: logs,
            reserve: 0,
            bankKnife: true,
            stop: halt,
            pause: stop,
        });
        check();
        if (!shafts.ok) throw Error('supply shafts ' + JSON.stringify(shafts));
        if (headless) {
            if (!deps?.runHeadless) throw Error('woodcut-supply requires deps.runHeadless');
            check();
            arrows = await deps.runHeadless(s, {
                cap: Math.max(1, cap - (s.tick() - start)),
                maximum: headless,
                shaftReserve: 200,
                featherReserve: 100,
                stop: halt,
                pause: stop,
            });
            check();
            if (!arrows.ok || !arrows.targetMet) throw Error('supply headless ' + JSON.stringify(arrows));
        }
        return { ok: true, gathered, shafts, arrows, ticks: s.tick() - start, hpMin, damage };
    } catch (error) {
        return { ok: false, gathered, shafts, arrows, ticks: s.tick() - start, error: String(error), hpMin, damage };
    } finally {
        off();
    }
}

// ---------------------------------------------------------------------------
// 3. Seers Yews / Draynor Oaks & Normal Trees (`woodcutting:yews`)
// ---------------------------------------------------------------------------
export function seersProcessingGrove(tree: string) {
    if (tree === 'willow') return { x: 2708, z: 3509 };
    if (tree === 'magic') return { x: 2692, z: 3425 };
    if (tree === 'maple' || tree === 'yew') return { x: 2712, z: 3462 };
    throw Error('unsupported Seers processing grove');
}

/** The three magic trees of the Seers grove (maps m42_53). A camp of rival accounts cuts each one about 25 ticks after
 *  it grows back, so an account that arrives finds three stumps. */
export const SEERS_MAGIC_TREES: readonly { x: number; z: number }[] = [{ x: 2690, z: 3427 }, { x: 2691, z: 3424 }, { x: 2696, z: 3423 }];
/** trees.dbrow magic_tree_table respawnrate, before the player count scales it (woodcut.rs2 get_logs). */
export const MAGIC_TREE_RESPAWN = 400;
/** The players online that size the respawn when the world feed gives no count. */
const LIVE_PLAYERS_GUESS = 1_000;
/** The logged-out wait for stumps whose cut tick was not seen. The trees stand for about 25 ticks each and grow back
 *  within about 50 ticks of each other, so a longer wait can pass over all three. */
const UNSEEN_STUMP_WAIT = 60;
/** The relog (9 ticks) and the scan of a rerun. A shorter wait stays in game. */
const GROVE_RERUN_TICKS = 15;

export type MagicSite = 'seers' | 'stronghold-east' | 'stronghold-middle' | 'stronghold-west';
interface MagicGrove {
    readonly trees: readonly { x: number; z: number }[];
    readonly spot: { readonly x: number; readonly z: number };
    readonly bank: { readonly x: number; readonly z: number; readonly level: number };
    /** Ticks on foot from the Seers bank to the trees and from the trees to `bank` (the law runes of the account are for the quest
     *  that wants the logs), and the same from another tree of the Stronghold
     *  (packages/core/src/trip.ts planTrip, 2 tiles a tick). */
    readonly trip: number;
    readonly near: number;
    /** The players within 4 tiles of the trees in six looks at the world feed. They stand in for a feed that does not answer. */
    readonly crowd: number;
}
const STRONGHOLD_BANK = { x: 2445, z: 3424, level: 1 };
/** The magic trees that the walk reaches with a bank near them. The Sorcerer's Tower has more players than Seers for each of its
 *  trees. The three trees of Isafdar (2285,3140) have none, but the way in takes 254 ticks from the gate of Arandar. */
export const MAGIC_GROVES: Readonly<Record<MagicSite, MagicGrove>> = {
    seers: { trees: SEERS_MAGIC_TREES, spot: { x: 2692, z: 3425 }, bank: { x: 2727, z: 3492, level: 0 }, trip: 76, near: 209, crowd: 18 },
    'stronghold-east': { trees: [{ x: 2490, z: 3414 }], spot: { x: 2488, z: 3414 }, bank: STRONGHOLD_BANK, trip: 177, near: 57, crowd: 2 },
    'stronghold-middle': { trees: [{ x: 2432, z: 3410 }], spot: { x: 2432, z: 3408 }, bank: STRONGHOLD_BANK, trip: 180, near: 41, crowd: 4 },
    'stronghold-west': { trees: [{ x: 2371, z: 3426 }], spot: { x: 2371, z: 3424 }, bank: STRONGHOLD_BANK, trip: 244, near: 75, crowd: 1 },
};
const MAGIC_SITES = Object.keys(MAGIC_GROVES) as MagicSite[];
const MAGIC_BOXES = Object.fromEntries(MAGIC_SITES.map(site => {
    const xs = MAGIC_GROVES[site].trees.map(t => t.x), zs = MAGIC_GROVES[site].trees.map(t => t.z);
    return [site, { minX: Math.min(...xs) - 4, maxX: Math.max(...xs) + 4, minZ: Math.min(...zs) - 4, maxZ: Math.max(...zs) + 4, level: 0 }];
})) as Record<MagicSite, SiteBox>;
const TYPICAL_CROWD = Object.fromEntries(MAGIC_SITES.map(site => [site, MAGIC_GROVES[site].crowd])) as Record<MagicSite, number>;

/** A magic log at Woodcutting 99 takes about 50 ticks (18 to 21 of 256 for each swing of an adamant or a rune axe), and 1 log in 8 fells the tree. */
const MAGIC_LOG_TICKS = 50, MAGIC_FALL_LOGS = 8;
/** One other player fells a tree in about this many ticks. 34 live visits to Seers with six players at each tree fit it: 12 of them found
 *  a tree, and each of those cut for 51 ticks. */
const RIVAL_FALL_TICKS = 260;
/** The ticks from a fall to the next tree at the players of the live server. */
const MAGIC_DOWN_TICKS = 284;
/** A visit that finds only stumps: the relog and one look. */
const STUMP_VISIT_TICKS = RELOG_PENALTY_TICKS + 1;
/** The way between Seers and a tree of the Stronghold. */
const GROVE_CROSS_TICKS = 145;
/** For fewer logs than this the way to another grove costs more than the visits. */
const GROVE_MOVE_LOGS = 4;

/** The logged-in ticks of `logs` magic logs at a grove with `players` others: the way, the swings, and a relog for each visit, also for one that finds stumps. */
export function magicGroveTicks(site: MagicSite, logs: number, players: number, near: boolean): number {
    const grove = MAGIC_GROVES[site], swings = logs * MAGIC_LOG_TICKS, rival = players / grove.trees.length / RIVAL_FALL_TICKS;
    // The share of the time that a tree stands, that one of the trees stands at a login, and that another one stands when a tree falls.
    const up = 1 / (1 + rival * MAGIC_DOWN_TICKS), any = 1 - (1 - up) ** grove.trees.length, next = 1 - (1 - up) ** (grove.trees.length - 1);
    const visit = 1 / (rival + 1 / (MAGIC_FALL_LOGS * MAGIC_LOG_TICKS)) / Math.max(0.1, 1 - next);
    const visits = Math.max(1, swings / visit) / any;
    return Math.round((near ? grove.near : grove.trip) + swings + (visits - 1) * STUMP_VISIT_TICKS);
}

/** The walk between two groves. The trees of the Stronghold stand in a line. */
const groveWalk = (from: MagicSite, to: MagicSite): number =>
    from === 'seers' || to === 'seers' ? GROVE_CROSS_TICKS : Math.ceil(Math.abs(MAGIC_GROVES[from].spot.x - MAGIC_GROVES[to].spot.x) / 2);

/** The grove with the lowest price that is not in `tried`. */
export function pickMagicGrove(o: { logs: number; crowd: Readonly<Record<MagicSite, number>>; near: boolean; tried?: ReadonlySet<MagicSite> }): MagicSite {
    const left = MAGIC_SITES.filter(site => !o.tried?.has(site)), first = left[0] ?? 'seers';
    const ticks = Object.fromEntries((left.length ? left : [first]).map(site => [site, magicGroveTicks(site, o.logs, o.crowd[site], o.near)])) as Record<MagicSite, number>;
    return first === 'seers' && left.length ? cheapestSite(ticks, first) : (Object.keys(ticks) as MagicSite[]).reduce((a, b) => (ticks[b] < ticks[a] ? b : a));
}

/** The grove of an account, over the logged-out waits of its step: each rerun is a new run of this script in one row process. */
interface GroveVisits { site: MagicSite; empty: number; tried: Set<MagicSite>; crowd: Readonly<Record<MagicSite, number>> }
const groveVisits = new Map<string, GroveVisits>();

/** Counts a visit that ended at stumps. True when the visits in a row without a log cost as much as the walk to the next grove, which is then the site of `v`. */
export function endGroveVisit(v: GroveVisits, gained: number, logs: number): boolean {
    v.empty = gained > 0 ? 0 : v.empty + 1;
    if (logs < GROVE_MOVE_LOGS) return false;
    const tried = new Set(v.tried).add(v.site);
    const left = tried.size === MAGIC_SITES.length ? new Set([v.site]) : tried;
    const site = pickMagicGrove({ logs, crowd: v.crowd, near: v.site !== 'seers', tried: left });
    if (v.empty * STUMP_VISIT_TICKS < groveWalk(v.site, site)) return false;
    [v.tried, v.site, v.empty] = [left, site, 0];
    return true;
}

/** Record each grove tree as standing or cut. True when every tree of the grove is in view as a stump. */
export function observeMagicGrove(locs: readonly NearbyLoc[], watch: RespawnWatch, tick: number, trees = SEERS_MAGIC_TREES): boolean {
    let stumps = 0;
    for (const t of trees) {
        const at = locs.filter(l => l.x === t.x && l.z === t.z);
        const up = at.some(l => l.optionsWithIndex.some(o => /^chop down$/i.test(o.text)));
        const stump = !up && at.some(l => /stump/i.test(l.name));
        if (up || stump) watch.observe(`${t.x},${t.z}`, up, tick);
        if (stump) stumps++;
    }
    return stumps === trees.length;
}

/** The logged-out wait of a grove of stumps, or null when the wait in game is cheaper. One tree with few rivals stands long enough
 *  for the full respawn: from an unknown cut, that wait finds it standing about twice as often as the short one. */
export function magicGroveWait(watch: RespawnWatch, players: number, tick: number, trees = SEERS_MAGIC_TREES.length): string | null {
    return offlineRespawnAsk({ waitTicks: watch.remaining(respawnTicks(MAGIC_TREE_RESPAWN, players), tick, trees > 1 ? UNSEEN_STUMP_WAIT : undefined), rerunCostTicks: GROVE_RERUN_TICKS });
}

export function processingTreeEdges(tree: { x: number; z: number }, width: number, length: number) {
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(length) || width < 1 || width > 4 || length !== width) {
        throw Error('native square tree footprint unknown');
    }
    return [
        ...Array.from({ length: width }, (_, i) => ({ x: tree.x + i, z: tree.z - 1 })),
        ...Array.from({ length: width }, (_, i) => ({ x: tree.x + i, z: tree.z + length })),
        ...Array.from({ length }, (_, i) => ({ x: tree.x - 1, z: tree.z + i })),
        ...Array.from({ length }, (_, i) => ({ x: tree.x + width, z: tree.z + i })),
    ];
}

export async function chopProcessingTree(
    original: Session,
    tree: NearbyLoc,
    stop: () => boolean,
    walk?: (x: number, z: number) => Promise<boolean>,
) {
    const client = original.client;
    const executor = (client as any)?.executeBotAction;
    const first = original.sdk.getState()?.player;
    const life = first?.lifeId;
    const respawns = first?.respawnCount ?? 0;
    const plane = first?.level;
    const hp = original.sdk.getSkill('Hitpoints')?.level ?? 0;
    let lost = false;
    const safe = () => {
        const p = original.sdk.getState()?.player;
        if (original.client !== client || (client as any)?.executeBotAction !== executor) lost = true;
        return (
            !lost &&
            typeof executor === 'function' &&
            life !== undefined &&
            !!p &&
            !p.isDead &&
            p.lifeId === life &&
            (p.respawnCount ?? 0) === respawns &&
            p.level === plane &&
            !healthFell(original.sdk.getSkill('Hitpoints')?.level, hp) &&
            !stop() &&
            !productionStopRequested(original.name)
        );
    };
    if (!safe()) throw Error('native tree original life/owner/HP/stop unavailable');
    const type = (client as { locTypeOf(id: number): { width: number; length: number } }).locTypeOf(tree.id);
    const width = type.width;
    const length = type.length;
    const edges = processingTreeEdges(tree, width, length);
    const began = original.tick();
    const received = () => {
        const c = client as any;
        const local = c.localPlayer;
        return {
            x: c.mapBuildBaseX + local?.routeX?.[0],
            z: c.mapBuildBaseZ + local?.routeZ?.[0],
            level: c.minusedlevel,
            routeLength: local?.routeLength,
        };
    };
    const head = received();
    if (!Number.isSafeInteger(head.x) || !Number.isSafeInteger(head.z) || head.level !== plane) {
        throw Error('native tree received approach origin unavailable');
    }
    let goal: (typeof edges)[number] | undefined;
    {
        const goals = edges
            .flatMap(g => {
                if (g.x === head.x && g.z === head.z) return [];
                const plan = original.sdk.findPath(g.x, g.z);
                if (
                    !plan.success ||
                    plan.reachedDestination !== true ||
                    !plan.waypoints.length ||
                    plan.waypoints.at(-1)!.x !== g.x ||
                    plan.waypoints.at(-1)!.z !== g.z
                ) {
                    return [];
                }
                let cost = 0;
                let at = { x: head.x, z: head.z };
                for (const point of plan.waypoints) {
                    cost += Math.max(Math.abs(at.x - point.x), Math.abs(at.z - point.z));
                    at = point;
                }
                return [{ ...g, cost }];
            })
            .sort((a, b) => a.cost - b.cost);
        goal = goals[0];
        if (!goal) throw Error('native tree no complete cardinal approach path');
    }
    let settlement: { frames: number; after: number | undefined; at: number | undefined } | undefined;
    const stand = goal;
    const coherent = () => {
        const at = original.sdk.getState()?.player;
        const h = received();
        return !!at && at.level === plane && at.worldX === stand.x && at.worldZ === stand.z && h.x === stand.x && h.z === stand.z && h.level === plane;
    };
    {
        if (!safe()) throw Error('native tree stopped before approach');
        const movementSdk = new Proxy(original.sdk, {
            get(target, key, receiver) {
                const v = Reflect.get(target, key, receiver);
                return typeof v === 'function'
                    ? function (this: unknown, ...args: unknown[]) {
                          if (typeof key === 'string' && key.startsWith('send')) {
                              if (!safe()) throw Error('native tree movement owner changed');
                              const action = args[0] as any;
                              if (key === 'sendWalk' || (key === 'send' && action?.type === 'walkTo')) {
                                  const now = received();
                                  if (now.x === stand.x && now.z === stand.z) throw Error('native tree approach became a same-tile no-op');
                              }
                          }
                          return v.apply(receiver, args);
                      }
                    : v;
            },
        });
        const moved = walk ? await walk(stand.x, stand.z) : (await movementSdk.sendWalk(stand.x, stand.z)).success;
        const remaining = 40 - (original.tick() - began);
        const sentTick = original.sdk.getState()?.tick;
        let last = sentTick;
        let stable = 0;
        const settled = () => {
            const tick = original.sdk.getState()?.tick;
            if (!coherent()) {
                stable = 0;
                last = tick;
                return false;
            }
            if (Number.isSafeInteger(tick) && Number.isSafeInteger(last) && tick! > last!) {
                stable++;
                last = tick;
            }
            return stable >= 2;
        };
        if (!moved || remaining <= 0 || !(await waitUntil(original, () => !safe() || settled(), { timeoutTicks: remaining })) || !safe() || !coherent()) {
            throw Error('native tree cardinal arrival unobserved');
        }
        settlement = { frames: stable, after: sentTick, at: last };
    }
    const fresh = () =>
        original.sdk
            .getState()
            ?.nearbyLocs.some(
                l => l.id === tree.id && l.x === tree.x && l.z === tree.z && l.level === plane && l.optionsWithIndex.some(o => /^chop down$/i.test(o.text)),
            );
    if (!fresh()) throw Error('native tree changed before chop');
    const initialMessages = original.sdk.getState()?.gameMessages ?? [];
    const revision = Math.max(0, ...initialMessages.map(m => m.observationId ?? 0));
    const tick = original.tick();
    let refusal = '';
    const sdk = new Proxy(original.sdk, {
        get(target, key, receiver) {
            const value = Reflect.get(target, key, receiver);
            if (key === 'waitForCondition') {
                return function (predicate: (state: any) => boolean, timeout: number) {
                    let idleTicks = 0;
                    let lastTick = original.sdk.getState()?.tick ?? tick;
                    let lastX = original.sdk.getState()?.player?.worldX;
                    let lastZ = original.sdk.getState()?.player?.worldZ;
                    return value.call(
                        receiver,
                        (state: any) => {
                            if (!safe()) throw Error('native tree original context ended');
                            const message = state.gameMessages?.find(
                                (m: any) =>
                                    m.type === 0 &&
                                    ((m.observationId ?? 0) > revision || m.tick > tick) &&
                                    /I can't reach that!|You need a Woodcutting level of \d+|You do not have an axe which you have the Woodcutting level to use/i.test(m.text),
                            );
                            if (message) {
                                refusal = message.text;
                                throw Error(refusal);
                            }
                            if (predicate(state)) return true;
                            if (state.dialog?.isOpen || state.modalOpen) return true;
                            const curTick = state.tick ?? lastTick;
                            if (curTick > lastTick) {
                                lastTick = curTick;
                                const cur = state.player;
                                const moved = cur && (cur.worldX !== lastX || cur.worldZ !== lastZ);
                                lastX = cur?.worldX;
                                lastZ = cur?.worldZ;
                                if ((cur?.animId ?? -1) !== -1 || moved) idleTicks = 0;
                                else if (++idleTicks >= 6) return true;
                            }
                            return false;
                        },
                        timeout,
                    );
                };
            }
            return typeof value === 'function'
                ? function (...args: unknown[]) {
                      if (typeof key === 'string' && key.startsWith('send') && (!safe() || (key === 'sendInteractLoc' && (!coherent() || !fresh())))) {
                          throw Error('native tree pre-dispatch context changed');
                      }
                      if (key === 'sendInteractLoc') {
                          console.log(
                              'WOOD_TREE_APPROACH ' +
                                  JSON.stringify({
                                      tree: { id: tree.id, x: tree.x, z: tree.z, width, length },
                                      stand,
                                      settlement,
                                      received: received(),
                                      public: {
                                          x: original.sdk.getState()?.player?.worldX,
                                          z: original.sdk.getState()?.player?.worldZ,
                                          level: original.sdk.getState()?.player?.level,
                                      },
                                      tick: original.tick(),
                                  }),
                          );
                      }
                      return value.apply(receiver, args);
                  }
                : value;
        },
    });
    const result = await new BotActions(sdk).chopTree(tree);
    if (refusal) throw Error('native processing tree refusal: ' + refusal);
    if (!safe()) throw Error('native tree context changed during chop');
    return result;
}

export const treeAfterBank = (explicit: string | undefined, normalLogs: number) => explicit ?? (normalLogs < 100 ? 'normal' : 'oak');

const NORTH_NORMAL_TREES = new Set([
    '3078,3307',
    '3081,3308',
    '3082,3304',
    '3083,3306',
    '3084,3298',
    '3086,3296',
    '3087,3307',
    '3089,3301',
    '3089,3310',
    '3090,3305',
    '3093,3301',
    '3096,3310',
]);

export function normalGrove(name = 'south') {
    if (name !== 'south' && name !== 'north') throw Error('unsupported NORMAL_GROVE: ' + name);
    return {
        name,
        spot: name === 'north' ? { x: 3088, z: 3303 } : { x: 3088, z: 3285 },
        contains: (x: number, z: number) =>
            name === 'north' ? NORTH_NORMAL_TREES.has(`${x},${z}`) : x >= 3080 && x <= 3092 && z >= 3272 && z <= 3295,
    };
}

type WoodTree = { x: number; z: number; distance: number; reachable?: boolean; optionsWithIndex: readonly { text: string }[] };

export function woodTreeOrder<T extends WoodTree>(trees: readonly T[], players: readonly { x: number; z: number }[]) {
    const adjacent = (t: T) => players.filter(p => Math.max(Math.abs(p.x - t.x), Math.abs(p.z - t.z)) <= 1).length;
    return trees
        .filter(t => t.reachable !== false && t.optionsWithIndex.some(o => /^chop down$/i.test(o.text)))
        .sort((a, b) => adjacent(a) - adjacent(b) || a.distance - b.distance);
}

const OAK_TILES = new Set(['3081,3291', '3082,3295']);

export function oakGrove(name = 'north') {
    if (name !== 'north' && name !== 'west') throw new Error('unsupported OAK_GROVE: ' + name);
    return {
        name,
        trees: name === 'west' ? new Set(['3070,3253']) : OAK_TILES,
        approach: name === 'west' ? { x: 3070, z: 3253, tol: 3 } : { x: 3088, z: 3285, tol: 3 },
    };
}

export function westOakPathAllowed(from: { x: number; z: number }, corners: readonly { x: number; z: number }[], to = corners.at(-1)) {
    const near = (a: { x: number; z: number } | undefined, x: number, z: number) =>
        !!a && Math.max(Math.abs(a.x - x), Math.abs(a.z - z)) <= 1;
    const access = (near(from, 3092, 3250) && near(to, 3089, 3266)) || (near(from, 3089, 3266) && near(to, 3092, 3250));
    return (
        corners.length > 0 &&
        [from, ...expandPath(from, [...corners])].every(
            p => (p.x <= 3094 || (access && p.x <= 3103 && p.z >= 3250 && p.z <= 3271)) && !(p.x < 3090 && p.z < 3250),
        )
    );
}

const axeShopGates = new WeakMap<object, ShopRetryGate>();

async function walkViaRoute(
    s: Session,
    spot: { x: number; z: number; level?: number },
    stop: () => boolean,
    deps?: GatherExternalDeps,
): Promise<boolean> {
    const tile = { x: spot.x, z: spot.z, level: spot.level ?? 0 };
    return (await defaultWalkTargetPersist(s, tile, 4, deps, t => defaultApproach(s, t, stop, deps))).ok;
}

export const woodStallTicks = (tree: string) => (tree.toLowerCase() === 'magic' ? 700 : 220);

export function woodRequiredLevel(tree: string): number {
    switch (tree.toLowerCase()) {
        case 'oak': return 15;
        case 'willow': return 30;
        case 'maple': return 45;
        case 'yew': return 60;
        case 'magic': return 75;
        default: return 1;
    }
}

export async function reconcileWoodcuttingAxeAtBank(
    s: Session,
    options: {
        bankSpot: { x: number; z: number; level?: number };
        stop: () => boolean;
        allowShop?: boolean;
        refusedWields?: Set<number>;
        walkTo?: (spot: { x: number; z: number; level?: number }) => Promise<boolean>;
        shopGate?: ShopRetryGate;
        deps?: GatherExternalDeps;
    },
): Promise<{ activeId: number | null; worn: boolean; bought?: number }> {
    const openBank = async () => {
        if (!s.sdk.getState()?.bank?.isOpen) {
            await ensureBankOpen(s as any, { targetBank: options.bankSpot, boundsRadius: 4, stop: options.stop });
        }
    };
    const hooks = sessionToolHooks(s, {
        openBank,
        walkTo: options.walkTo ?? (spot => walkViaRoute(s, spot, options.stop, options.deps)),
        waitUntil: (pred, timeoutTicks) => waitUntil(s, pred, { timeoutTicks }),
        stop: options.stop,
    });
    const wornItems = () => s.sdk.getEquipment?.() ?? s.sdk.getState()?.equipment ?? [];
    await openBank();
    if (!(await waitUntil(s, () => options.stop() || !!s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 10 })) || options.stop()) {
        const levels = readSkillLevels(s.sdk);
        const cur = bestWoodcuttingAxe([...s.sdk.getInventory(), ...wornItems().filter(e => e.slot === 3)], levels).current;
        return { activeId: cur?.item.id ?? null, worn: !!cur && wornItems().some(e => e.slot === 3 && e.id === cur.item.id) };
    }

    const bankItems = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items ?? [];
    const levels = readSkillLevels(s.sdk);
    let bought: number | undefined;
    const axeTier = tierBoundaryOf(levels.woodcutting, [1, 6, 21, 31, 41]);
    const shopGate = sessionShopGate(axeShopGates, s, options.shopGate);

    if (options.allowShop && shouldAttemptShopUpgrade(shopGate, axeTier, s.tick?.() ?? 0)) {
        const stock = [...s.sdk.getInventory(), ...wornItems().filter(e => e.slot === 3), ...bankItems];
        const totalCoins = countById(stock, 995);
        const shopPlan = planToolShopUpgrade('woodcutting-axe', stock, totalCoins, levels, {
            allowedShops: ['axeshop'],
            onlyWhenStarterOrMissing: false,
        });
        if (
            shopPlan
            && !options.stop()
            && shouldAttemptShopUpgrade(shopGate, axeTier, s.tick?.() ?? 0, undefined, {
                account: s.name,
                shop: 'axeshop',
                itemId: shopPlan.target.id,
                ticksSaved: 200,
                detourTicks: 120,
            })
        ) {
            const res = await executeShopToolPurchase(hooks, {
                targetId: shopPlan.target.id,
                shop: 'axeshop',
                maxBudget: shopPlan.coinBudgetNeeded,
                returnBankSpot: options.bankSpot,
            });
            recordShopAttempt(shopGate, axeTier, s.tick?.() ?? 0, res.bought);
            if (res.bought) {
                bought = res.id;
                console.log(`WOOD_SHOP_AXE ${JSON.stringify(res)}`);
                await openBank();
                await waitUntil(s, () => options.stop() || !!s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 10 });
                const spareCoins = s.sdk.getInventory().find(i => i.id === 995);
                if (spareCoins && !options.stop()) await depositObserved(s, spareCoins);
            }
        }
    }

    const latestBank = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items ?? [];
    const rec = bestWoodcuttingAxe([...s.sdk.getInventory(), ...wornItems().filter(e => e.slot === 3), ...latestBank], levels).current;
    if (!rec) return { activeId: null, worn: false, bought };

    const res = await reconcileBankTool(hooks, {
        targetId: rec.item.id,
        canWield: rec.canWield,
        toolGroupIds: AXE_IDS,
        refusedWields: options.refusedWields,
    });
    return { activeId: res.activeId, worn: res.worn, bought };
}

export async function runDraynorOak(
    s: Session,
    o: {
        cap: number;
        maximum: number;
        prepare: boolean;
        grove?: string;
        noProgress?: number;
        walk?: (x: number, z: number, tol: number) => Promise<boolean>;
    },
) {
    const grove = oakGrove(o.grove);
    if (!Number.isSafeInteger(o.cap) || o.cap < 1 || !Number.isSafeInteger(o.maximum) || o.maximum < 1 || o.maximum > 25) {
        throw new Error('oak needs CAP>0 and MAX_MAKE1..25');
    }
    const st = () => s.sdk.getState();
    const inv = () => s.sdk.getInventory();
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const xp = () => s.sdk.getSkillXp('Woodcutting') ?? 0;
    const count = (items: readonly { id: number; count: number }[], id: number) =>
        countById(items, id);
    const held = (id: number) => count(inv(), id);
    if (!(await waitUntil(s, () => hp() > 0 && (s.sdk.getSkill('Woodcutting')?.baseLevel ?? 0) >= 15, { timeoutTicks: 15 }))) {
        throw new Error('oak skill readiness failed');
    }
    const p0 = st()?.player;
    const start = s.tick();
    const initialXp = xp();
    const initialHp = hp();
    if (!p0 || p0.level !== 0 || Math.max(Math.abs(p0.worldX - 3092), Math.abs(p0.worldZ - 3243)) > 5) {
        throw new Error('oak PREPARE requires known Draynor bank start');
    }
    let ended = false;
    let died = false;
    let damaged = false;
    let hpMin = initialHp;
    let bankTrips = 0;
    let banked = 0;
    let failure = '';
    let baselineOak = 0;
    let lastProgress = s.tick();
    let walkTicks = 0;
    let plannedPathTiles = 0;
    let observedTileDistance = 0;
    let packStarted: number | undefined;
    let packFillTicks = 0;
    let previous = { x: p0.worldX, z: p0.worldZ, level: p0.level };
    const pathLegs: { from: { x: number; z: number }; to: { x: number; z: number }; tiles: number }[] = [];
    void s.ended.then(() => {
        ended = true;
    });
    const observe = () => {
        const p = st()?.player;
        if (p) {
            if (previous.level === p.level) {
                observedTileDistance += Math.max(Math.abs(p.worldX - previous.x), Math.abs(p.worldZ - previous.z));
            }
            previous = { x: p.worldX, z: p.worldZ, level: p.level };
        }
        hpMin = Math.min(hpMin, hp());
        damaged ||= hp() < initialHp;
        died ||= !!p?.isDead || (p?.lifeId ?? p0.lifeId) !== p0.lifeId || (p?.respawnCount ?? 0) > (p0.respawnCount ?? 0);
    };
    const off = s.onTick(observe);
    const over = () => {
        observe();
        return ended || died || damaged || s.tick() - start >= o.cap;
    };
    const foodIds = [315, 2309, 333, 329];
    const foods = () => foodIds.reduce((n, id) => n + held(id), 0);
    const walk = async (x: number, z: number, tol: number) => {
        const tick = s.tick();
        try {
            if (o.walk) return await o.walk(x, z, tol);
            const deps = await sessionWalker(s);
            const plan = deps.plan;
            deps.plan = (level, from, to) => {
                const corners = plan(level, from, to);
                const tiles = expandPath(from, corners);
                if (grove.name === 'west' && !westOakPathAllowed(from, corners, to)) {
                    console.log('OAK_ROUTE_REFUSED ' + JSON.stringify({ from, to, corners, tiles: tiles.length }));
                    throw new Error(`west oak path refused: unsafe or unknown plan ${from.x},${from.z}->${to.x},${to.z}`);
                }
                plannedPathTiles += tiles.length;
                pathLegs.push({ from, to, tiles: tiles.length });
                return corners;
            };
            return (await walkPath(deps, [{ x, z, tol }], { stop: () => ended || died, maxTicks: 180 })).ok;
        } finally {
            walkTicks += s.tick() - tick;
        }
    };
    const open = async () => {
        if (st()?.bank.isOpen && s.bankObservation?.()) return;
        if (
            !(await openBankBoothDirect(s, {
                bankTile: { x: 3092, z: 3243, level: 0 },
                requireObservation: true,
                timeoutTicks: 20,
                stop: () => ended || died,
            }))
        ) {
            throw new Error('no wood progress: bank readiness unknown');
        }
        bankTrips++;
    };
    let bankSnapshot: { id: number; count: number }[] = [];
    const bankItems = () => {
        const observed = s.bankObservation?.();
        if (observed) bankSnapshot = observed.items.map(i => ({ id: i.id, count: i.count }));
        return bankSnapshot;
    };
    const bankCount = (id: number) => count(bankItems(), id);
    const assets = () => {
        const m = new Map<number, number>();
        for (const i of [...inv(), ...(st()?.equipment ?? []), ...bankItems()]) {
            if (i.id !== OAK_LOGS) m.set(i.id, (m.get(i.id) ?? 0) + i.count);
        }
        return m;
    };
    let original = new Map<number, number>();
    const deposit = async () => {
        await open();
        const item = inv().find(i => i.id === OAK_LOGS);
        if (item) {
            const before = bankCount(OAK_LOGS);
            const n = held(OAK_LOGS);
            if (
                !(await s.bot.depositItem(item, -1)).success ||
                !(await waitUntil(s, () => held(OAK_LOGS) === 0 && bankCount(OAK_LOGS) === before + n, { timeoutTicks: 20 }))
            ) {
                throw new Error('no wood progress: oak deposit unobserved');
            }
        }
        banked = bankCount(OAK_LOGS) - baselineOak;
    };
    try {
        await open();
        baselineOak = bankCount(OAK_LOGS);
        original = assets();
        if (held(OAK_LOGS)) throw new Error('oak needs empty carried output for NEW-log accounting');
        if (o.prepare) {
            const levels = readSkillLevels(s.sdk);
            const eq = (st()?.equipment ?? []).filter(e => e.slot === 3);
            const chosen = bestWoodcuttingAxe([...inv(), ...eq, ...bankItems()], levels).current;
            const axeId = chosen?.item.id;
            const missingAxe = !axeId || (held(axeId) < 1 && !count(eq, axeId));
            const foodNeed = Math.max(0, 2 - foods());
            if (!axeId || (missingAxe && bankCount(axeId) < 1) || foodIds.reduce((n, id) => n + bankCount(id), 0) < foodNeed) {
                throw new Error('oak owned axe/food unavailable');
            }
            if (missingAxe) {
                const item = st()!.bank.items.find(i => i.id === axeId)!;
                if (!(await s.bot.withdrawItem(item, 1, { asNote: false })).success || held(axeId) !== 1) {
                    throw new Error('oak owned axe withdrawal failed');
                }
            }
            for (const id of foodIds) {
                const n = Math.min(Math.max(0, 2 - foods()), bankCount(id));
                if (n) {
                    const item = st()!.bank.items.find(i => i.id === id)!;
                    if (!(await s.bot.withdrawItem(item, n, { asNote: false })).success) {
                        throw new Error('oak owned food withdrawal failed');
                    }
                }
            }
        }
        const activeAxe = bestWoodcuttingAxe([...inv(), ...(st()?.equipment ?? []).filter(e => e.slot === 3)], readSkillLevels(s.sdk)).current;
        if (!activeAxe || foods() < 2) throw new Error('oak needs owned usable axe and2working foods');
        if (inv().length > 3) throw new Error('oak bounded25 needs only axe and2foods held; no unrelated cargo');
        if (!canDirectBank(s)) await s.bot.closeBank();
        for (const [x, z, tol] of [
            [3092, 3250, 1],
            [3089, 3266, 1],
            [grove.approach.x, grove.approach.z, grove.approach.tol],
        ]) {
            if (!(await walk(x!, z!, tol!))) throw new Error('no wood progress: guarded northern entry failed');
        }
        packStarted = lastProgress = s.tick();
        const oakAlive = (locs: readonly NearbyLoc[] | undefined, target: { id: number; x: number; z: number }) =>
            !!(locs ?? []).some(
                l => l.id === target.id && l.x === target.x && l.z === target.z && l.optionsWithIndex.some(op => CHOP_DOWN_OP_RE.test(op.text)),
            );
        const dismissOakModal = async () => {
            await s.direct({ type: 'closeModal', reason: 'SDK' });
            if (st()?.dialog?.isOpen || st()?.modalOpen) {
                await waitUntil(s, cur => over() || (!cur?.dialog?.isOpen && !cur?.modalOpen), { timeoutTicks: 2 });
            }
        };
        let activeTree: { id: number; x: number; z: number } | undefined;
        while (held(OAK_LOGS) < o.maximum && !over()) {
            if (s.tick() - lastProgress >= (o.noProgress ?? 180)) throw new Error('no wood progress: bounded oak output wait');
            const stNow = st();
            if (stNow?.dialog?.isOpen && !stNow?.modalOpen) activeTree = undefined;
            const locs = stNow?.nearbyLocs;
            const autoChainable = typeof stNow?.player?.animId === 'number';
            const sameActive =
                autoChainable && activeTree
                    ? locs?.find(
                          l =>
                              l.id === activeTree!.id
                              && l.x === activeTree!.x
                              && l.z === activeTree!.z
                              && l.optionsWithIndex.some(op => CHOP_DOWN_OP_RE.test(op.text)),
                      )
                    : undefined;
            let tree: NonNullable<typeof locs>[number] | undefined = sameActive;
            if (!tree && locs) {
                activeTree = undefined;
                for (let i = 0; i < locs.length; i++) {
                    const l = locs[i]!;
                    if (
                        l.id === 1281
                        && grove.trees.has(`${l.x},${l.z}`)
                        && l.optionsWithIndex.some(op => CHOP_DOWN_OP_RE.test(op.text))
                        && (!tree || l.distance < tree.distance)
                    ) {
                        tree = l;
                    }
                }
            }
            if (!tree) {
                activeTree = undefined;
                await waitTicks(s, 1);
                continue;
            }
            const before = held(OAK_LOGS);
            const beforeXp = xp();
            const op = tree.optionsWithIndex.find(x => CHOP_DOWN_OP_RE.test(x.text))!;
            if (stNow?.modalOpen) {
                activeTree = undefined;
                await dismissOakModal();
                if (st()?.modalOpen) continue;
            }
            const hadDialog = !!st()?.dialog?.isOpen;
            if (!sameActive) {
                await s.sdk.sendInteractLoc(tree.x, tree.z, tree.id, op.opIndex);
                if (autoChainable) activeTree = { id: tree.id, x: tree.x, z: tree.z };
            }
            let idleStreak = 0;
            const waitStart = s.tick();
            let lastTick = waitStart;
            let prevX = st()?.player?.worldX;
            let prevZ = st()?.player?.worldZ;
            await waitUntil(
                s,
                cur => {
                    const freshDialog = !!cur?.dialog?.isOpen && (!hadDialog || s.tick() > waitStart);
                    if (over() || (held(OAK_LOGS) > before && xp() > beforeXp) || freshDialog || !!cur?.modalOpen) return true;
                    if (!oakAlive(cur?.nearbyLocs, tree!)) {
                        activeTree = undefined;
                        return true;
                    }
                    if (autoChainable) {
                        const tNow = s.tick();
                        if (tNow > lastTick) {
                            lastTick = tNow;
                            const cp = cur?.player;
                            const moved = !!cp && (cp.worldX !== prevX || cp.worldZ !== prevZ);
                            prevX = cp?.worldX;
                            prevZ = cp?.worldZ;
                            if ((cp?.animId ?? -1) !== -1 || moved) {
                                idleStreak = 0;
                            } else if (++idleStreak >= 6) {
                                activeTree = undefined;
                                return true;
                            }
                        }
                    }
                    return false;
                },
                { timeoutTicks: autoChainable ? 24 : 8 },
            );
            if (held(OAK_LOGS) > before && xp() > beforeXp) {
                lastProgress = s.tick();
                if (!oakAlive(st()?.nearbyLocs, tree) || st()?.dialog?.isOpen || st()?.modalOpen) activeTree = undefined;
            } else if (st()?.modalOpen) {
                await dismissOakModal();
                activeTree = undefined;
            } else if (st()?.dialog?.isOpen) {
                activeTree = undefined;
            } else if (!oakAlive(st()?.nearbyLocs, tree)) {
                activeTree = undefined;
            } else {
                activeTree = undefined;
                await waitTicks(s, 1);
            }
        }
    } catch (e) {
        failure = `no wood progress: ${String(e)}`;
    } finally {
        if (packStarted !== undefined) packFillTicks = s.tick() - packStarted;
        if (!ended && !died) {
            try {
                for (const [x, z, tol] of [
                    [3089, 3266, 1],
                    [3092, 3250, 1],
                    [3092, 3243, 2],
                ]) {
                    if (!(await walk(x!, z!, tol!))) throw new Error('oak final bank route failed');
                }
                await deposit();
                await s.bot.closeBank();
            } catch (e) {
                failure = [failure, String(e)].filter(Boolean).join('; ');
            }
        }
        off();
    }
    const final = assets();
    const preserved = original.size > 0 && original.size === final.size && [...original].every(([id, n]) => final.get(id) === n);
    const targetMet = banked === o.maximum && held(OAK_LOGS) === 0;
    console.log(
        'OAK_ROUTE ' +
            JSON.stringify({
                grove: grove.name,
                plannedPathTiles: o.walk ? null : plannedPathTiles,
                pathLegs,
                observedTileDistance,
                walkTicks,
                packFillTicks,
                banked,
            }),
    );
    return {
        ok: !failure && !ended && !died && !damaged && targetMet && preserved,
        tree: 'oak',
        grove: grove.name,
        banked,
        newLogs: banked + held(OAK_LOGS),
        xpGain: xp() - initialXp,
        bankTrips,
        walkTicks,
        packFillTicks,
        plannedPathTiles: o.walk ? null : plannedPathTiles,
        observedTileDistance,
        hpMin,
        died,
        damaged,
        preserved,
        targetMet,
        ticks: s.tick() - start,
        failure:
            failure ||
            (damaged
                ? 'no wood progress: route HP loss'
                : !preserved
                  ? 'no wood progress: kit conservation mismatch'
                  : !targetMet
                    ? 'no wood progress: oak target unmet'
                    : '-'),
    };
}

export async function runYewsGather(s: Session, cfg: NormalizedGatherConfig, stop: () => boolean): Promise<GatherOutcome> {
    const region = cfg.region ?? resolveSetting(cfg, 'REGION');
    const local = region === 'lumbridge';
    const draynor = region === 'draynor';
    const normalGroveArg = resolveSetting(cfg, 'NORMAL_GROVE');
    const woodGroveArg = resolveSetting(cfg, 'WOOD_GROVE');
    const explicitTree = cfg.spot ?? resolveSetting(cfg, 'TREE');
    const prepareArg = resolveSetting(cfg, 'PREPARE');
    const maxMakeArg = resolveSetting(cfg, 'MAX_MAKE');
    const oakGroveArg = resolveSetting(cfg, 'OAK_GROVE');
    const cap = cfg.target?.capTicks ?? Number(cfg.args[0] ?? resolveSetting(cfg, 'CAP') ?? 15000);
    const bankAt = Number(cfg.args[1] ?? resolveSetting(cfg, 'BANK_AT') ?? 27);
    const maxTrips = cfg.target?.trips ?? Number(resolveSetting(cfg, 'MAX_TRIPS') ?? Infinity);

    const grove = draynor ? normalGrove(normalGroveArg) : undefined;
    let spot = local ? { x: 3226, z: 3237 } : draynor ? grove!.spot : { x: 2712, z: 3462 };
    let bankTile: { x: number; z: number; level?: number } = local || draynor ? { x: 3092, z: 3243 } : { x: 2727, z: 3492 };
    let treeKind = explicitTree ?? (draynor ? 'normal' : 'yew');
    if (woodGroveArg !== undefined) {
        const groveOk = woodGroveArg === 'native-processing' || (woodGroveArg === 'seers-magic' && treeKind === 'magic');
        if (!groveOk || local || draynor) throw Error('invalid WOOD_GROVE');
        spot = seersProcessingGrove(treeKind);
    }
    if (normalGroveArg && (!draynor || treeKind !== 'normal')) throw Error('NORMAL_GROVE requires Draynor normal trees');
    const logRe = draynor && !explicitTree ? /^(logs|oak logs)$/i : treeKind === 'normal' ? /^logs$/i : new RegExp(`^${treeKind} logs$`, 'i');
    let treeRe = treeKind === 'normal' ? /^tree$/i : new RegExp(`^${treeKind}`, 'i');
    if (draynor && treeKind === 'oak') oakGrove(oakGroveArg);
    const reqWcLevel = woodRequiredLevel(treeKind);
    const wcSkill = s.sdk.getSkill('Woodcutting');
    const currentWcLevel = wcSkill?.level ?? wcSkill?.baseLevel;
    if (reqWcLevel > 1 && typeof currentWcLevel === 'number' && currentWcLevel > 0 && currentWcLevel < reqWcLevel) {
        const detail = `no wood progress: ${treeKind} requires Woodcutting ${reqWcLevel} (have ${currentWcLevel})`;
        return {
            ok: false,
            kind: 'refused',
            detail,
            delta: { elapsedTicks: 0 },
            recoverable: false,
            resultLine: detail,
        };
    }
    if (grove?.name === 'north' && (s.sdk.getState()?.player?.combatLevel ?? 0) < 13) {
        return {
            ok: false,
            kind: 'refused',
            detail: 'no wood progress: northern grove requires combat13',
            delta: { elapsedTicks: 0 },
            recoverable: false,
            resultLine: 'no wood progress: northern grove requires combat13',
        };
    }

    if (draynor && treeKind === 'oak' && (prepareArg === '1' || maxMakeArg)) {
        const r = await runDraynorOak(s, {
            cap,
            maximum: Number(maxMakeArg ?? 25),
            prepare: prepareArg === '1',
            grove: oakGroveArg,
        });
        const line = `mode=draynor-oak ${Object.entries(r)
            .map(([k, v]) => `${k}=${v}`)
            .join(' ')}`;
        return {
            ok: r.ok,
            kind: r.ok ? 'completed' : r.died ? 'died' : 'failed',
            detail: line,
            delta: { items: { [OAK_LOGS]: r.banked }, xp: { Woodcutting: r.xpGain }, elapsedTicks: r.ticks },
            recoverable: !r.ok,
            summary: r,
            resultLine: line,
        };
    }

    const pos = () => s.sdk.getState()?.player;
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const heldLogs = () => countItems(s, logRe);
    const freeSpace = () => 28 - (s.sdk.getState()?.inventory?.length ?? 0);
    // A trip to the camped grove asks for a number of logs. A short trip keeps them in the pack through its logged-out
    // wait, so the next login cuts only the rest.
    const wanted = woodGroveArg === 'seers-magic' && Number.isFinite(maxTrips) ? bankAt * maxTrips : null;
    const missing = () => (wanted === null ? 0 : wanted - banked - heldLogs());
    const t0 = s.tick();
    const xp0 = s.sdk.getSkillXp('Woodcutting') ?? 0;
    const used = () => s.tick() - t0;
    let ended = false;
    let groveWatch = respawnWatch();
    let groveAsk: string | null = null;
    // A practice run names the other players at each grove (GROVE_CROWD=<Seers>,<east>,<middle>,<west>): its world has no feed.
    const crowdArg = resolveSetting(cfg, 'GROVE_CROWD')?.split(',').map(Number);
    if (crowdArg && (crowdArg.length !== MAGIC_SITES.length || crowdArg.some(n => !Number.isInteger(n) || n < 0))) throw Error(`GROVE_CROWD takes ${MAGIC_SITES.length} counts`);
    const liveGrove = woodGroveArg === 'seers-magic' && isLiveWorld(accountServer(s.name));
    // A practice world with the live crowd has the stumps of the live grove, so the account waits logged out there too.
    const camped = liveGrove || (woodGroveArg === 'seers-magic' && (!!crowdArg || process.env.SIM_LIVE_CROWD === '1'));
    let died = false;
    const life = pos()?.lifeId;
    const respawns = pos()?.respawnCount ?? 0;
    void s.ended.then(() => {
        ended = true;
    });
    const over = () => stop() || used() >= cap || ended || died;

    const hp0 = hp();
    let hpMin = hp0;
    const off = s.onTick(() => {
        if (hp0 > 0) hpMin = Math.min(hpMin, hp());
        const p = pos();
        if (p?.isDead || (p?.respawnCount ?? 0) > respawns || (life !== undefined && (p?.lifeId ?? life) !== life)) died = true;
    });

    const retryAfter = new Map<string, number>();
    let progressTick = s.tick();
    let chops = 0;
    let banked = 0;
    let bankTrips = 0;
    let walkTicks = 0;
    const counters = () => `chops=${chops} banked=${banked} held=${heldLogs()} bankTrips=${bankTrips} walkTicks=${walkTicks} hpMin=${hpMin}`;

    const directBank = canDirectBank(s);
    const walk = async (x: number, z: number, tol = 2, earlyStop?: () => boolean, level = 0): Promise<boolean> => {
        const a = s.tick();
        const p0 = pos();
        if (p0 && !local && !draynor && (p0.level !== level || Math.max(Math.abs(p0.worldX - x), Math.abs(p0.worldZ - z)) > 40)) {
            const routed = await goTo(s, await getWorld(), { x, z, level }, accountOf(s), { legTimeoutTicks: 120, ...(camped ? { noSpells: true } : {}) });
            walkTicks += s.tick() - a;
            if (!routed.ok) {
                const detail = routed.detail ?? 'unreachable';
                console.log(`WALK fail ${detail} ticks=${routed.ticks}`);
                if (/walk danger|no route|no path|route-service timeout/i.test(detail)) throw Error(detail);
                return false;
            }
            const p = pos();
            const arrived = !!p && p.level === level && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= tol + 2;
            if (arrived) progressTick = s.tick();
            return arrived;
        }
        for (let i = 0; i < 3 && !over(); i++) {
            if (earlyStop?.()) {
                walkTicks += s.tick() - a;
                progressTick = s.tick();
                return true;
            }
            const p = pos();
            if (p && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= tol) break;
            const r = await walkPath(await sessionWalker(s), [{ x, z, tol }], { stop: () => over() || !!earlyStop?.() });
            if (earlyStop?.()) {
                walkTicks += s.tick() - a;
                progressTick = s.tick();
                return true;
            }
            if (!r.ok) {
                console.log(`WALK fail ${r.detail} ticks=${r.ticks}`);
                if (/walk danger|no path|no route/i.test(r.detail ?? '')) throw Error(r.detail!);
                await waitTicks(s, 1);
            }
        }
        walkTicks += s.tick() - a;
        const p = pos();
        const arrived = !!p && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= tol;
        if (arrived) progressTick = s.tick();
        return arrived;
    };

    const refusedWields = new Set<number>();
    let toolLevels = readSkillLevels(s.sdk);
    const knifeEnabled = resolveSetting(cfg, 'WC_KNIFE') !== '0';
    const activeAxe = () =>
        bestWoodcuttingAxe(
            [...s.sdk.getInventory(), ...(s.sdk.getEquipment?.() ?? s.sdk.getState()?.equipment ?? []).filter(e => e.slot === 3)],
            readSkillLevels(s.sdk),
        ).current;
    const isBestAxeSettled = () => {
        const cur = activeAxe();
        if (!cur || cur.item.id !== 1359) return false;
        const eq = s.sdk.getEquipment?.() ?? s.sdk.getState()?.equipment ?? [];
        const worn = eq.some(e => e.slot === 3 && e.id === 1359);
        const extraPackAxes = s.sdk.getInventory().some(i => AXE_ID_SET.has(i.id) && (worn || i.id !== 1359));
        return (worn || !cur.canWield) && !extraPackAxes;
    };
    const hasVisibleSeersTree = () => {
        if (local || draynor || woodGroveArg === 'native-processing' || typeof s.sdk.sendInteractLoc !== 'function') return false;
        const p = pos();
        if (!p || p.level !== 0 || p.worldZ > 3476) return false;
        return (s.sdk.getState()?.nearbyLocs ?? []).some(
            l =>
                treeRe.test(l.name)
                && l.reachable !== false
                && l.optionsWithIndex.some(o => CHOP_DOWN_OP_RE.test(o.text))
                && (retryAfter.get(`${l.x},${l.z}`) ?? 0) <= s.tick()
                && Math.max(Math.abs(l.x - p.worldX), Math.abs(l.z - p.worldZ)) <= 14,
        );
    };
    const hasVisibleBankBooth = () => {
        if (local || draynor || typeof s.sdk.sendInteractLoc !== 'function') return false;
        const p = pos();
        if (!p || p.level !== 0 || p.worldZ < 3484) return false;
        return (s.sdk.getState()?.nearbyLocs ?? []).some(
            l =>
                /^bank (booth|chest)$/i.test(l.name)
                && l.reachable !== false
                && pickWoodcutBankOption(l) !== undefined
                && Math.max(Math.abs(l.x - p.worldX), Math.abs(l.z - p.worldZ)) <= 10
                && Math.max(Math.abs(l.x - bankTile.x), Math.abs(l.z - bankTile.z)) <= 10,
        );
    };
    const bank = async (forceToolCheck = false) => {
        const n = heldLogs();
        if (n === 0 && freeSpace() > 0 && !forceToolCheck) return;
        if ((local || draynor) && (pos()?.worldX ?? 0) > 3150) {
            for (const [x, z] of [
                [3226, 3256],
                [3180, 3258],
                [3140, 3270],
                [3100, 3270],
                [3089, 3266],
                [3092, 3250],
            ]) {
                await walk(x!, z!, 2);
            }
        }
        if (draynor) await walk(3092, 3250, 1);
        const boothEarly = !local && !draynor ? hasVisibleBankBooth : undefined;
        if (!(await walk(bankTile.x, bankTile.z, 2, boothEarly, bankTile.level)) && !over()) {
            throw new Error(`woodcutting bank route to ${bankTile.x},${bankTile.z} failed`);
        }
        const bankStop = () => ended || died;
        let opened = await openBankBoothDirect(s, {
            bankTile,
            timeoutTicks: 18,
            stop: bankStop,
            fallback: !boothEarly,
        });
        if (!opened && boothEarly && !bankStop()) {
            if (await walk(bankTile.x, bankTile.z, 2, undefined, bankTile.level)) {
                opened = await openBankBoothDirect(s, { bankTile, timeoutTicks: 18, stop: bankStop, fallback: true });
            }
        }
        if (!opened) {
            console.log('WARN openBank failed');
            await waitTicks(s, 1);
            return;
        }
        if (s.sdk.getInventory().filter(i => WC_BANK_FOOD_RE.test(i.name)).length < 3) {
            const bankItems = s.sdk.getState()?.bank?.items ?? [];
            for (const food of [/^salmon$/i, /^trout$/i, /^cooked chicken$/i]) {
                const foodRow = bankItems.find(i => food.test(i.name) && i.count > 0);
                if (foodRow) {
                    if (directBank) {
                        await withdrawBatchFast(s, [{ id: foodRow.id, amount: Math.min(5, foodRow.count) }], fastBankWaitUntil(s), {
                            timeoutTicks: 8,
                            asNote: false,
                        });
                    } else {
                        await s.bot.withdrawItem(food, 5);
                    }
                    break;
                }
            }
        }
        if (directBank) {
            const curInv = s.sdk.getInventory();
            const knifeKeepLog = resolveSetting(cfg, 'WC_KNIFE') !== '0' ? protectedLogSlot(curInv, true) : undefined;
            const depIds: number[] = [];
            const seen = new Set<number>();
            for (const item of curInv) {
                if (seen.has(item.id)) continue;
                const isTargetLog = logRe.test(item.name);
                const isKeptKnife = !isTargetLog && knifeKeepLog !== undefined && (item.id === KNIFE || item.slot === knifeKeepLog);
                if (isTargetLog || (!isKeptKnife && !WC_KEEP_ITEM_RE.test(item.name))) {
                    seen.add(item.id);
                    depIds.push(item.id);
                }
            }
            if (depIds.length > 0) {
                const res = await depositBatchFast(
                    s,
                    depIds.map(id => ({ id, amount: -1 })),
                    fastBankWaitUntil(s),
                    { timeoutTicks: 8 },
                );
                if (!res.ok && heldLogs() > 0) await s.bot.depositItem(logRe, -1);
            }
        } else {
            await s.bot.depositItem(logRe, -1);
            const invAfterDeposit = s.sdk.getInventory();
            const knifeKeepLog = resolveSetting(cfg, 'WC_KNIFE') !== '0' ? protectedLogSlot(invAfterDeposit, true) : undefined;
            for (const item of invAfterDeposit) {
                if (knifeKeepLog !== undefined && (item.id === KNIFE || item.slot === knifeKeepLog)) continue;
                if (!WC_KEEP_ITEM_RE.test(item.name)) {
                    await s.bot.depositItem(item.name, -1);
                }
            }
        }
        const after = heldLogs();
        banked += n - after;
        if (!forceToolCheck || n > 0) bankTrips++;
        if (!over()) await bankCargo(s, [logRe], 0, { stopped: over });
        if (!over() && !isBestAxeSettled()) {
            const axeWalk = async (target: { x: number; z: number; level?: number }) => {
                if ((local || draynor) && target.x === 3231 && target.z === 3203) {
                    for (const [x, z] of [
                        [3092, 3250],
                        [3089, 3266],
                        [3100, 3270],
                        [3140, 3270],
                        [3180, 3258],
                        [3220, 3256],
                    ]) {
                        if (!(await walk(x!, z!, 2))) return false;
                    }
                    return walk(target.x, target.z, 2);
                }
                if ((local || draynor) && target.x === bankTile.x && target.z === bankTile.z) {
                    for (const [x, z] of [
                        [3220, 3256],
                        [3180, 3258],
                        [3140, 3270],
                        [3100, 3270],
                        [3089, 3266],
                        [3092, 3250],
                    ]) {
                        if (!(await walk(x!, z!, 2))) return false;
                    }
                    return walk(bankTile.x, bankTile.z, 2);
                }
                return walkViaRoute(s, target, over, cfg.deps);
            };
            await reconcileWoodcuttingAxeAtBank(s, {
                bankSpot: bankTile,
                stop: over,
                allowShop: local || draynor,
                refusedWields,
                walkTo: axeWalk,
                deps: cfg.deps,
            });
        }
        if (knifeEnabled && woodGroveArg !== 'native-processing' && (directBank || typeof s.bot?.withdrawItem === 'function') && !over()) {
            const ensureBankOpen = async () => {
                if (!s.sdk.getState()?.bank?.isOpen) {
                    await openBankBoothDirect(s, { bankTile, timeoutTicks: 8, stop: over });
                }
                return !!s.sdk.getState()?.bank?.isOpen;
            };
            const curInv = s.sdk.getInventory();
            const bankList = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items ?? [];
            const needKnife = !curInv.some(i => i.id === KNIFE) && freeSpace() > 2;
            const knifeAvail = needKnife ? bankList.find(i => i.id === KNIFE && i.count > 0) : undefined;
            const willHaveKnife = curInv.some(i => i.id === KNIFE) || !!knifeAvail;
            const needLog = willHaveKnife && !curInv.some(i => i.id === NORMAL_LOGS) && freeSpace() > (knifeAvail ? 2 : 1);
            const logAvail = needLog ? bankList.find(i => i.id === NORMAL_LOGS && i.count > 0) : undefined;
            if ((knifeAvail || logAvail) && (await ensureBankOpen())) {
                if (directBank) {
                    const reqs: { id: number; amount: number }[] = [];
                    if (knifeAvail) reqs.push({ id: KNIFE, amount: 1 });
                    if (logAvail) reqs.push({ id: NORMAL_LOGS, amount: 1 });
                    await withdrawBatchFast(s, reqs, fastBankWaitUntil(s), { timeoutTicks: 6, asNote: false });
                } else {
                    if (knifeAvail) {
                        const knifeBank = s.sdk.getState()?.bank?.items.find(i => i.id === KNIFE && i.count > 0);
                        await s.bot.withdrawItem(knifeBank ?? KNIFE, 1, { asNote: false });
                        await waitUntil(s, () => over() || s.sdk.getInventory().some(i => i.id === KNIFE), { timeoutTicks: 4 });
                    }
                    if (logAvail && s.sdk.getInventory().some(i => i.id === KNIFE)) {
                        const logBank = s.sdk.getState()?.bank?.items.find(i => i.id === NORMAL_LOGS && i.count > 0);
                        await s.bot.withdrawItem(logBank ?? NORMAL_LOGS, 1, { asNote: false });
                        await waitUntil(s, () => over() || s.sdk.getInventory().some(i => i.id === NORMAL_LOGS), { timeoutTicks: 4 });
                    }
                }
            }
        }
        if (draynor) {
            const logs = s.sdk.getState()?.bank?.items.find(i => /^logs$/i.test(i.name))?.count ?? 0;
            treeKind = treeAfterBank(explicitTree, logs);
            treeRe = treeKind === 'normal' ? /^tree$/i : new RegExp(`^${treeKind}`, 'i');
            spot = grove!.spot;
        }
        // Walk-closed bank: MoveClickHandler closes the bank modal on tick 1 of walking back to the trees.
        if (!directBank || over() || bankTrips >= maxTrips) {
            await s.bot.closeInterface();
        }
        console.log(`MILESTONE bank t=${used()} banked=${banked} totalChops=${chops}`);
    };

    try {
        console.log(`START yew logger ${s.name} at=${pos()?.worldX},${pos()?.worldZ}`);
        if ((local || draynor) && (pos()?.worldX ?? 0) > 3150) {
            await s.direct({ type: 'clickComponent', componentId: 153, reason: 'SDK' });
            await s.direct({ type: 'walkTo', x: 3220, z: 3256, running: true, reason: 'SDK' });
            await walk(3220, 3256, 2);
            for (const [x, z] of [
                [3180, 3258],
                [3140, 3270],
                [3100, 3270],
                [3089, 3266],
                [3092, 3250],
            ]) {
                await walk(x!, z!, 2);
            }
            await bank(true);
        } else if (
            !activeAxe() ||
            (activeAxe()!.item.id === 1351 && (local || draynor)) ||
            Math.max(Math.abs((pos()?.worldX ?? 0) - bankTile.x), Math.abs((pos()?.worldZ ?? 0) - bankTile.z)) <= 6
        ) {
            await bank(true);
        }

        let groveTrees = SEERS_MAGIC_TREES, visitLogs = 0;
        const toGrove = (site: MagicSite) => {
            const grove = MAGIC_GROVES[site];
            [spot, bankTile, groveTrees, groveWatch, visitLogs] = [grove.spot, grove.bank, grove.trees, respawnWatch(), banked + heldLogs()];
        };
        let visits = camped ? groveVisits.get(s.name) : undefined;
        if (camped && !visits) {
            const read = async () => {
                const rows = await readWorldRoster(3_000);
                if (!rows.length) throw Error('the world feed names no player');
                return rows;
            };
            const counted = crowdArg ? Object.fromEntries(MAGIC_SITES.map((site, i) => [site, crowdArg[i]!])) as Record<MagicSite, number> : null;
            const crowd = counted ?? (missing() < GROVE_MOVE_LOGS ? null : await siteCrowd(MAGIC_BOXES, s.name, accountServer(s.name), read)) ?? TYPICAL_CROWD;
            const p = pos(), near = !!p && Math.abs(p.worldX - 2432) <= 80 && Math.abs(p.worldZ - 3410) <= 90;
            visits = { site: missing() < GROVE_MOVE_LOGS ? 'seers' : pickMagicGrove({ logs: missing(), crowd, near }), empty: 0, tried: new Set(), crowd };
            groveVisits.set(s.name, visits);
            console.log(`GROVE ${JSON.stringify({ site: visits.site, logs: missing(), crowd })}`);
        }
        if (visits) toGrove(visits.site);

        const dismissModal = async () => {
            // LiteClient.closeBotModal writes CLOSE_MODAL without clearing local dialog/modal flags until the next server tick.
            // Wait for the state update so the loop yields to the event loop instead of spinning on microtasks.
            await s.direct({ type: 'closeModal', reason: 'SDK' });
            if (s.sdk.getState()?.dialog?.isOpen || s.sdk.getState()?.modalOpen) {
                await waitUntil(s, st => over() || (!st?.dialog?.isOpen && !st?.modalOpen), { timeoutTicks: 2 });
            }
        };

        let activeTree: { id: number; x: number; z: number } | undefined;
        // The players online scale the respawn. The read runs beside the walk to the grove.
        let players = LIVE_PLAYERS_GUESS;
        if (liveGrove) void readWorldRoster().then(rows => { if (rows.length > 0) players = rows.length; }, () => {});
        const dropMode = resolveSetting(cfg, 'WC_DROP') === '1';
        const buryEnabled = resolveSetting(cfg, 'WC_BURY') !== '0';
        let lastWcLevel = s.sdk.getSkill('Woodcutting')?.baseLevel ?? 0;
        let lastKnifeTreeKey = '';
        let droppedLogs = 0;
        while (!over() && (wanted === null ? bankTrips < maxTrips : banked < wanted)) {
            const curLevels = readSkillLevels(s.sdk);
            if (crossedTierBoundary(toolLevels, curLevels, ['attack', 'woodcutting'], 'woodcutting-axe')) {
                toolLevels = curLevels;
                if (!isBestAxeSettled()) {
                    activeTree = undefined;
                    await bank(true);
                    continue;
                }
            }
            const actual = banked + droppedLogs + heldLogs();
            if (actual > chops) progressTick = s.tick();
            chops = actual;
            const stallTicks = woodStallTicks(treeKind);
            if (s.tick() - progressTick > stallTicks) throw new Error(`no wood progress for ${stallTicks} ticks`);
            const invForKnife = s.sdk.getInventory() ?? [];
            const canDropLogs = dropMode && knifeEnabled && hasKnifeAndLogs(invForKnife) && typeof s.direct === 'function';
            if (heldLogs() >= bankAt || freeSpace() === 0 || (wanted !== null && missing() <= 0)) {
                activeTree = undefined;
                if (canDropLogs) {
                    const dropSlots = droppableSlotsWithProtectedLog(invForKnife, i => logRe.test(i.name), true);
                    if (dropSlots.length > 0) {
                        droppedLogs += await dropSlotsBurst(a => s.direct(a), dropSlots, {
                            step: () => waitTicks(s, 1),
                            isStopped: over,
                        });
                        continue;
                    }
                }
                await bank();
                continue;
            }

            const p = pos();
            if (!p) {
                activeTree = undefined;
                await waitTicks(s, 1);
                continue;
            }
            if (hp() < 7) {
                activeTree = undefined;
                const food = s.sdk.getInventory().find(i => /^(shrimps|bread|trout|salmon|lobster|cooked chicken)$/i.test(i.name));
                if (food) await s.bot.eatFood(food.name);
                else if (hp() < 4) {
                    await s.direct({ type: 'walkTo', x: 3088, z: 3285, running: true, reason: 'SDK' });
                    await walk(3088, 3285, 2);
                    throw new Error('low HP: no food; escaped to northern trees');
                }
            }

            if (!hasVisibleSeersTree() && Math.max(Math.abs(p.worldX - spot.x), Math.abs(p.worldZ - spot.z)) > 12) {
                activeTree = undefined;
                if (local) {
                    for (const [x, z] of [
                        [3092, 3250],
                        [3089, 3266],
                        [3100, 3270],
                        [3140, 3270],
                        [3180, 3258],
                        [3226, 3256],
                    ]) {
                        await walk(x!, z!, 2);
                    }
                }
                if (draynor) await walk(3092, 3250, 1);
                const treeEarly = !local && !draynor && woodGroveArg !== 'native-processing' ? hasVisibleSeersTree : undefined;
                if (!(await walk(spot.x, spot.z, 4, treeEarly)) && !over()) {
                    throw new Error(`woodcutting route to ${spot.x},${spot.z} failed`);
                }
                continue;
            }

            const before = heldLogs();
            const stNow = s.sdk.getState();
            // Viewport modals need closeModal; chatbox level-up dialogs (dialog.isOpen && !modalOpen) are cleared synchronously
            // by OPLOC1 / OPHELDU (clearPendingAction), so clearing activeTree re-clicks without a closeModal tick.
            const hadModal = !!stNow?.modalOpen;
            if (stNow?.modalOpen) {
                activeTree = undefined;
                await dismissModal();
                if (s.sdk.getState()?.modalOpen) continue;
            } else if (stNow?.dialog?.isOpen) {
                activeTree = undefined;
            }
            const nearbyLocs = s.sdk.getState()?.nearbyLocs ?? [];
            const sameActive =
                activeTree
                && nearbyLocs.find(
                    l =>
                        l.id === activeTree!.id
                        && l.x === activeTree!.x
                        && l.z === activeTree!.z
                        && l.optionsWithIndex.some(o => CHOP_DOWN_OP_RE.test(o.text)),
                );
            const matching = sameActive
                ? [sameActive]
                : nearbyLocs.filter(
                      l =>
                          treeRe.test(l.name) &&
                          (!local || (l.x >= 3214 && l.x <= 3239 && l.z >= 3226 && l.z <= 3250)) &&
                          (!draynor || grove!.contains(l.x, l.z)) &&
                          (retryAfter.get(`${l.x},${l.z}`) ?? 0) <= s.tick(),
                  );
            if (matching.length > 1) matching.sort((a, b) => a.distance - b.distance);
            const tree = sameActive ?? woodTreeOrder(matching, s.sdk.getState()?.nearbyPlayers ?? [])[0];
            const allStumps = camped && observeMagicGrove(nearbyLocs, groveWatch, s.tick(), groveTrees);
            if (!tree) {
                activeTree = undefined;
                groveAsk = allStumps ? magicGroveWait(groveWatch, players, s.tick(), groveTrees.length) : null;
                if (groveAsk && visits && endGroveVisit(visits, banked + heldLogs() - visitLogs, missing())) {
                    console.log(`GROVE_NEXT ${JSON.stringify({ site: visits.site, logs: missing(), tick: used() })}`);
                    toGrove(visits.site);
                    progressTick = s.tick();
                    groveAsk = null;
                    continue;
                }
                if (groveAsk) break;
                await waitTicks(s, 1);
                continue;
            }
            const invCur = s.sdk.getInventory() ?? [];
            const useKnifeReset =
                knifeEnabled &&
                woodGroveArg !== 'native-processing' &&
                typeof s.direct === 'function' &&
                hasKnifeAndLogs(invCur) &&
                !!knifeCut(invCur, componentId('skill_multi3:make1_a'));
            if (useKnifeReset) {
                const option = tree.optionsWithIndex.find(o => CHOP_DOWN_OP_RE.test(o.text) || CHOP_OP_RE.test(o.text));
                if (!option) {
                    activeTree = undefined;
                    retryAfter.set(`${tree.x},${tree.z}`, s.tick() + 15);
                    await waitTicks(s, 1);
                    continue;
                }
                const treeKey = `${tree.id}@${tree.x},${tree.z}`;
                const beside = isBesideTreeLoc(p.worldX, p.worldZ, tree, s.client as { locTypeOf?: (id: number) => { width?: number; length?: number } } | undefined);
                if (!beside) {
                    lastKnifeTreeKey = '';
                    activeTree = undefined;
                    if (typeof s.sdk.sendInteractLoc === 'function') {
                        const sent = await s.sdk.sendInteractLoc(tree.x, tree.z, tree.id, option.opIndex);
                        if (!sent.success) {
                            retryAfter.set(`${tree.x},${tree.z}`, s.tick() + 15);
                            await waitTicks(s, 1);
                            continue;
                        }
                        await waitUntil(
                            s,
                            st => {
                                if (over()) return true;
                                const cur = st?.player;
                                if (cur && isBesideTreeLoc(cur.worldX, cur.worldZ, tree, s.client as { locTypeOf?: (id: number) => { width?: number; length?: number } } | undefined)) return true;
                                return !(st?.nearbyLocs ?? []).some((l: any) => l.id === tree.id && l.x === tree.x && l.z === tree.z);
                            },
                            { timeoutTicks: 15 },
                        );
                    } else {
                        await s.direct({ type: 'walkTo', x: tree.x, z: tree.z, running: true, reason: 'SDK' });
                        await waitTicks(s, 1);
                    }
                    continue;
                }
                const moved = treeKey !== lastKnifeTreeKey;
                lastKnifeTreeKey = treeKey;
                const curWcLv = s.sdk.getSkill('Woodcutting')?.baseLevel ?? 0;
                const levelled = curWcLv > lastWcLevel;
                lastWcLevel = curWcLv;
                const xpBeforeCycle = s.sdk.getSkillXp('woodcutting') ?? 0;
                const keepSlot = protectedLogSlot(invCur, true);
                const dropSlot =
                    dropMode || (local && freeSpace() <= 1)
                        ? droppableSlotsWithProtectedLog(invCur, i => logRe.test(i.name), true).find(sl => sl !== keepSlot)
                        : undefined;
                const boneItem = buryEnabled && !levelled && !moved
                    ? invCur.find(i => (i.optionsWithIndex ?? []).some(op => /^bury$/i.test(op.text)))
                    : undefined;
                const buryOp = boneItem?.optionsWithIndex?.find(op => /^bury$/i.test(op.text));
                const cycleRes = await runWcKnifeCycle({
                    inventory: invCur,
                    tree: { x: tree.x, z: tree.z, locId: tree.id, optionIndex: option.opIndex },
                    make1: componentId('skill_multi3:make1_a'),
                    dropSlot,
                    bury: boneItem && buryOp ? { slot: boneItem.slot, optionIndex: buryOp.opIndex } : undefined,
                    levelled,
                    moved,
                    isDialogOpen: () => !!(s.sdk.getState()?.dialog?.isOpen || s.sdk.getState()?.modalOpen),
                    send: async acts => {
                        await Promise.all(acts.map(a => s.direct({ ...a, reason: 'SDK' })));
                    },
                    waitTicks: ticks => waitTicks(s, ticks),
                });
                if (cycleRes.dropped) droppedLogs++;
                const xpNow = s.sdk.getSkillXp('woodcutting') ?? 0;
                if (xpNow > xpBeforeCycle || heldLogs() > before || cycleRes.dropped) {
                    chops = banked + droppedLogs + heldLogs();
                    progressTick = s.tick();
                } else if (s.sdk.getState()?.modalOpen) {
                    await dismissModal();
                }
            } else if (draynor) {
                const xp = s.sdk.getSkillXp('woodcutting') ?? 0;
                const a = s.tick();
                const option = tree.optionsWithIndex.find(o => CHOP_DOWN_OP_RE.test(o.text));
                if (!option) {
                    activeTree = undefined;
                    retryAfter.set(`${tree.x},${tree.z}`, s.tick() + 20);
                    await waitTicks(s, 1);
                    continue;
                }
                const autoChainable = typeof p.animId === 'number';
                const treeAlive = (locs: readonly NearbyLoc[] | undefined) =>
                    !!(locs ?? []).some(
                        l =>
                            l.id === tree.id
                            && l.x === tree.x
                            && l.z === tree.z
                            && l.optionsWithIndex.some(o => CHOP_DOWN_OP_RE.test(o.text)),
                    );
                const hadDialog = !!s.sdk.getState()?.dialog?.isOpen;
                let sentOk = true;
                if (!sameActive || !autoChainable) {
                    const sent = await s.sdk.sendInteractLoc(tree.x, tree.z, tree.id, option.opIndex);
                    sentOk = sent.success;
                    if (sentOk && autoChainable) activeTree = { id: tree.id, x: tree.x, z: tree.z };
                }
                if (sentOk) {
                    let idleStreak = 0;
                    const waitStart = s.tick();
                    let lastTick = waitStart;
                    let prevX = pos()?.worldX;
                    let prevZ = pos()?.worldZ;
                    await waitUntil(
                        s,
                        st => {
                            const freshDialog = !!st?.dialog?.isOpen && (!hadDialog || s.tick() > waitStart);
                            const freshModal = !!st?.modalOpen && (!hadModal || s.tick() > waitStart);
                            if (
                                over()
                                || (heldLogs() > before && (s.sdk.getSkillXp('woodcutting') ?? 0) > xp)
                                || freshDialog
                                || freshModal
                            ) {
                                return true;
                            }
                            if (!treeAlive(st?.nearbyLocs)) {
                                activeTree = undefined;
                                return true;
                            }
                            if (autoChainable) {
                                const tNow = s.tick();
                                if (tNow > lastTick) {
                                    lastTick = tNow;
                                    const cur = st?.player;
                                    const moved = !!cur && (cur.worldX !== prevX || cur.worldZ !== prevZ);
                                    prevX = cur?.worldX;
                                    prevZ = cur?.worldZ;
                                    if ((cur?.animId ?? -1) !== -1 || moved) {
                                        idleStreak = 0;
                                    } else if (++idleStreak >= 6) {
                                        activeTree = undefined;
                                        return true;
                                    }
                                }
                            }
                            return false;
                        },
                        { timeoutTicks: 20 },
                    );
                }
                if (heldLogs() > before && (s.sdk.getSkillXp('woodcutting') ?? 0) > xp) {
                    chops = banked + heldLogs();
                    progressTick = s.tick();
                    if (!treeAlive(s.sdk.getState()?.nearbyLocs) || s.sdk.getState()?.dialog?.isOpen || s.sdk.getState()?.modalOpen) {
                        activeTree = undefined;
                    }
                } else if (s.sdk.getState()?.modalOpen) {
                    await dismissModal();
                    activeTree = undefined;
                } else if (s.sdk.getState()?.dialog?.isOpen) {
                    activeTree = undefined;
                } else if (!treeAlive(s.sdk.getState()?.nearbyLocs)) {
                    activeTree = undefined;
                } else if (sameActive) {
                    activeTree = undefined;
                } else {
                    activeTree = undefined;
                    retryAfter.set(`${tree.x},${tree.z}`, s.tick() + 20);
                    console.log(`WARN wood tree=${tree.id}@${tree.x},${tree.z} ticks=${s.tick() - a} no log and XP gain`);
                    await waitTicks(s, 1);
                }
            } else if (woodGroveArg === 'native-processing' || typeof s.sdk.sendInteractLoc !== 'function') {
                activeTree = undefined;
                const r = woodGroveArg === 'native-processing' ? await chopProcessingTree(s, tree, over) : await s.bot.chopTree(tree);
                if (r.success) {
                    chops = banked + heldLogs();
                    if (heldLogs() > before) progressTick = s.tick();
                } else {
                    retryAfter.set(`${tree.x},${tree.z}`, s.tick() + 15);
                    await waitTicks(s, 1);
                }
            } else {
                const option = tree.optionsWithIndex.find(o => CHOP_DOWN_OP_RE.test(o.text));
                if (!option) {
                    activeTree = undefined;
                    retryAfter.set(`${tree.x},${tree.z}`, s.tick() + 15);
                    await waitTicks(s, 1);
                    continue;
                }
                const hadDialog = !!s.sdk.getState()?.dialog?.isOpen;
                if (!sameActive) {
                    const sent = await s.sdk.sendInteractLoc(tree.x, tree.z, tree.id, option.opIndex);
                    if (!sent.success) {
                        activeTree = undefined;
                        retryAfter.set(`${tree.x},${tree.z}`, s.tick() + 15);
                        await waitTicks(s, 1);
                        continue;
                    }
                    activeTree = { id: tree.id, x: tree.x, z: tree.z };
                }
                let idleStreak = 0;
                const waitStart = s.tick();
                let lastTick = waitStart;
                let prevX = pos()?.worldX;
                let prevZ = pos()?.worldZ;
                // Woodcutting rolls run every 4 ticks with brief animId=-1 gaps between swings; require 6 idle ticks before reset.
                const idleLimit = 6;
                const treeAlive = (locs: readonly NearbyLoc[] | undefined) =>
                    !!(locs ?? []).some(
                        l =>
                            l.id === tree.id &&
                            l.x === tree.x &&
                            l.z === tree.z &&
                            l.optionsWithIndex.some(o => CHOP_DOWN_OP_RE.test(o.text)),
                    );
                await waitUntil(
                    s,
                    st => {
                        const freshDialog = !!st?.dialog?.isOpen && (!hadDialog || s.tick() > waitStart);
                        const freshModal = !!st?.modalOpen && (!hadModal || s.tick() > waitStart);
                        if (over() || heldLogs() > before || freeSpace() === 0 || freshDialog || freshModal) return true;
                        if (!treeAlive(st?.nearbyLocs)) {
                            activeTree = undefined;
                            return true;
                        }
                        const tNow = s.tick();
                        if (tNow > lastTick) {
                            lastTick = tNow;
                            const cur = st?.player;
                            const moved = cur && (cur.worldX !== prevX || cur.worldZ !== prevZ);
                            prevX = cur?.worldX;
                            prevZ = cur?.worldZ;
                            if ((cur?.animId ?? -1) !== -1 || moved) {
                                idleStreak = 0;
                            } else if (++idleStreak >= idleLimit) {
                                activeTree = undefined;
                                return true;
                            }
                        }
                        return false;
                    },
                    { timeoutTicks: 45 },
                );
                if (heldLogs() > before) {
                    chops = banked + heldLogs();
                    progressTick = s.tick();
                    if (!treeAlive(s.sdk.getState()?.nearbyLocs) || s.sdk.getState()?.dialog?.isOpen || s.sdk.getState()?.modalOpen) {
                        activeTree = undefined;
                    }
                } else if (s.sdk.getState()?.modalOpen) {
                    await dismissModal();
                    activeTree = undefined;
                } else if (s.sdk.getState()?.dialog?.isOpen) {
                    activeTree = undefined;
                } else if (!activeTree) {
                    if (!sameActive && treeAlive(s.sdk.getState()?.nearbyLocs)) {
                        retryAfter.set(`${tree.x},${tree.z}`, s.tick() + 15);
                        await waitTicks(s, 1);
                    }
                } else {
                    activeTree = undefined;
                }
            }
        }

        if (!ended && !died && missing() <= 0) await bank();
        chops = banked + heldLogs();
        const perK = ((chops * 1000) / Math.max(1, used())).toFixed(2);
        const ok = (wanted === null ? chops > 0 : banked >= wanted) && !died && !ended;
        if (ok) groveVisits.delete(s.name);
        const offlineAsk = groveAsk && !ok && !died && !ended ? `${CONTESTED_WORD} magic grove ${progressText(chops)} ${groveAsk}` : !ok && !died && !ended && (treeKind === 'yew' || treeKind === 'magic')
            ? offlineRespawnAsk({ waitTicks: treeKind === 'magic' ? 390 : 100, rerunCostTicks: 25, targetMet: ok })
            : null;
        const line = `ticks=${used()} died=${died} tree=${treeKind} ${counters()} logsPer1kTicks=${perK}${!ok && wanted !== null ? ` wanted=${wanted}` : ''}${offlineAsk ? ` ${offlineAsk}` : ''}`;
        return {
            ok,
            kind: ok ? 'completed' : died ? 'died' : 'failed',
            detail: line,
            delta: { xp: { Woodcutting: (s.sdk.getSkillXp('Woodcutting') ?? xp0) - xp0 }, elapsedTicks: used() },
            recoverable: !ok,
            summary: { chops, banked, tree: treeKind, died, ended, ticks: used() },
            resultLine: line,
        };
    } finally {
        off();
    }
}

// ---------------------------------------------------------------------------
// 4. Lumbridge Basic Chop + Drop Loop (`woodcutting:loop`)
// ---------------------------------------------------------------------------
export async function runWcLoop(s: Session, callerStop: () => boolean = () => false, cap = 400): Promise<GatherOutcome> {
    const t0 = Date.now();
    const startTick = s.tick();
    let ended = false;
    void s.ended?.then(() => { ended = true; });
    const isStopped = () => ended || productionStopRequested(s.name, callerStop);
    const xp0 = s.sdk.getSkillXp('Woodcutting') ?? 0;
    const levels = readSkillLevels(s.sdk);
    const inv = s.sdk.getInventory();
    const eq = s.sdk.getEquipment();
    const rec = bestWoodcuttingAxe([...inv, ...eq.filter(e => e.slot === 3)], levels).current;
    if (rec && rec.canWield && !eq.some(e => e.slot === 3 && e.id === rec.item.id)) {
        const weapon = eq.find(e => e.slot === 3);
        if (!weapon || (WOODCUTTING_AXES_DESC as readonly number[]).includes(weapon.id)) {
            const held = inv.find(i => i.id === rec.item.id);
            if (held) await s.bot.equipItem(held);
        }
    }
    let chops = 0;
    let stoppedEarly = false;
    const knifeAllowed = process.env.WC_KNIFE !== '0';
    let lastWcLv = s.sdk.getSkill('Woodcutting')?.baseLevel ?? 0;
    let lastTreeKey = '';
    const dropHeldLogs = async () => {
        const curInv = s.sdk.getInventory() ?? [];
        if (typeof s.direct === 'function') {
            const slots = droppableSlotsWithProtectedLog(curInv, i => /logs/i.test(i.name ?? ''), knifeAllowed);
            if (slots.length > 0) {
                await dropSlotsBurst(a => s.direct(a), slots, { step: () => waitTicks(s, 1), isStopped });
            }
            return;
        }
        await s.bot.dropItem(/logs/i, 'all');
    };
    for (let i = 0; i < 8; i++) {
        if (isStopped() || s.tick() - startTick >= cap) {
            stoppedEarly = true;
            break;
        }
        const curInv = s.sdk.getInventory() ?? [];
        const canKnife = knifeAllowed && typeof s.direct === 'function' && hasKnifeAndLogs(curInv);
        const stNow = canKnife ? s.sdk.getState() : undefined;
        const pNow = stNow?.player;
        const tree = canKnife
            ? (stNow?.nearbyLocs ?? [])
                  .filter(l => /^tree$/i.test(l.name) && l.optionsWithIndex?.some(o => CHOP_DOWN_OP_RE.test(o.text) || CHOP_OP_RE.test(o.text)))
                  .sort((a, b) => a.distance - b.distance)[0]
            : undefined;
        const treeOp = tree?.optionsWithIndex?.find(o => CHOP_DOWN_OP_RE.test(o.text) || CHOP_OP_RE.test(o.text));
        if (canKnife && tree && treeOp && pNow) {
            const locClient = s.client as { locTypeOf?: (id: number) => { width?: number; length?: number } } | undefined;
            if (!isBesideTreeLoc(pNow.worldX, pNow.worldZ, tree, locClient) && typeof s.sdk.sendInteractLoc === 'function') {
                lastTreeKey = '';
                await s.sdk.sendInteractLoc(tree.x, tree.z, tree.id, treeOp.opIndex);
                await waitUntil(
                    s,
                    st => {
                        if (isStopped()) return true;
                        const cur = st?.player;
                        return !!(cur && isBesideTreeLoc(cur.worldX, cur.worldZ, tree, locClient));
                    },
                    { timeoutTicks: 10 },
                );
            }
            const curInv2 = s.sdk.getInventory() ?? [];
            const p2 = s.sdk.getState()?.player;
            if (p2 && isBesideTreeLoc(p2.worldX, p2.worldZ, tree, locClient) && hasKnifeAndLogs(curInv2)) {
                const treeKey = `${tree.id}@${tree.x},${tree.z}`;
                const moved = treeKey !== lastTreeKey;
                lastTreeKey = treeKey;
                const curLv = s.sdk.getSkill('Woodcutting')?.baseLevel ?? 0;
                const levelled = curLv > lastWcLv;
                lastWcLv = curLv;
                const xpBefore = s.sdk.getSkillXp('Woodcutting') ?? 0;
                const spare = droppableSlotsWithProtectedLog(curInv2, it => /logs/i.test(it.name ?? ''), true)[0];
                const bone = !levelled && !moved ? curInv2.find(it => (it.optionsWithIndex ?? []).some(op => /^bury$/i.test(op.text))) : undefined;
                const buryOp = bone?.optionsWithIndex?.find(op => /^bury$/i.test(op.text));
                await runWcKnifeCycle({
                    inventory: curInv2,
                    tree: { x: tree.x, z: tree.z, locId: tree.id, optionIndex: treeOp.opIndex },
                    make1: componentId('skill_multi3:make1_a'),
                    dropSlot: spare,
                    bury: bone && buryOp ? { slot: bone.slot, optionIndex: buryOp.opIndex } : undefined,
                    levelled,
                    moved,
                    isDialogOpen: () => !!(s.sdk.getState()?.dialog?.isOpen || s.sdk.getState()?.modalOpen),
                    send: async acts => {
                        await Promise.all(acts.map(a => s.direct({ ...a, reason: 'SDK' })));
                    },
                    waitTicks: ticks => waitTicks(s, ticks),
                });
                if ((s.sdk.getSkillXp('Woodcutting') ?? 0) > xpBefore || spare !== undefined) chops++;
            } else {
                const r = await s.bot.chopTree(/^tree$/i);
                if (r.success) chops++;
                else console.log(`chop ${i + 1} failed: ${r.message ?? ''}`);
            }
        } else {
            const r = await s.bot.chopTree(/^tree$/i);
            if (r.success) chops++;
            else console.log(`chop ${i + 1} failed: ${r.message ?? ''}`);
        }
        if (isStopped()) {
            stoppedEarly = true;
            break;
        }
        await dropHeldLogs();
    }
    const xp1 = s.sdk.getSkillXp('Woodcutting') ?? 0;
    const line = `RESULT chops=${chops} wcXpGained=${xp1 - xp0} seconds=${((Date.now() - t0) / 1000).toFixed(1)}`;
    console.log(line);
    return {
        ok: !stoppedEarly,
        kind: stoppedEarly ? 'aborted' : 'completed',
        detail: stoppedEarly ? 'woodcutting loop stopped or cap reached' : line,
        delta: { xp: { Woodcutting: xp1 - xp0 }, elapsedTicks: s.tick() - startTick },
        recoverable: stoppedEarly,
        summary: { chops, wcXpGained: xp1 - xp0 },
        resultLine: line,
    };
}

// ---------------------------------------------------------------------------
// 5. Unified Woodcutting Session & CLI
// ---------------------------------------------------------------------------
export async function runWoodcuttingSession(
    s: Session,
    cfg: NormalizedGatherConfig,
    stop: () => boolean,
): Promise<GatherOutcome> {
    switch (cfg.method) {
        case 'edgeville': {
            const result = await runEdgevilleWoodcut(s, stop);
            const line = 'EDGEVILLE_WOODCUT ' + JSON.stringify(result);
            console.log(line);
            return {
                ok: result.ok,
                kind: result.ok ? 'completed' : 'failed',
                detail: result.failure ?? line,
                delta: { items: { [OAK_LOGS]: result.banked }, xp: { Woodcutting: result.xp }, elapsedTicks: result.ticks },
                recoverable: !result.ok,
                summary: result,
                resultLine: line,
            };
        }
        case 'woodcut-supply': {
            const logs = Number(resolveSetting(cfg, 'SUPPLY_LOGS') ?? cfg.target?.count ?? 1);
            const headless = Number(resolveSetting(cfg, 'SUPPLY_HEADLESS') ?? 0);
            const cap = cfg.target?.capTicks ?? Number(resolveSetting(cfg, 'CAP') ?? 1000);
            const r = await runWoodSupply(s, logs, headless, cap, cfg.deps, stop);
            const line = `woodcut-supply ok=${r.ok} gathered=${r.gathered} ticks=${r.ticks}`;
            return {
                ok: r.ok,
                kind: r.ok ? 'completed' : 'failed',
                detail: r.error ?? line,
                delta: { elapsedTicks: r.ticks },
                recoverable: !r.ok,
                summary: r,
                resultLine: line,
            };
        }
        case 'yews':
            return runYewsGather(s, cfg, stop);
        case 'loop':
            return runWcLoop(s, stop, cfg.target?.capTicks ?? 400);
        default:
            return {
                ok: false,
                kind: 'refused',
                detail: `unknown woodcutting method: ${cfg.method}`,
                delta: { elapsedTicks: 0 },
                recoverable: false,
            };
    }
}

export async function runWoodcuttingCli(account: string, cfg: NormalizedGatherConfig): Promise<number> {
    if (cfg.method === 'edgeville') {
        if (!isFleetAccountName(account)) {
            throw Error('Usage: edgeville woodcutting requires valid <account>');
        }
        const stopped = () => isStopFilePresent(account);
        let session: Session | undefined;
        let failure: string | undefined;
        try {
            checkAssert(!stopped(), 'Woodcutting stopped before login');
            const end = async (_: Session, reason: string) => {
                failure = reason;
            };
            session = await openBot(account, { onStop: end, onSessionEnd: end });
            const outcome = await runWoodcuttingSession(session, cfg, () => Boolean(failure) || stopped());
            if (!outcome.ok) failure ??= outcome.detail ?? 'Woodcutting target incomplete';
        } catch (error) {
            failure = String(error);
        }
        const saved = session ? await settle([session], !failure, failure ?? 'Edgeville Woodcutting 36') : false;
        if (!saved || failure) {
            process.exitCode = 1;
            return 1;
        }
        return 0;
    }

    if (cfg.method === 'yews') {
        const region = cfg.region ?? resolveSetting(cfg, 'REGION');
        const treeKind = cfg.spot ?? resolveSetting(cfg, 'TREE') ?? (region === 'draynor' ? 'normal' : 'yew');
        if (region === 'draynor' && treeKind === 'oak') {
            oakGrove(resolveSetting(cfg, 'OAK_GROVE'));
        }
    }

    let stopped = false;
    let s: Session | undefined;
    try {
        s = await openBot(account, {
            onStop: (session, reason) => {
                stopped = true;
                return finish([session], false, reason);
            },
            onSessionEnd: async () => {
                stopped = true;
            },
        });
    } catch (e) {
        await finish([], false, `login: ${String(e)}`);
        return 1;
    }
    try {
        const outcome = await runWoodcuttingSession(s, cfg, () => stopped || isStopFilePresent(account));
        await finish([s], outcome.ok, outcome.resultLine ?? outcome.detail ?? '');
        return outcome.ok ? 0 : 1;
    } catch (e) {
        await finish([s], false, String(e));
        return 1;
    }
}

// Shared fast-trade, tutorial-skip, run-guarded walking and teleport helpers for the fresh-clock gathering specialists.
import { openBot, settle, finish, logoutSession, closeWithin, countItems, randomEventsOf } from '../packages/core/src/bot';
import type { Session } from '../packages/core/src/inprocess';
import { waitTicks, waitUntil } from '../packages/core/src/ticks';
import { walkPath, sessionWalker } from '../packages/core/src/walk';
import { componentId } from '../packages/core/src/logout';
import {
    chebDist,
    CWARS_TO_ARDY_MARKET_WAYPOINTS,
    CWARS_TO_ARDY_ZOO_WAYPOINTS,
    dismissModalsAndDialogs,
    drinkEnergyIfLow,
    dropTutorialJunk,
    eatAnyFood,
    eatPineapplePizza,
    eatSharkIfHurt,
    ENERGY_POTION_IDS,
    foodBitesCount,
    hasAnyFood,
    HELPER_SPAWN,
    itemQty,
    LUMBRIDGE_COURTYARD as LUMBRIDGE_SPAWN,
    RING_OF_DUELING_IDS,
    rubTeleport,
    slotOfId,
    TRADE_CONFIRM_ACCEPT as TRADE_CONFIRM_ACCEPT_ID,
    TRADE_MAIN_ACCEPT as TRADE_MAIN_ACCEPT_ID,
    TRADE_OFFER_INV as TRADE_SIDE_INV_ID,
} from '../packages/workers/src/shared/specialist-common';
import { onStarterIsland } from './rune-starter';

export {
    chebDist,
    CWARS_TO_ARDY_MARKET_WAYPOINTS,
    CWARS_TO_ARDY_ZOO_WAYPOINTS,
    dismissModalsAndDialogs,
    drinkEnergyIfLow,
    dropTutorialJunk,
    eatAnyFood,
    eatPineapplePizza,
    eatSharkIfHurt,
    ENERGY_POTION_IDS,
    foodBitesCount,
    hasAnyFood,
    HELPER_SPAWN,
    itemQty,
    LUMBRIDGE_SPAWN,
    RING_OF_DUELING_IDS,
    rubTeleport,
    slotOfId,
    TRADE_CONFIRM_ACCEPT_ID,
    TRADE_MAIN_ACCEPT_ID,
    TRADE_SIDE_INV_ID,
};

export const SKILL_MULTI3_MAKE1_A = componentId('skill_multi3:make1_a');

export const OBJ_COINS = 995;
export const OBJ_KNIFE = 946;
export const OBJ_LOGS = 1511;
export const OBJ_SHARK = 385;
export const OBJ_GLORY_4 = 1712;
export const OBJ_DUELING_8 = 2552;
export const OBJ_GAMES_8 = 3853;
export const OBJ_SUPER_ENERGY_4 = 3016;
export const OBJ_PINEAPPLE_PIZZA = 2301;
export const OBJ_HALF_PINEAPPLE_PIZZA = 2303;
export const OBJ_CAKE = 1891;
export const OBJ_CAKE_2_3 = 1893;
export const OBJ_CAKE_SLICE = 1895;
export const OBJ_CHOCOLATE_CAKE = 1897;
export const OBJ_CHOCOLATE_CAKE_2_3 = 1899;
export const OBJ_CHOCOLATE_SLICE = 1901;
export const OBJ_BREAD = 2309;
const MULTI2_OPT1_ID = 2461;

export const isLiveSupplyVariant = (
    env: Record<string, string | undefined> = process.env,
    argv: readonly string[] = process.argv,
): boolean => env.LIVE === '1' || argv.includes('--live');

/** Skip Tutorial Island in 2 ticks by chaining dialog continue + multi2:com_1 ("Yes please.") on tick 2. */
export async function skipTutorialFast(s: Session, stop: () => boolean): Promise<number> {
    const t0 = s.tick();
    let designSent = false;
    let guideClicked = false;
    for (let i = 0; i < 60 && !stop(); i++) {
        const st = s.sdk.getState();
        const p = st?.player;
        if (p && !onStarterIsland(p) && !st?.dialog?.isOpen && !st?.modalOpen) {
            return s.tick() - t0;
        }
        if (st?.modalOpen && st.modalInterface === 3559 && !designSent) {
            designSent = true;
            await s.direct({ type: 'acceptCharacterDesign', reason: 'SDK' });
            const guide = st.nearbyNpcs.find(n => /^runescape guide$/i.test(n.name));
            const op = guide?.optionsWithIndex.find(o => /^talk-to$/i.test(o.text));
            if (guide && op) {
                guideClicked = true;
                await s.direct({ type: 'interactNpc', npcIndex: guide.index, optionIndex: op.opIndex, reason: 'SDK' });
            }
        } else if (p && onStarterIsland(p)) {
            const dlg = s.sdk.getDialog();
            if (dlg?.isOpen && !dlg.isWaiting) {
                const yes = dlg.options.find(o => /^yes please[.]?$/i.test(o.text));
                if (yes && dlg.options.every(o => /^(yes please|no, thank you)[.]?$/i.test(o.text))) {
                    await s.direct({ type: 'clickDialogOption', optionIndex: yes.index, reason: 'SDK' });
                } else if (dlg.options.length === 0 || (dlg.options.length === 1 && dlg.options[0]!.buttonType === 6)) {
                    await s.direct({ type: 'clickDialogOption', optionIndex: 0, reason: 'SDK' });
                    await s.direct({ type: 'clickComponent', componentId: MULTI2_OPT1_ID, reason: 'SDK' });
                } else {
                    throw Error(`unsupported tutorial dialog: ${JSON.stringify(dlg)}`);
                }
            } else if (!guideClicked && (designSent || i >= 8)) {
                const guide = st?.nearbyNpcs.find(n => /^runescape guide$/i.test(n.name));
                const op = guide?.optionsWithIndex.find(o => /^talk-to$/i.test(o.text));
                if (guide && op) {
                    guideClicked = true;
                    await s.direct({ type: 'interactNpc', npcIndex: guide.index, optionIndex: op.opIndex, reason: 'SDK' });
                }
            }
        }
        await waitTicks(s, 1);
    }
    throw Error('tutorial skip exceeded tick budget');
}

export interface TradeHelperArm {
    readonly close: () => void;
}

export const TRADE_REQUEST_COOLDOWN_TICKS = 4;

/**
 * Drive `helper` synchronously inside `helper.onTick` before lockstep `acknowledgeTick` schedules flush,
 * and hold one lockstep waiter so packets never miss a tick behind `main`.
 */
export function startHelperTradeArm(
    helper: Session | undefined,
    mainName: string,
    stop: () => boolean,
    canRequest: () => boolean = () => true,
    allowedIds?: ReadonlySet<number>,
): TradeHelperArm {
    // An external supplier process (scripts/gathering-supplier.ts) runs this arm on its own session.
    if (!helper) return { close: () => {} };
    let done = false;
    let wasOpen = false;
    let lastReqTick = -10;
    let lastAcceptTick = -10;
    let lastConfirmTick = -10;
    const offeredIds = new Set<number>();
    const mainLower = mainName.toLowerCase();
    const ac = new AbortController();

    const stepHelper = () => {
        if (done || stop()) return;
        const tHelp = helper.sdk.getTradeState();
        const t = helper.tick();

        if (!tHelp.isOpen) {
            if (wasOpen) {
                wasOpen = false;
                // Trade unexpectedly closed before completion; allow immediate re-request if supplies remain.
                lastReqTick = -10;
            }
            if (offeredIds.size > 0) offeredIds.clear();
            if (helper.sdk.getInventory().length === 0) return;
            if (canRequest() && t - lastReqTick >= TRADE_REQUEST_COOLDOWN_TICKS) {
                const pMain = helper.sdk.getState()?.nearbyPlayers.find(p => p.name.toLowerCase() === mainLower);
                if (pMain) {
                    lastReqTick = t;
                    void helper.direct({ type: 'interactPlayer', playerIndex: pMain.index, optionIndex: 4, reason: 'SDK' });
                }
            }
            return;
        }
        wasOpen = true;

        if (tHelp.screen === 'offer') {
            const remainingById = new Map<number, number>();
            for (const item of helper.sdk.getInventory()) {
                if (allowedIds && !allowedIds.has(item.id)) continue;
                if (!offeredIds.has(item.id) && !remainingById.has(item.id)) remainingById.set(item.id, item.slot);
            }
            // Pipeline all offers plus main/confirm accepts together: the server decodes 5 USER_EVENT packets
            // per tick sequentially across ticks without paying extra 400ms client round-trips between batches.
            if (remainingById.size > 0) {
                for (const [id, slot] of remainingById) {
                    offeredIds.add(id);
                    void helper.direct({
                        type: 'clickComponentWithOption',
                        componentId: TRADE_SIDE_INV_ID,
                        optionIndex: 4,
                        slot,
                        reason: 'SDK',
                    });
                }
                if (!tHelp.myAccepted) {
                    lastAcceptTick = t;
                    void helper.direct({ type: 'clickComponent', componentId: TRADE_MAIN_ACCEPT_ID, reason: 'SDK' });
                    void helper.direct({ type: 'clickComponent', componentId: TRADE_CONFIRM_ACCEPT_ID, reason: 'SDK' });
                }
            } else if (!tHelp.myAccepted && t - lastAcceptTick >= 2) {
                lastAcceptTick = t;
                void helper.direct({ type: 'clickComponent', componentId: TRADE_MAIN_ACCEPT_ID, reason: 'SDK' });
                void helper.direct({ type: 'clickComponent', componentId: TRADE_CONFIRM_ACCEPT_ID, reason: 'SDK' });
            }
            return;
        }

        if (tHelp.screen === 'confirm' && !tHelp.myAccepted && t - lastConfirmTick >= 2) {
            lastConfirmTick = t;
            void helper.direct({ type: 'clickComponent', componentId: TRADE_CONFIRM_ACCEPT_ID, reason: 'SDK' });
        }
    };

    const offTick = helper.onTick(stepHelper);
    void waitUntil(helper, () => done || stop(), { timeoutTicks: 80, signal: ac.signal }).catch(() => {});
    stepHelper();

    return {
        close: () => {
            if (done) return;
            done = true;
            offTick();
            ac.abort();
        },
    };
}

/**
 * Execute a high-speed mutual trade between `main` and `helper` (opened before `main` so World processes
 * `helper`'s offers and screen acceptations first on shared ticks).
 */
export async function receiveTradeFast(
    main: Session,
    helper: Session | undefined,
    expectedCounts: Readonly<Record<number, number>>,
    stop: () => boolean,
    existingArm?: TradeHelperArm,
    acceptedAlts?: Readonly<Record<number, readonly number[]>>,
    supplierOverride?: string,
): Promise<number> {
    const t0 = main.tick();
    const expectedEntries = Object.entries(expectedCounts).map(([id, minQty]) => [Number(id), minQty] as const);
    const qtyFor = (id: number) => itemQty(main, id) + (acceptedAlts?.[id]?.reduce((sum, altId) => sum + itemQty(main, altId), 0) ?? 0);
    const hasAllExpected = () =>
        expectedEntries.every(([id, minQty]) => qtyFor(id) >= minQty);
    const uniqueSupplyCount = expectedEntries.length;
    const minUniqueOfferedBeforeAccept = uniqueSupplyCount <= 5
        ? uniqueSupplyCount
        : Math.floor((uniqueSupplyCount - 1) / 5) * 5;
    const supplierName = supplierOverride ?? helper?.name ?? externalSupplierName();
    if (!supplierName) throw Error('receiveTradeFast needs a helper session or SUPPLIER/PRACTICE_SUPPLIER');
    const supplierLower = supplierName.toLowerCase();

    const arm = existingArm ?? startHelperTradeArm(helper, main.name, stop, () => true);
    let wasOpen = false;
    let lastReqTick = -10;
    let lastOfferAcceptTick = -10;
    let lastConfirmTick = -10;

    try {
        for (let i = 0; i < 60 && !stop(); i++) {
            const tMain = main.sdk.getTradeState();
            if (i >= 12 && i < 26) for (const [w, s] of [['main', main], ['help', helper]] as const) if (s) {
                const st = s.sdk.getState() as any;
                console.log(`TRADE_DIAG i=${i} ${w} t=${s.tick()} at=${st?.player?.worldX},${st?.player?.worldZ} modal=${st?.modalOpen}/${st?.modalInterface} dlg=${st?.dialog?.isOpen}/${st?.dialog?.isWaiting}/${(st?.dialog?.text ?? '').slice(0, 60)} trade=${JSON.stringify(s.sdk.getTradeState()).slice(0, 120)} near=${JSON.stringify((st?.nearbyPlayers ?? []).map((q: any) => [q.name, q.index, q.x, q.z]))} inv=${(st?.inventory ?? []).length} msgs=${JSON.stringify((st?.gameMessages ?? []).slice(-4).map((m: any) => [m.tick, m.text]))}`);
            }
            if (hasAllExpected() && !tMain.isOpen) {
                return main.tick() - t0;
            }
            const t = main.tick();

            if (!tMain.isOpen) {
                if (wasOpen) {
                    wasOpen = false;
                    lastReqTick = -10;
                }
                if (t - lastReqTick >= TRADE_REQUEST_COOLDOWN_TICKS) {
                    const pHelpOnMain = main.sdk.getState()?.nearbyPlayers.find(p => p.name.toLowerCase() === supplierLower);
                    if (pHelpOnMain) {
                        lastReqTick = t;
                        await main.direct({ type: 'interactPlayer', playerIndex: pHelpOnMain.index, optionIndex: 4, reason: 'SDK' });
                    } else if (helper) {
                        const pPos = main.sdk.getState()?.player;
                        const hPos = helper.sdk.getState()?.player;
                        if (pPos && hPos && Math.max(Math.abs(pPos.worldX - hPos.worldX), Math.abs(pPos.worldZ - hPos.worldZ)) > 3) {
                            await helper.bot.walkTo(pPos.worldX + 1, pPos.worldZ, 1);
                        }
                    }
                }
            } else if (tMain.screen === 'offer') {
                wasOpen = true;
                const seenUnique = new Set(tMain.theirOffer.map(x => x.id)).size;
                const canRetry = seenUnique >= uniqueSupplyCount ? t - lastOfferAcceptTick >= 1 : t - lastOfferAcceptTick >= 2;
                if (!tMain.myAccepted && seenUnique >= minUniqueOfferedBeforeAccept && canRetry) {
                    lastOfferAcceptTick = t;
                    await Promise.all([
                        main.direct({ type: 'clickComponent', componentId: TRADE_MAIN_ACCEPT_ID, reason: 'SDK' }),
                        main.direct({ type: 'clickComponent', componentId: TRADE_CONFIRM_ACCEPT_ID, reason: 'SDK' }),
                    ]);
                }
            } else if (tMain.screen === 'confirm') {
                wasOpen = true;
                if (!tMain.myAccepted && t - lastConfirmTick >= 2) {
                    lastConfirmTick = t;
                    await main.direct({ type: 'clickComponent', componentId: TRADE_CONFIRM_ACCEPT_ID, reason: 'SDK' });
                }
            }

            await waitTicks(main, 1);
            if (hasAllExpected() && !main.sdk.getTradeState().isOpen) {
                return main.tick() - t0;
            }
        }
        throw Error(`receiveTradeFast timed out; inv=${JSON.stringify(main.sdk.getInventory().map(x => [x.id, x.count]))}`);
    } finally {
        arm.close();
    }
}

export async function walkWaypointsSafe(
    s: Session,
    points: readonly [number, number, number][],
    stop: () => boolean,
): Promise<void> {
    if (points.length === 0) return;
    const goal = points[points.length - 1]!;
    const arrived = () => {
        const p = s.sdk.getState()?.player;
        return !!p && p.level === 0 && chebDist({ x: goal[0], z: goal[1] }, { x: p.worldX, z: p.worldZ }) <= goal[2] + 1;
    };
    if (arrived()) return;

    const runEnabled = () => ((s.client as { var?: number[] } | undefined)?.var?.[173] ?? 0) === 1;
    let lastDrinkTick = -10;
    let lastRunClickTick = -10;
    const ensureRunOn = async () => {
        const t = s.tick();
        if (!runEnabled() && t - lastRunClickTick >= 2) {
            lastRunClickTick = t;
            await s.direct({ type: 'clickComponent', componentId: 153, reason: 'SDK' });
        }
    };
    const baseDeps = await sessionWalker(s);
    const deps = {
        ...baseDeps,
        // Guard component 153 toggle so consecutive walks keep varp 173 (option_run) active instead of toggling off.
        runOn: ensureRunOn,
    };

    const offWatch = s.onTick(() => {
        const p = s.sdk.getState()?.player;
        if (!p) return;
        const t = s.tick();
        if (p.runEnergy <= 75 && t - lastDrinkTick >= 3) {
            lastDrinkTick = t;
            void drinkEnergyIfLow(s, 75);
        }
        if (p.runEnergy >= 10) void ensureRunOn();
    });

    try {
        await drinkEnergyIfLow(s, 75);
        const pathPts = points.map(([x, z, tol]) => ({ x, z, tol }));
        const budget = Math.max(320, points.length * 140);
        const res = await walkPath(deps, pathPts, { maxTicks: budget, immediateHunterDetours: true, stop });
        if (!res.ok || !arrived()) {
            const rem = points.slice(Math.min(res.next, points.length - 1));
            for (const [x, z, tol] of rem) {
                for (let tries = 0; tries < 4 && !stop(); tries++) {
                    const p = s.sdk.getState()?.player;
                    if (p && p.level === 0 && chebDist({ x, z }, { x: p.worldX, z: p.worldZ }) <= tol + 1) break;
                    await drinkEnergyIfLow(s, 75);
                    await eatSharkIfHurt(s, 4);
                    await s.bot.walkTo(x, z, tol);
                }
            }
        }
    } finally {
        offWatch();
    }

    const p = s.sdk.getState()?.player;
    if (stop() || !p || !arrived()) {
        throw Error(`walkWaypointsSafe failed reaching (${goal[0]},${goal[1]}) from (${p?.worldX},${p?.worldZ},${p?.level})`);
    }
}

export const sailBrimhavenToArdougne = async (s: Session, stop: () => boolean): Promise<void> => {
    const ardyDeck = { x: 2683, z: 3268 };
    const landed = () => {
        const p = s.sdk.getState()?.player;
        return !!p && p.level === 1 && chebDist(ardyDeck, { x: p.worldX, z: p.worldZ }) <= 8;
    };
    const pats = [/journey on this ship/i, /search away/i, /^ok\.?$/i];
    for (let tries = 0; tries < 3 && !stop() && !landed(); tries++) {
        await eatSharkIfHurt(s, 4);
        const talk = await s.bot.talkTo(/^customs officer$/i);
        if (!talk.success) {
            await waitTicks(s, 2);
            continue;
        }
        for (let i = 0; i < 60 && !stop() && !landed(); i++) {
            const d = s.sdk.getDialog();
            if (d?.isOpen && !d.isWaiting) {
                const opt = d.options.find(o => pats.some(re => re.test(o.text)));
                await s.direct({ type: 'clickDialogOption', optionIndex: opt ? opt.index : 0, reason: 'SDK' });
            }
            await waitTicks(s, 1);
        }
    }
    if (!landed()) throw Error('Brimhaven->Ardougne sailing failed');

    for (let i = 0; i < 6 && !stop(); i++) {
        if (s.sdk.getState()?.player?.level === 0) return;
        const d = s.sdk.getDialog();
        if (d?.isOpen && !d.isWaiting) {
            await s.direct({ type: 'clickDialogOption', optionIndex: 0, reason: 'SDK' });
            await waitTicks(s, 1);
            continue;
        }
        const plank = s.sdk.findNearbyLoc(/^gangplank$/i);
        if (!plank) {
            await waitTicks(s, 2);
            continue;
        }
        await s.bot.interactLoc(plank, 'Cross');
        await waitUntil(s, st => st?.player?.level === 0, { timeoutTicks: 10 });
    }
    if (s.sdk.getState()?.player?.level !== 0) throw Error('Brimhaven->Ardougne gangplank failed');
};

/** The account that this process plays beside the specialist: the setting `key`, or the last name of the companions. */
export function companionName(key: 'THROWER' | 'CASTER', env: Readonly<Record<string, string | undefined>> = process.env): string | undefined {
    const named = (env.PRACTICE_TANKS ?? env.TANKS ?? '').split(',').map(n => n.trim()).filter(Boolean);
    return env[key]?.trim() || named.at(-1);
}

/**
 * Logs the companion in and asks `faultOf` what it lacks. With a fault the run ends here, before the specialist logs in and starts its clock:
 * the launch gate reads a status file, and another job can move the companion after that.
 * In a rehearsal the companion shows itself first (--check of its own script), so its last logout can still run.
 */
export async function openCompanion(name: string, halt: () => void, faultOf: (s: Session) => string | undefined | Promise<string | undefined>, io = { open: openBot, end: finish }): Promise<Session> {
    let s: Session | undefined;
    for (let tries = 0; !s; tries++) {
        try { s = await io.open(name, { onStop: async () => halt() }); } catch (e) {
            if (tries >= 5) throw e;
            console.log(`WARN helper login ${tries + 1}: ${String(e)}`);
            await Bun.sleep(3_000);
        }
    }
    let fault: string | undefined;
    try { fault = await faultOf(s); } catch (e) { fault = String(e); }
    if (fault) return io.end([s], false, `the helper ${name} is not ready: ${fault}. The specialist did not log in`);
    return s;
}

/** Name of the external supplier account (live or rehearsal), or undefined when the helper runs in this process. */
export function externalSupplierName(env: Record<string, string | undefined> = process.env): string | undefined {
    const name = (env.PRACTICE_SUPPLIER ?? env.SUPPLIER ?? '').trim();
    return name || undefined;
}

export async function openHelperAndMain(
    mainName: string,
    helperName: string,
): Promise<{ main: Session; helper: Session | undefined; stopped: () => boolean }> {
    let stopFlag = false;
    const stopCheck = () => stopFlag;
    // An external SUPPLIER serves the trade from its own process, so this process runs the specialist alone.
    if (externalSupplierName()) {
        const main = await openBot(mainName, { onStop: async () => { stopFlag = true; } });
        return { main, helper: undefined, stopped: stopCheck };
    }
    // Open helper first so World slot order processes helper trade offers/accepts before main.
    const helper = await openBot(helperName, { onStop: async () => { stopFlag = true; } });
    const main = await openBot(mainName, { onStop: async () => { stopFlag = true; } });
    return { main, helper, stopped: stopCheck };
}

export async function fleeRandomEventIfPresent(s: Session, returnTo: { x: number; z: number }, stop: () => boolean): Promise<boolean> {
    const p = s.sdk.getState()?.player;
    const ev = randomEventsOf(s);
    const hostile = (s.sdk.getState()?.nearbyNpcs ?? []).some(n =>
        /^(river troll|rock golem|shade|swarm|strange plant|evil chicken|zombie|tree spirit)$/i.test(n.name) && n.distance <= 3);
    if (!hostile && !ev?.busy()) return false;
    if (!p) return false;
    await eatSharkIfHurt(s, 2);
    // Running >3 tiles off drops ~macro_event_lost_hostile and despawns the random event.
    await s.bot.walkTo(returnTo.x + 14, returnTo.z, 1);
    await waitTicks(s, 3);
    await s.bot.walkTo(returnTo.x, returnTo.z, 1);
    await eatSharkIfHurt(s, 2);
    return !stop();
}

export async function settleHelper(helper: Session | undefined): Promise<void> {
    if (!helper) return;
    await settle([helper], true, 'helper supplied specialist');
}

export { openBot, settle, finish, logoutSession, closeWithin, countItems, waitTicks, waitUntil };

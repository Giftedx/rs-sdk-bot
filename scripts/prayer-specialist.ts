// Fresh-account 1-to-99 Prayer specialist using Amulet of Glory -> Edgeville Bank,
// 1-tick bank reloads sent ahead (InvButton4 + own-tile MoveClick + OpHeld1), 1-tick look-ahead
// tick-first packet dispatch, instant late-click resync, and a safe bank fallback path to 99.
import { openBot, settle } from '../packages/core/src/bot';
import type { Session } from '../packages/core/src/inprocess';
import { componentId } from '../packages/core/src/logout';
import {
    assertCatalogItems,
    countItem,
    currentDialogText,
    fastTradeExternalReceive,
    goalXp,
    ITEM_IDS,
    logPhase,
    LUMBRIDGE_COURTYARD,
    navigateWorld,
    nearTile,
    parseExternalSuppliers,
    parseSpecialistArgs,
    playerPos,
    skillLevel,
    skillXp,
    waitTicks,
    waitUntil,
    withSingleSpecialist,
    withSpecialistFleet,
    type SupplyEntry,
} from './fast-skills-lib';
import {
    BANK_MAIN_COM,
    BANK_SIDE_COM,
    BURY_CYCLE_TICKS,
    CERT_DRAGON_BONES_ID,
    CHARGED_GLORY_IDS,
    countNewDigMessages,
    createApproachState,
    createPrayerLoopState,
    DRAGON_BONES_ID,
    EDGEVILLE_BANK_STAND,
    EDGEVILLE_BOOTH_TILE,
    findEdgevilleBanker,
    KIT_GLORY_ID,
    hasEdgevilleKit,
    INITIAL_DIG_CURSOR,
    INITIAL_TRADE_PAIR_STATE,
    INITIAL_TUTORIAL_STATE,
    LUMBRIDGE_HELPER_STAND,
    planEdgevilleApproachTick,
    planInProcessTradeTick,
    planTutorialTick,
    PRAYER_BONES_NEEDED,
    PRAYER_EDGEVILLE_KIT,
    PRAYER_HELPER_COUNT,
    stepPrayerLoop,
    writeRawPacketBurst,
    type DigMessageCursor,
    type NpcRef,
    type PlannedPacket,
    type PlayerRef,
    type PrayerLoopObs,
    type PrayerLoopState,
    type RawPacketWriter,
    type SlotItem,
    type TileCoord,
    type TradeSnapshot,
} from './prayer-edgeville-plan';

export {
    CERT_DRAGON_BONES_ID,
    EDGEVILLE_BANK_STAND,
    PRAYER_BONES_NEEDED,
    PRAYER_EDGEVILLE_KIT,
    PRAYER_HELPER_COUNT,
};

export const LUMBRIDGE_STAND = LUMBRIDGE_HELPER_STAND;
// Legacy runner count retained for rehearse-specialist-cli.ts compatibility; the Edgeville route uses PRAYER_HELPER_COUNT (1).
export const PRAYER_RUNNER_COUNT = 8;

export const PRAYER_SUPPLY_BILL: readonly SupplyEntry[] = [
    { itemId: ITEM_IDS.dragon_bones, item: 'Dragon bones', count: PRAYER_BONES_NEEDED },
];

export const PRAYER_EDGEVILLE_SUPPLY_BILL: readonly SupplyEntry[] = [
    { itemId: KIT_GLORY_ID, item: 'Amulet of glory(1)', count: 1 },
    { itemId: ITEM_IDS.dragon_bones, item: 'Dragon bones', count: PRAYER_BONES_NEEDED },
];

function resolveBankSideComId(): number {
    try {
        return componentId('bank_side:inv');
    } catch {
        return BANK_SIDE_COM;
    }
}

function getRawWriter(s: Session): RawPacketWriter | null {
    const c = (s as { client?: Partial<RawPacketWriter> }).client;
    if (
        c &&
        typeof c.writeOpcode === 'function' &&
        typeof c.out?.p1 === 'function' &&
        typeof c.out?.p2 === 'function'
    ) {
        return c as RawPacketWriter;
    }
    return null;
}

function readPos(s: Session): TileCoord | null {
    const p = playerPos(s);
    return p ? { x: p.worldX, z: p.worldZ, level: p.level ?? 0 } : null;
}

function readInv(s: Session): SlotItem[] {
    return s.sdk.getInventory().map(i => ({ id: i.id, slot: i.slot, count: i.count }));
}

function readNpcs(s: Session): NpcRef[] {
    return s.sdk.getNearbyNpcs().map(n => ({
        index: n.index,
        name: n.name,
        x: (n as { worldX?: number; x: number }).worldX ?? n.x,
        z: (n as { worldZ?: number; z: number }).worldZ ?? n.z,
        distance: n.distance,
        optionsWithIndex: n.optionsWithIndex,
    }));
}

function readTrade(s: Session): TradeSnapshot {
    const t = s.sdk.getTradeState();
    return {
        isOpen: !!t.isOpen,
        screen: t.screen ?? undefined,
        partner: t.partner ?? undefined,
        myAccepted: t.myAccepted,
        partnerAccepted: t.partnerAccepted,
        myOffer: (t.myOffer ?? []).map(o => ({ id: o.id, count: o.count })),
        theirOffer: (t.theirOffer ?? []).map(o => ({ id: o.id, count: o.count })),
    };
}

function findPlayerRef(s: Session, name: string): PlayerRef | undefined {
    const lower = name.toLowerCase();
    const p = s.sdk.getNearbyPlayers().find(x => x.name.toLowerCase() === lower);
    if (!p) return undefined;
    return {
        index: p.index,
        name: p.name,
        x: (p as { worldX?: number; x: number }).worldX ?? p.x,
        z: (p as { worldZ?: number; z: number }).worldZ ?? p.z,
        distance: p.distance,
    };
}

function sawGloryTeleportAck(s: Session, sinceObsId: number, sinceTick: number): boolean {
    const st = s.sdk.getState();
    if ((st?.player?.animId ?? -1) !== -1) return true;
    for (const m of st?.gameMessages ?? []) {
        const fresh = m.observationId !== undefined ? m.observationId > sinceObsId : m.tick > sinceTick;
        if (fresh && /You rub the amulet|Your amulet has/i.test(m.text)) return true;
    }
    return false;
}

function maxGameMsgObsId(s: Session): number {
    return (s.sdk.getState()?.gameMessages ?? []).reduce((mx, m) => Math.max(mx, m.observationId ?? 0), 0);
}

/** Dispatches a single PlannedPacket via Session.direct (fallback when raw writer is unavailable or in safe bank mode). */
async function sendPacketViaDirect(s: Session, pkt: PlannedPacket, bankSideComId: number): Promise<void> {
    switch (pkt.kind) {
        case 'acceptDesign':
            await s.direct({ type: 'acceptCharacterDesign', reason: 'SDK' });
            return;
        case 'resumePause':
            await s.direct({ type: 'clickDialogOption', optionIndex: 0, reason: 'SDK' });
            return;
        case 'ifButton':
            await s.direct({ type: 'clickComponent', componentId: pkt.componentId, reason: 'SDK' });
            return;
        case 'closeModal':
            await s.direct({ type: 'closeModal', reason: 'SDK' });
            return;
        case 'opNpc':
            await s.direct({ type: 'interactNpc', npcIndex: pkt.npcIndex, optionIndex: pkt.option, reason: 'SDK' });
            return;
        case 'opPlayer':
            await s.direct({ type: 'interactPlayer', playerIndex: pkt.playerIndex, optionIndex: pkt.option, reason: 'SDK' });
            return;
        case 'opHeld':
            if (pkt.op === 5) await s.direct({ type: 'dropItem', slot: pkt.slot, reason: 'SDK' });
            else await s.direct({ type: 'useInventoryItem', slot: pkt.slot, optionIndex: pkt.op, reason: 'SDK' });
            return;
        case 'invButton4':
            if (pkt.comId === BANK_SIDE_COM || pkt.comId === bankSideComId) {
                await s.direct({ type: 'bankDeposit', slot: pkt.slot, amount: -1, reason: 'SDK' });
            } else if (pkt.comId === BANK_MAIN_COM) {
                await s.direct({ type: 'bankWithdraw', slot: pkt.slot, amount: -1, reason: 'SDK' });
            } else {
                await s.direct({ type: 'clickComponentWithOption', componentId: pkt.comId, optionIndex: 4, slot: pkt.slot, reason: 'SDK' });
            }
            return;
        case 'moveGameClick': {
            const dest = pkt.waypoints[pkt.waypoints.length - 1]!;
            await s.direct({ type: 'walkTo', x: dest.x, z: dest.z, running: pkt.ctrlHeld === 1, reason: 'SDK' });
            return;
        }
    }
}

/**
 * Synchronously writes raw bursts immediately inside onTick (zero microtask delay, single flush),
 * falling back to Session.direct for acceptDesign, safe-mode SDK calls, or sessions without raw writers.
 */
function dispatchBurstFirst(
    s: Session,
    packets: readonly PlannedPacket[],
    bankSideComId: number,
    preferDirect = false,
): void {
    if (!packets.length) return;
    const writer = preferDirect ? null : getRawWriter(s);
    const hasAcceptDesign = packets.some(p => p.kind === 'acceptDesign');
    if (writer && !hasAcceptDesign) {
        writeRawPacketBurst(
            writer,
            packets as readonly Exclude<PlannedPacket, { readonly kind: 'acceptDesign' }>[],
            { bankSideComId },
        );
        return;
    }
    void (async () => {
        for (let i = 0; i < packets.length; i++) {
            const p = packets[i]!;
            if (p.kind === 'acceptDesign' || !writer) {
                await sendPacketViaDirect(s, p, bankSideComId);
            } else {
                writeRawPacketBurst(
                    writer,
                    packets.slice(i) as readonly Exclude<PlannedPacket, { readonly kind: 'acceptDesign' }>[],
                    { bankSideComId },
                );
                return;
            }
        }
    })().catch(() => {});
}

function clickEdgevilleBoothFallback(s: Session): void {
    const booth = s.sdk
        .getNearbyLocs()
        .find(l => l.id === EDGEVILLE_BOOTH_TILE.id && l.x === EDGEVILLE_BOOTH_TILE.x && l.z === EDGEVILLE_BOOTH_TILE.z);
    const op = booth?.optionsWithIndex?.find(o => /use-quickly/i.test(o.text))?.opIndex ?? 2;
    void s
        .direct({
            type: 'interactLoc',
            x: booth?.x ?? EDGEVILLE_BOOTH_TILE.x,
            z: booth?.z ?? EDGEVILLE_BOOTH_TILE.z,
            locId: booth?.id ?? EDGEVILLE_BOOTH_TILE.id,
            optionIndex: op,
            reason: 'SDK',
        })
        .catch(() => {});
}

/** Backwards-compatible helper preserved for unit tests; buries held bones at exact 2-tick cadence. */
export async function buryAllBones(spec: Session, target: number, deadline: number): Promise<void> {
    while (spec.tick() < deadline) {
        if (skillLevel(spec, 'Prayer') >= target) return;
        const bones = spec.sdk.getInventory().filter(i => i.id === DRAGON_BONES_ID);
        if (!bones.length) return;
        const beforeCount = bones.length;
        const sentAt = spec.tick();
        await spec.direct({ type: 'useInventoryItem', slot: bones[0]!.slot, optionIndex: 1, reason: 'SDK' });
        await waitUntil(
            spec,
            () => spec.sdk.getInventory().filter(i => i.id === DRAGON_BONES_ID).length < beforeCount || spec.tick() >= deadline,
            { timeoutTicks: 3 },
        );
        const early = sentAt + BURY_CYCLE_TICKS - spec.tick();
        if (early > 0 && spec.sdk.getInventory().some(i => i.id === DRAGON_BONES_ID) && skillLevel(spec, 'Prayer') < target) {
            await waitTicks(spec, early);
        }
    }
    throw Error('prayer burying exceeded cap');
}

/** Phase 1A: 2-tick Tutorial Island skip + 3 starter drops on tick 2, fired first inside onTick. */
async function skipTutorialEdgevilleFast(spec: Session, deadline: number, bankSideComId: number): Promise<void> {
    const ready = await waitUntil(spec, () => !!playerPos(spec), { timeoutTicks: 20 });
    if (!ready) throw Error('tutorial start player state unobserved');
    let state = INITIAL_TUTORIAL_STATE;
    let done = false;
    let lastTick = -1;

    const step = () => {
        if (done) return;
        const t = spec.tick();
        if (t === lastTick) return;
        lastTick = t;
        const st = spec.sdk.getState();
        const d = st?.dialog;
        const guide = spec.sdk.findNearbyNpc(/^runescape guide$/i);
        const client = (spec as { client?: { chatModalId?: number } }).client;
        const res = planTutorialTick(
            {
                tick: t,
                pos: readPos(spec),
                modalOpen: !!st?.modalOpen,
                modalInterface: st?.modalInterface ?? -1,
                dialogOpen: !!d?.isOpen,
                dialogWaiting: !!d?.isWaiting,
                dialogText: currentDialogText((spec as { client?: any }).client, st),
                dialogHasYesSkip: !!d?.options?.some((o: { text?: string }) => /yes please/i.test(o.text ?? '')),
                chatModalId: typeof client?.chatModalId === 'number' ? client.chatModalId : undefined,
                guideNpcIndex: guide?.index,
            },
            state,
        );
        state = res.nextState;
        if (res.done) {
            done = true;
            return;
        }
        if (process.env.PRAYER_TRACE) console.log(`T ${t} tutorial at=${readPos(spec)?.x} dialog=${!!d?.isOpen} sent=${res.packets.map(p => p.kind).join(',')}`);
        if (res.packets.length) dispatchBurstFirst(spec, res.packets, bankSideComId);
    };

    const off = spec.onTick(step);
    try {
        step();
        if (!done) {
            await waitUntil(spec, () => done || spec.tick() >= deadline, {
                timeoutTicks: Math.max(1, deadline - spec.tick()),
            });
        }
    } finally {
        off();
    }
    if (!done) throw Error('tutorial skip exceeded cap');
}

/** Phase 1B: Ordinary Lumbridge trade with 1 helper (2t Helper PID with Tick-5 Glory overlap, 3t Spec PID; 0 theft risk). */
async function receiveEdgevilleKitTrade(
    spec: Session,
    helper: Session,
    deadline: number,
    bankSideComId: number,
    minBones: number,
): Promise<{ readonly lastGloryRubTick: number; readonly preRubObsId: number }> {
    let state = INITIAL_TRADE_PAIR_STATE;
    let done = false;
    let lastSpecActTick = -1;
    let lastHelperActTick = -1;
    let preRubObsId = maxGameMsgObsId(spec);

    const step = () => {
        if (done) return;
        const stTick = spec.tick();
        const htTick = helper.tick();
        if (stTick === lastSpecActTick && htTick === lastHelperActTick) return;
        const res = planInProcessTradeTick(
            {
                tick: stTick,
                specName: spec.name,
                helperName: helper.name,
                specInv: readInv(spec),
                helperInv: readInv(helper),
                specTrade: readTrade(spec),
                helperTrade: readTrade(helper),
                helperRefFromSpec: findPlayerRef(spec, helper.name),
                specRefFromHelper: findPlayerRef(helper, spec.name),
                specDialogOpen: !!spec.sdk.getState()?.dialog?.isOpen,
                helperDialogOpen: !!helper.sdk.getState()?.dialog?.isOpen,
            },
            state,
            minBones,
        );
        if (!state.gloryRubbedOnOverlap && res.nextState.gloryRubbedOnOverlap) {
            preRubObsId = maxGameMsgObsId(spec);
        }
        state = res.nextState;
        if (process.env.PRAYER_TRACE) console.log(`T ${stTick} trade helperTick=${htTick} open=${spec.sdk.getTradeState().isOpen} screen=${spec.sdk.getTradeState().screen} sent=${res.specPackets.map(p => p.kind).join(',')} helper=${res.helperPackets.map(p => p.kind).join(',')}`);
        if (res.done) {
            done = true;
            return;
        }
        // Only lock the tick once that side actually dispatches, so a 1 ms arrival offset between
        // spec and helper tick packets re-evaluates immediately when the second client catches up.
        if (res.helperPackets.length && htTick !== lastHelperActTick) {
            lastHelperActTick = htTick;
            dispatchBurstFirst(helper, res.helperPackets, bankSideComId);
        }
        if (res.specPackets.length && stTick !== lastSpecActTick) {
            lastSpecActTick = stTick;
            dispatchBurstFirst(spec, res.specPackets, bankSideComId);
        }
    };

    const offSpec = spec.onTick(step);
    const offHelper = helper.onTick(step);
    try {
        step();
        if (!done) {
            await waitUntil(spec, () => done || spec.tick() >= deadline, {
                timeoutTicks: Math.max(1, deadline - spec.tick()),
            });
        }
    } finally {
        offSpec();
        offHelper();
    }
    if (!done) throw Error(`prayer kit trade with ${helper.name} exceeded cap`);
    return { lastGloryRubTick: state.lastGloryRubTick, preRubObsId };
}

/** Phase 1C + Phase 2: Glory -> Edgeville 9-tile run + arrival bank open -> 1-tick look-ahead blind/safe loop to 99. */
async function runEdgevillePrayerLoop(
    spec: Session,
    opts: {
        start: number;
        deadline: number;
        target: number;
        bankSideComId: number;
        lastGloryRubTick: number;
        preRubObsId: number;
    },
): Promise<{
    readonly ok: boolean;
    readonly detail: string;
    readonly ticks: number;
    readonly level: number;
    readonly xp: number;
    readonly loopState: PrayerLoopState;
}> {
    const targetXp = opts.target === 99 ? goalXp() : 0;
    let approach = createApproachState(opts.lastGloryRubTick);
    let inBankPhase = !!spec.sdk.getState()?.bank?.isOpen;
    let loopState = createPrayerLoopState({ targetLevel: opts.target, targetXp });
    let digCursor: DigMessageCursor = INITIAL_DIG_CURSOR;
    let done = false;
    let fatalError: string | null = null;
    let lastTick = -1;
    let rubObsBaseline = opts.preRubObsId;
    let loggedBankArrival = false;

    const trace = (part: string, seen: string, packets: readonly PlannedPacket[]) => {
        if (process.env.PRAYER_TRACE) console.log(`T ${spec.tick() - opts.start} ${part} ${seen} sent=${packets.map(p => p.kind).join(',')}`);
    };

    const onTickFirst = () => {
        if (done || fatalError !== null) return;
        const t = spec.tick();
        if (t === lastTick) return;
        lastTick = t;
        const st = spec.sdk.getState();
        digCursor = countNewDigMessages(st?.gameMessages, digCursor);

        const lvl = skillLevel(spec, 'Prayer');
        const xp = skillXp(spec, 'Prayer');
        if (lvl >= opts.target && (targetXp === 0 || xp >= targetXp)) {
            done = true;
            return;
        }

        if (!inBankPhase) {
            const d = st?.dialog;
            const gloryAcked =
                approach.lastGloryRubTick >= 0
                    ? sawGloryTeleportAck(spec, rubObsBaseline, approach.lastGloryRubTick)
                    : undefined;
            const res = planEdgevilleApproachTick(
                {
                    tick: t,
                    pos: readPos(spec),
                    inv: readInv(spec),
                    bankOpen: !!st?.bank?.isOpen,
                    dialogOpen: !!d?.isOpen,
                    dialogHasEdgeville: !!d?.options?.some((o: { text?: string }) => /edgeville/i.test(o.text ?? '')),
                    gloryRubAcked: gloryAcked,
                    nearbyNpcs: readNpcs(spec),
                },
                approach,
            );
            if (res.nextState.lastGloryRubTick !== approach.lastGloryRubTick) {
                rubObsBaseline = maxGameMsgObsId(spec);
            }
            approach = res.nextState;
            const at = readPos(spec);
            trace('walk', `at=${at?.x},${at?.z} pack=${readInv(spec).length} bank=${!!st?.bank?.isOpen}`, res.packets);
            if (!res.done) {
                if (res.packets.length) dispatchBurstFirst(spec, res.packets, opts.bankSideComId);
                else if (res.useBoothFallback) clickEdgevilleBoothFallback(spec);
                return;
            }
            inBankPhase = true;
            if (!loggedBankArrival) {
                loggedBankArrival = true;
                logPhase(spec, opts.start, 'prayer_edgeville_bank_open');
            }
        }

        const banker = findEdgevilleBanker(readNpcs(spec));
        const bankObs = typeof spec.bankObservation === 'function' ? spec.bankObservation() : null;
        const rawBankItems = st?.bank?.items as readonly SlotItem[] | undefined;
        const bankItems =
            rawBankItems && rawBankItems.length > 0
                ? rawBankItems.map(i => ({ id: i.id, slot: i.slot, count: i.count }))
                : bankObs
                  ? bankObs.items.map((i, slot) => ({ id: i.id, slot, count: i.count }))
                  : undefined;

        const obs: PrayerLoopObs = {
            tick: t,
            pos: readPos(spec),
            prayerLevel: lvl,
            prayerXp: xp,
            inv: readInv(spec),
            bankOpen: !!st?.bank?.isOpen,
            bankItems,
            bankObserved: !!bankObs || (!!rawBankItems && rawBankItems.length > 0),
            digMsgSeq: digCursor.seq,
            bankerNpcIndex: banker?.index,
        };
        const step = stepPrayerLoop(loopState, obs);
        const before = loopState;
        loopState = step.nextState;
        if (loopState.blindFailures !== before.blindFailures) console.log(`NOTE bank reload missed t=${t - opts.start} load=${loopState.reloadsCompleted + 1} ${loopState.lastFailureReason}`);
        trace('loop', `flight=${before.inFlight.kind} pack=${obs.inv.length} bank=${obs.bankOpen} xp=${xp}`, step.packets);
        if (step.error) {
            fatalError = step.error;
            return;
        }
        if (step.done) {
            done = true;
            return;
        }
        if (step.packets.length) {
            // In safe mode, fall back to Session.direct for bank deposit/withdraw/close so even a component-ID mismatch recovers.
            const preferDirect =
                loopState.mode === 'safe' &&
                step.packets.some(p => p.kind === 'invButton4' || p.kind === 'closeModal');
            dispatchBurstFirst(spec, step.packets, opts.bankSideComId, preferDirect);
        } else if (step.needBoothOpen) {
            clickEdgevilleBoothFallback(spec);
        }
    };

    const off = spec.onTick(onTickFirst);
    try {
        onTickFirst();
        if (!done && fatalError === null) {
            await waitUntil(spec, () => done || fatalError !== null || spec.tick() >= opts.deadline, {
                timeoutTicks: Math.max(1, opts.deadline - spec.tick()),
            });
        }
    } finally {
        off();
    }

    if (fatalError) throw Error(`prayer edgeville loop failed: ${fatalError}`);

    const level = skillLevel(spec, 'Prayer');
    const xp = skillXp(spec, 'Prayer');
    const pos = playerPos(spec);
    const ok = level >= opts.target && xp >= targetXp;
    const ticks = spec.tick() - opts.start;
    logPhase(
        spec,
        opts.start,
        `prayer_edgeville_done mode=${loopState.mode} reloads=${loopState.reloadsCompleted} late=${loopState.lateClicks} blindFail=${loopState.blindFailures} dropped=${loopState.droppedClicks}`,
    );
    return {
        ok,
        detail: `skill=prayer level=${level} xp=${xp} ticks=${ticks} mode=${loopState.mode} late=${loopState.lateClicks} blindFail=${loopState.blindFailures} at=${pos?.worldX},${pos?.worldZ}`,
        ticks,
        level,
        xp,
        loopState,
    };
}

export async function runPrayerSpecialist(
    spec: Session,
    helpers: readonly Session[],
    opts: { cap: number; target?: number },
): Promise<{ ok: boolean; detail: string; ticks: number; level: number; xp: number }> {
    assertCatalogItems(PRAYER_EDGEVILLE_SUPPLY_BILL);
    if (helpers.length < 1) throw Error('prayer specialist requires at least 1 helper');
    const target = opts.target ?? 99;
    const start = spec.tick();
    const deadline = start + opts.cap;
    const bankSideComId = resolveBankSideComId();
    const helper = helpers[0]!;
    const minBones = target === 99 ? PRAYER_BONES_NEEDED : 1;

    // Position the single kit helper beside Lumbridge spawn in parallel with Tutorial Island skip if not already staged there.
    const helperPosReady = nearTile(helper, LUMBRIDGE_HELPER_STAND.x, LUMBRIDGE_HELPER_STAND.z, 1)
        ? Promise.resolve()
        : navigateWorld(
              helper,
              LUMBRIDGE_HELPER_STAND.x,
              LUMBRIDGE_HELPER_STAND.z,
              0,
              Math.max(10, deadline - helper.tick()),
          );

    await Promise.all([skipTutorialEdgevilleFast(spec, deadline, bankSideComId), helperPosReady]);
    const { lastGloryRubTick, preRubObsId } = await receiveEdgevilleKitTrade(
        spec,
        helper,
        deadline,
        bankSideComId,
        minBones,
    );
    logPhase(spec, start, 'prayer_kit_received');

    const res = await runEdgevillePrayerLoop(spec, {
        start,
        deadline,
        target,
        bankSideComId,
        lastGloryRubTick,
        preRubObsId,
    });
    return { ok: res.ok, detail: res.detail, ticks: res.ticks, level: res.level, xp: res.xp };
}

export async function runPrayerExternal(
    spec: Session,
    supplierNames: readonly string[],
    opts: { cap: number; target?: number },
): Promise<{ ok: boolean; detail: string; ticks: number; level: number; xp: number }> {
    assertCatalogItems(PRAYER_EDGEVILLE_SUPPLY_BILL);
    if (!supplierNames.length) throw Error('prayer external mode requires at least 1 supplier');
    const target = opts.target ?? 99;
    const start = spec.tick();
    const deadline = start + opts.cap;
    const bankSideComId = resolveBankSideComId();
    const minBones = target === 99 ? PRAYER_BONES_NEEDED : 1;

    await skipTutorialEdgevilleFast(spec, deadline, bankSideComId);
    if (!nearTile(spec, LUMBRIDGE_COURTYARD.x, LUMBRIDGE_COURTYARD.z, 2)) {
        await navigateWorld(spec, LUMBRIDGE_COURTYARD.x, LUMBRIDGE_COURTYARD.z, 0, Math.max(10, deadline - spec.tick()));
    }

    const keepIds = new Set<number>([...CHARGED_GLORY_IDS, CERT_DRAGON_BONES_ID, DRAGON_BONES_ID]);
    const cooldowns = new Map<string, number>();
    const lastTradedTick = new Map<string, number>();
    while (!hasEdgevilleKit(readInv(spec), minBones) && spec.tick() < deadline) {
        await fastTradeExternalReceive(spec, supplierNames, {
            acceptOffer: offer => {
                const hasGlory = offer.some(o => CHARGED_GLORY_IDS.includes(o.id)) || countItem(spec.sdk.getInventory(), KIT_GLORY_ID) > 0;
                const hasNotes = offer.some(o => o.id === CERT_DRAGON_BONES_ID && o.count >= minBones);
                return hasGlory && hasNotes;
            },
            dropUnwanted: keepIds,
            minFreeSlots: 4,
            deadlineTick: deadline,
            maxDistance: 4,
            cooldownTicks: 20,
            cooldowns,
            lastTradedTick,
            canStand: p =>
                Math.max(
                    Math.abs((p.worldX ?? p.x) - LUMBRIDGE_COURTYARD.x),
                    Math.abs((p.worldZ ?? p.z) - LUMBRIDGE_COURTYARD.z),
                ) <= 3,
        });
    }
    if (!hasEdgevilleKit(readInv(spec), minBones)) {
        throw Error('prayer external supplier did not deliver a charged glory and noted dragon bones');
    }
    logPhase(spec, start, 'prayer_kit_received');

    const res = await runEdgevillePrayerLoop(spec, {
        start,
        deadline,
        target,
        bankSideComId,
        lastGloryRubTick: -10,
        preRubObsId: maxGameMsgObsId(spec),
    });
    return { ok: res.ok, detail: res.detail, ticks: res.ticks, level: res.level, xp: res.xp };
}

/**
 * Plays both sides of the trade in one program. The worker log holds the START, LOGOUT and RESULT of the account alone
 * (successfulWorkerLog reads them). Both log out at the same tick: one after the other cost the account up to 9 ticks
 * (hosted run 53028147339).
 */
async function runPrayerWithSupplier(account: string, supplier: string, opts: { cap: number; target?: number }): Promise<never> {
    const supplierLog = (line: string): void => { if (!/^START |^RELEASE |^LOGOUT |^RESULT /.test(line)) console.log(`SUPPLIER ${line}`); };
    const helper = await openBot(supplier, { log: supplierLog, onStop: async () => {}, onSessionEnd: async () => {} });
    let spec: Session | null = null, ok = false, detail = 'the account did not log in', final = false;
    try {
        // The supplier waits tick by tick during the second login: with no open wait, a practice tick stands still for 2 s.
        let arrived = false;
        const idle = (async () => { while (!arrived) await waitTicks(helper, 1); })().catch(() => {});
        try { spec = await openBot(account); } finally { arrived = true; }
        void idle;
        ({ ok, detail } = await runPrayerSpecialist(spec, [helper], opts));
    } catch (error) {
        ok = false;
        detail = error instanceof Error ? error.message : String(error);
        console.log(`SPECIALIST_ERROR ${detail}`);
    } finally {
        const helperOut = settle([helper], true, 'supplier complete', { log: supplierLog });
        if (spec) final = await settle([spec], ok, detail);
        else console.log(`RESULT fail ${detail}`);
        await helperOut;
    }
    process.exit(final ? 0 : 1);
}

if (import.meta.main) {
    // The account drops used glories. The pick-up helper of the bot ran after them and cost 15 ticks (hosted run 53026841389).
    process.env.LOOT_WATCH ??= '0';
    const cfg = parseSpecialistArgs(process.argv.slice(2), process.env, {
        cap: 1350,
        target: 99,
        defaultHelpers: PRAYER_HELPER_COUNT,
    });
    const externalSuppliers = parseExternalSuppliers(cfg.env);
    // A live launch names its helper in SUPPLIER. This program plays both sides of the trade: a separate supplier costs ticks.
    if (externalSuppliers.length > 0 && cfg.env.SUPPLIER_EXTERNAL !== '1') {
        await runPrayerWithSupplier(cfg.account, externalSuppliers[0]!, { cap: cfg.cap, target: cfg.target });
    } else if (externalSuppliers.length > 0) {
        await withSingleSpecialist(cfg.account, spec =>
            runPrayerExternal(spec, externalSuppliers, { cap: cfg.cap, target: cfg.target }),
        );
    } else {
        await withSpecialistFleet(cfg.account, cfg.helpers, (spec, helpers) =>
            runPrayerSpecialist(spec, helpers, { cap: cfg.cap, target: cfg.target }),
        );
    }
}

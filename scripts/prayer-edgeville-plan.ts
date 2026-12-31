// Pure route constants, wire encoders, and 1-tick look-ahead state machine for the normal 1-to-99 Prayer route:
// Tutorial Island skip -> Lumbridge ordinary trade (Glory(1) + 555 noted dragon bones) -> Edgeville Bank bank reloads of one tick.
// Zero vendor/ or packages/workers/ imports so unit tests run standalone without a game server.

// Engine & content truth (server/engine/src/engine/entity/Player.ts:79-89, WorldConfig.ts:103, bones.obj:83, bury_bone.rs2:10).
export const PRAYER_LEVEL_99_XP = 998_458;
export const DRAGON_BONE_XP = 1_800; // 720 tenths * 25x
export const PRAYER_BONES_NEEDED = 555; // 555 * 1,800 = 999,000 >= 998,458 (554 * 1,800 = 997,200)
export const BURY_CYCLE_TICKS = 2; // p_delay(0) clears in processPlayers after processClientsIn
export const USER_EVENT_LIMIT = 5; // ClientGameProtCategory.USER_EVENT.limit (NetworkPlayer.ts:70)
export const GLORY_TELEPORT_TICKS = 4; // p_delay(1) + p_delay(0) (teleport.rs2:65-68)

// Rev-289 item IDs (knowledge/items.json, tutorial.rs2:339-360).
export const DRAGON_BONES_ID = 536;
export const CERT_DRAGON_BONES_ID = 537;
export const GLORY_4_ID = 1712;
export const GLORY_3_ID = 1710;
export const GLORY_2_ID = 1708;
export const GLORY_1_ID = 1706;
/** The kit needs one teleport, so the amulet with one charge does the job. */
export const KIT_GLORY_ID = GLORY_1_ID;
export const CHARGED_GLORY_IDS: readonly number[] = [GLORY_4_ID, GLORY_3_ID, GLORY_2_ID, GLORY_1_ID];
export const COINS_ID = 995; // 25 coins placed in bank slot 0 by tutorial.rs2:360
export const DEFAULT_BANK_BONE_SLOT = 1; // Slot 0 holds 25 coins; deposited dragon bones land in slot 1

// Exact 18 starter items granted in slot order 0..17 by @tutorial_complete (tutorial.rs2:339-356).
export const TUTORIAL_STARTER_ITEMS: readonly { readonly slot: number; readonly id: number; readonly name: string }[] = [
    { slot: 0, id: 1351, name: 'bronze_axe' },
    { slot: 1, id: 590, name: 'tinderbox' },
    { slot: 2, id: 303, name: 'net' },
    { slot: 3, id: 315, name: 'shrimp' },
    { slot: 4, id: 1925, name: 'bucket_empty' },
    { slot: 5, id: 1931, name: 'pot_empty' },
    { slot: 6, id: 2309, name: 'bread' },
    { slot: 7, id: 1265, name: 'bronze_pickaxe' },
    { slot: 8, id: 1205, name: 'bronze_dagger' },
    { slot: 9, id: 1277, name: 'bronze_sword' },
    { slot: 10, id: 1171, name: 'wooden_shield' },
    { slot: 11, id: 841, name: 'shortbow' },
    { slot: 12, id: 882, name: 'bronze_arrow' },
    { slot: 13, id: 556, name: 'airrune' },
    { slot: 14, id: 558, name: 'mindrune' },
    { slot: 15, id: 555, name: 'waterrune' },
    { slot: 16, id: 557, name: 'earthrune' },
    { slot: 17, id: 559, name: 'bodyrune' },
] as const;

// Rev-289 interface component IDs.
export const PLAYER_KIT_MODAL = 3559;
export const SKIP_TUTORIAL_YES_COM = 2461; // multi2:com_1 ("Yes please.", runescape_guide.rs2:13)
export const GLORY_EDGEVILLE_COM = 2494; // multi5:com_1 ("Edgeville.", amulet_of_glory.rs2:13)
export const INVENTORY_COM = 3214; // inventory:inv
export const BANK_SIDE_COM = 2006; // bank_side:inv (packages/core/src/deposit.ts:59)
export const BANK_MAIN_MODAL = 5292; // bank_main
export const BANK_MAIN_COM = 5382; // bank_main:inv
export const TRADE_OFFER_INV_COM = 3322; // tradeside:inv
export const TRADE_MAIN_ACCEPT_COM = 3420; // trademain:accept
export const TRADE_CONFIRM_ACCEPT_COM = 3546; // tradeconfirm:accept

// Rev-289 client protocol opcodes (server/engine/src/network/game/client/ClientGameProt.ts).
export const PROTO = {
    OPHELD1: 76,
    OPHELD4: 191,
    OPHELD5: 79,
    INV_BUTTON4: 248,
    OPNPC1: 252,
    OPNPC3: 178,
    OPPLAYER4: 189,
    IF_BUTTON: 86,
    RESUME_PAUSEBUTTON: 166,
    CLOSE_MODAL: 93,
    MOVE_GAMECLICK: 234,
} as const;

// Map coordinates (server/content/maps/m48_54.jm2, tutorial.rs2:337, amulet_of_glory.rs2:31).
export const LUMBRIDGE_SPAWN = { x: 3222, z: 3222, level: 0 } as const;
export const LUMBRIDGE_HELPER_STAND = { x: 3222, z: 3223, level: 0 } as const;
export const EDGEVILLE_GLORY_LANDING = { x: 3087, z: 3496, level: 0 } as const;
export const EDGEVILLE_BANK_STAND = { x: 3094, z: 3491, level: 0 } as const;
export const EDGEVILLE_BANKER_TILE = { x: 3096, z: 3491, level: 0 } as const; // banker2 (type 495), m48_54.jm2:8453
export const EDGEVILLE_BOOTH_TILE = { x: 3095, z: 3491, id: 2213 } as const; // bankbooth, m48_54.jm2:6375

// Shortest legal 9-tile (5 running ticks) path from Glory landing (3087,3496) through open doors (3091,3490..3491)
// to (3094,3491) avoiding diagonal ruin wall 1854 at (3090,3493) and bank west wall 1902 at (3091,3492).
export const EDGEVILLE_WALK_WAYPOINTS: readonly { readonly x: number; readonly z: number }[] = [
    { x: 3089, z: 3494 },
    { x: 3089, z: 3492 },
    { x: 3090, z: 3491 },
    { x: 3094, z: 3491 },
] as const;

export const PRAYER_HELPER_COUNT = 1;

export interface PrayerKitPlan {
    readonly give: readonly { readonly id: number; readonly count: number }[];
    readonly returnIds: readonly number[];
}

export const PRAYER_EDGEVILLE_KIT: PrayerKitPlan = {
    give: [
        { id: KIT_GLORY_ID, count: 1 },
        { id: CERT_DRAGON_BONES_ID, count: PRAYER_BONES_NEEDED },
    ],
    returnIds: [],
};

// Pure accounting for both kit-handoff options (Instruction 2).
export interface HandoffMethodSummary {
    readonly method: 'ordinary-trade' | 'ground-pickup';
    readonly handoffTicksMin: number;
    readonly handoffTicksMax: number;
    readonly startTicksMin: number;
    readonly startTicksMax: number;
    readonly totalTicksMin: number;
    readonly totalTicksMax: number;
    readonly strangerTheftRisk: boolean;
    readonly chosen: boolean;
    readonly note: string;
}

export function bonesRemainingForTarget(currentXp: number, targetXp = PRAYER_LEVEL_99_XP): number {
    if (currentXp >= targetXp) return 0;
    return Math.ceil((targetXp - currentXp) / DRAGON_BONE_XP);
}

/** Exact server playtime stamp when level 99 XP lands in processPlayers (World.ts:1376,1933, Player.ts:2134). */
export function estimateRouteTicks(startTicks: number, totalBones = PRAYER_BONES_NEEDED, reloadLossTicks = 1): number {
    if (totalBones <= 0) return startTicks;
    const reloads = Math.floor((totalBones - 1) / 28);
    return startTicks + totalBones * BURY_CYCLE_TICKS + reloads * reloadLossTicks;
}

export function computeHandoffComparison(): readonly HandoffMethodSummary[] {
    return [
        {
            method: 'ordinary-trade',
            handoffTicksMin: 2,
            handoffTicksMax: 3,
            startTicksMin: 13,
            startTicksMax: 14,
            totalTicksMin: estimateRouteTicks(13, PRAYER_BONES_NEEDED, 1),
            totalTicksMax: estimateRouteTicks(14, PRAYER_BONES_NEEDED, 1),
            strangerTheftRisk: false,
            chosen: true,
            note: 'Named-partner trade at (3222,3222): 2t (1,142t total) when helper has PID via Tick-5 confirm+rub overlap, 3t (1,143t) when spec has PID; zero stranger theft risk.',
        },
        {
            method: 'ground-pickup',
            handoffTicksMin: 2,
            handoffTicksMax: 2,
            startTicksMin: 13,
            startTicksMax: 13,
            totalTicksMin: estimateRouteTicks(13, PRAYER_BONES_NEEDED, 1),
            totalTicksMax: estimateRouteTicks(13, PRAYER_BONES_NEEDED, 1),
            strangerTheftRisk: true,
            chosen: false,
            note: 'Pre-drop on (3222,3222) >=100t early (objRevealTicks=100, World.ts:3110): 2t pickup (1,142t), but items become public on Lumbridge spawn and any stranger can steal Glory(4) + 555 noted bones.',
        },
    ];
}

// Wire-level packet descriptors emitted by every pure decision function.
export type PlannedPacket =
    | { readonly kind: 'acceptDesign' }
    | { readonly kind: 'resumePause'; readonly modalId?: number }
    | { readonly kind: 'ifButton'; readonly componentId: number }
    | { readonly kind: 'closeModal' }
    | { readonly kind: 'opNpc'; readonly npcIndex: number; readonly option: 1 | 3 }
    | { readonly kind: 'opPlayer'; readonly playerIndex: number; readonly option: 4 }
    | { readonly kind: 'opHeld'; readonly op: 1 | 4 | 5; readonly objId: number; readonly slot: number; readonly comId?: number }
    | { readonly kind: 'invButton4'; readonly objId: number; readonly slot: number; readonly comId: number }
    | { readonly kind: 'moveGameClick'; readonly ctrlHeld: 0 | 1; readonly waypoints: readonly { readonly x: number; readonly z: number }[] };

export function countUserEvents(packets: readonly PlannedPacket[]): number {
    let total = 0;
    for (const p of packets) {
        // acceptDesign sends IDK_SAVEDESIGN + IF_BUTTON(player_kit:accept) = 2 user events.
        total += p.kind === 'acceptDesign' ? 2 : 1;
    }
    return total;
}

export interface RawPacketWriter {
    writeOpcode(opcode: number): void;
    out: {
        p1(value: number): void;
        p2(value: number): void;
    };
    flush?(): void;
    chatModalId?: number;
    resumedPauseButton?: boolean;
}

/** Encodes one packet (other than acceptDesign) into its exact rev-289 opcode + payload bytes. */
export function encodePlannedPacket(
    packet: Exclude<PlannedPacket, { readonly kind: 'acceptDesign' }>,
    fallbackModalId = 0,
): { readonly opcode: number; readonly bytes: readonly number[] } {
    const p2 = (v: number): [number, number] => [(v >> 8) & 0xff, v & 0xff];
    switch (packet.kind) {
        case 'resumePause':
            return { opcode: PROTO.RESUME_PAUSEBUTTON, bytes: p2(packet.modalId ?? fallbackModalId) };
        case 'ifButton':
            return { opcode: PROTO.IF_BUTTON, bytes: p2(packet.componentId) };
        case 'closeModal':
            return { opcode: PROTO.CLOSE_MODAL, bytes: [] };
        case 'opNpc':
            return { opcode: packet.option === 1 ? PROTO.OPNPC1 : PROTO.OPNPC3, bytes: p2(packet.npcIndex) };
        case 'opPlayer':
            return { opcode: PROTO.OPPLAYER4, bytes: p2(packet.playerIndex) };
        case 'opHeld': {
            const opcode = packet.op === 1 ? PROTO.OPHELD1 : packet.op === 4 ? PROTO.OPHELD4 : PROTO.OPHELD5;
            return { opcode, bytes: [...p2(packet.objId), ...p2(packet.slot), ...p2(packet.comId ?? INVENTORY_COM)] };
        }
        case 'invButton4':
            return { opcode: PROTO.INV_BUTTON4, bytes: [...p2(packet.objId), ...p2(packet.slot), ...p2(packet.comId)] };
        case 'moveGameClick': {
            const wps = packet.waypoints;
            if (!wps.length || wps.length > 25) throw Error(`invalid moveGameClick waypoints length=${wps.length}`);
            const first = wps[0]!;
            const payload: number[] = [packet.ctrlHeld, ...p2(first.x), ...p2(first.z)];
            for (let i = 1; i < wps.length; i++) {
                const dx = wps[i]!.x - first.x;
                const dz = wps[i]!.z - first.z;
                if (dx < -128 || dx > 127 || dz < -128 || dz > 127) {
                    throw Error(`moveGameClick delta out of signed byte range: dx=${dx} dz=${dz}`);
                }
                payload.push(dx & 0xff, dz & 0xff);
            }
            return { opcode: PROTO.MOVE_GAMECLICK, bytes: [payload.length, ...payload] };
        }
    }
}

/** Synchronously writes a burst of raw packets and flushes once. Returns false if any packet requires acceptDesign. */
export function writeRawPacketBurst(
    writer: RawPacketWriter,
    packets: readonly Exclude<PlannedPacket, { readonly kind: 'acceptDesign' }>[],
    opts: { bankSideComId?: number } = {},
): number {
    if (!packets.length) return 0;
    const modalId = typeof writer.chatModalId === 'number' && writer.chatModalId >= 0 ? writer.chatModalId : 0;
    let wrote = 0;
    let lastWasResume = false;
    for (const rawPkt of packets) {
        const pkt =
            rawPkt.kind === 'invButton4' && rawPkt.comId === BANK_SIDE_COM && opts.bankSideComId !== undefined
                ? { ...rawPkt, comId: opts.bankSideComId }
                : rawPkt;
        const { opcode, bytes } = encodePlannedPacket(pkt, modalId);
        writer.writeOpcode(opcode);
        for (let i = 0; i < bytes.length; i++) writer.out.p1(bytes[i]!);
        lastWasResume = pkt.kind === 'resumePause';
        wrote++;
    }
    if (lastWasResume) writer.resumedPauseButton = true;
    writer.flush?.();
    return wrote;
}

// Shared observation types for pure planners.
export interface SlotItem {
    readonly id: number;
    readonly slot: number;
    readonly count: number;
}

export interface TileCoord {
    readonly x: number;
    readonly z: number;
    readonly level: number;
}

export interface NpcRef {
    readonly index: number;
    readonly name: string;
    readonly x: number;
    readonly z: number;
    readonly distance?: number;
    readonly optionsWithIndex?: readonly { readonly text: string; readonly opIndex: number }[];
}

export interface PlayerRef {
    readonly index: number;
    readonly name: string;
    readonly x: number;
    readonly z: number;
    readonly distance?: number;
}

export interface TradeSnapshot {
    readonly isOpen: boolean;
    readonly screen?: 'offer' | 'confirm' | string;
    readonly partner?: string;
    readonly myAccepted?: boolean;
    readonly partnerAccepted?: boolean;
    readonly myOffer: readonly { readonly id: number; readonly count: number }[];
    readonly theirOffer: readonly { readonly id: number; readonly count: number }[];
}

export interface GameMessageLike {
    readonly text: string;
    readonly tick?: number;
    readonly observationId?: number;
}

export function onStarterIslandCoord(pos: TileCoord | null | undefined): boolean {
    return !!pos && pos.x >= 3050 && pos.x <= 3160 && pos.z >= 3050 && pos.z <= 3140;
}

export function inEdgeville(pos: TileCoord | null | undefined): boolean {
    return !!pos && pos.level === 0 && pos.x >= 3075 && pos.x <= 3105 && pos.z >= 3480 && pos.z <= 3510;
}

export function planJunkDropSlots(
    inv: readonly SlotItem[],
    keepIds: ReadonlySet<number>,
    maxDrops: number,
    skipSlots?: ReadonlySet<number>,
): readonly { readonly slot: number; readonly id: number }[] {
    if (maxDrops <= 0) return [];
    return [...inv]
        .filter(item => !keepIds.has(item.id) && !skipSlots?.has(item.slot))
        .sort((a, b) => a.slot - b.slot)
        .slice(0, maxDrops)
        .map(item => ({ slot: item.slot, id: item.id }));
}

export function predictFirstFreeSlot(inv: readonly SlotItem[], droppedThisOrPriorTick: readonly number[] = []): number {
    const occupied = new Set<number>(inv.map(i => i.slot));
    for (const s of droppedThisOrPriorTick) occupied.delete(s);
    for (let slot = 0; slot < 28; slot++) {
        if (!occupied.has(slot)) return slot;
    }
    return -1;
}

export function firstFreeBankSlot(bankItems: readonly SlotItem[] | undefined): number {
    if (!bankItems) return DEFAULT_BANK_BONE_SLOT;
    const occupied = new Set<number>(bankItems.filter(i => i.count > 0).map(i => i.slot));
    for (let slot = 0; slot < 500; slot++) {
        if (!occupied.has(slot)) return slot;
    }
    return DEFAULT_BANK_BONE_SLOT;
}

export function findEdgevilleBanker(npcs: readonly NpcRef[]): NpcRef | undefined {
    const bankers = npcs.filter(n => {
        if (!/banker/i.test(n.name)) return false;
        if (n.optionsWithIndex && !n.optionsWithIndex.some(o => /^bank$/i.test(o.text) && o.opIndex === 3)) return false;
        return Math.max(Math.abs(n.x - EDGEVILLE_BANKER_TILE.x), Math.abs(n.z - EDGEVILLE_BANKER_TILE.z)) <= 4;
    });
    if (!bankers.length) return undefined;
    bankers.sort((a, b) => {
        const aExact = a.x === EDGEVILLE_BANKER_TILE.x && a.z === EDGEVILLE_BANKER_TILE.z ? 0 : 1;
        const bExact = b.x === EDGEVILLE_BANKER_TILE.x && b.z === EDGEVILLE_BANKER_TILE.z ? 0 : 1;
        if (aExact !== bExact) return aExact - bExact;
        const da = Math.abs(a.x - EDGEVILLE_BANK_STAND.x) + Math.abs(a.z - EDGEVILLE_BANK_STAND.z);
        const db = Math.abs(b.x - EDGEVILLE_BANK_STAND.x) + Math.abs(b.z - EDGEVILLE_BANK_STAND.z);
        return da - db || a.index - b.index;
    });
    return bankers[0];
}

export interface DigMessageCursor {
    readonly lastObsId: number;
    readonly seq: number;
    readonly seenCountWithoutId: number;
}

export const INITIAL_DIG_CURSOR: DigMessageCursor = { lastObsId: -1, seq: 0, seenCountWithoutId: 0 };

const DIG_MSG_RE = /^You dig a hole in the ground/i;

/** Monotonically advances a dig-message counter without plateauing when gameMessages is a ring buffer. */
export function countNewDigMessages(
    messages: readonly GameMessageLike[] | undefined,
    cursor: DigMessageCursor,
): DigMessageCursor {
    if (!messages?.length) return cursor;
    let lastObsId = cursor.lastObsId;
    let seq = cursor.seq;
    let noIdMatches = 0;
    let sawObsId = false;
    for (let i = 0; i < messages.length; i++) {
        const m = messages[i]!;
        if (!DIG_MSG_RE.test(m.text)) continue;
        if (typeof m.observationId === 'number') {
            sawObsId = true;
            if (m.observationId > lastObsId) {
                lastObsId = m.observationId;
                seq++;
            }
        } else {
            noIdMatches++;
        }
    }
    if (!sawObsId && noIdMatches > cursor.seenCountWithoutId) {
        seq += noIdMatches - cursor.seenCountWithoutId;
        return { lastObsId, seq, seenCountWithoutId: noIdMatches };
    }
    return { lastObsId, seq, seenCountWithoutId: sawObsId ? cursor.seenCountWithoutId : noIdMatches };
}

// ---------- Phase 1A: Tutorial Island skip (Ticks 1–2) ----------

export interface TutorialObs {
    readonly tick: number;
    readonly pos: TileCoord | null;
    readonly modalOpen: boolean;
    readonly modalInterface: number;
    readonly dialogOpen: boolean;
    readonly dialogWaiting: boolean;
    readonly dialogText: string;
    readonly dialogHasYesSkip: boolean;
    readonly chatModalId?: number;
    readonly guideNpcIndex?: number;
}

export interface TutorialStepState {
    readonly designSent: boolean;
    readonly lastGuideClickTick: number;
    readonly skipBurstTick: number;
}

export const INITIAL_TUTORIAL_STATE: TutorialStepState = {
    designSent: false,
    lastGuideClickTick: -10,
    skipBurstTick: -10,
};

const SKIP_TUTORIAL_RE = /skip the tutorial/i;

/**
 * Tick 1: acceptDesign + OpNpc1(guide).
 * Tick 2: RESUME_PAUSEBUTTON + IF_BUTTON(2461 "Yes please.") + 3x OpHeld5 (drops starter slots 0, 1, 2 at Lumbridge).
 */
export function planTutorialTick(
    obs: TutorialObs,
    state: TutorialStepState,
): { readonly nextState: TutorialStepState; readonly packets: readonly PlannedPacket[]; readonly done: boolean } {
    if (obs.pos && !onStarterIslandCoord(obs.pos)) {
        return { nextState: state, packets: [], done: true };
    }
    if (!obs.pos) return { nextState: state, packets: [], done: false };

    if (obs.modalOpen && obs.modalInterface === PLAYER_KIT_MODAL && !state.designSent) {
        const packets: PlannedPacket[] = [{ kind: 'acceptDesign' }];
        if (obs.guideNpcIndex !== undefined) {
            packets.push({ kind: 'opNpc', npcIndex: obs.guideNpcIndex, option: 1 });
        }
        return {
            nextState: {
                ...state,
                designSent: true,
                lastGuideClickTick: obs.guideNpcIndex !== undefined ? obs.tick : state.lastGuideClickTick,
            },
            packets,
            done: false,
        };
    }

    if (obs.dialogOpen && !obs.dialogWaiting) {
        const drops: PlannedPacket[] = TUTORIAL_STARTER_ITEMS.slice(0, 3).map(item => ({
            kind: 'opHeld',
            op: 5,
            objId: item.id,
            slot: item.slot,
            comId: INVENTORY_COM,
        }));
        if (obs.dialogHasYesSkip) {
            return {
                nextState: { ...state, skipBurstTick: obs.tick },
                packets: [{ kind: 'ifButton', componentId: SKIP_TUTORIAL_YES_COM }, ...drops],
                done: false,
            };
        }
        if (SKIP_TUTORIAL_RE.test(obs.dialogText) && obs.tick - state.skipBurstTick >= 3) {
            return {
                nextState: { ...state, skipBurstTick: obs.tick },
                packets: [
                    { kind: 'resumePause', modalId: obs.chatModalId },
                    { kind: 'ifButton', componentId: SKIP_TUTORIAL_YES_COM },
                    ...drops,
                ],
                done: false,
            };
        }
        return {
            nextState: state,
            packets: [{ kind: 'resumePause', modalId: obs.chatModalId }],
            done: false,
        };
    }

    if (!obs.dialogOpen && obs.guideNpcIndex !== undefined && obs.tick - state.lastGuideClickTick >= 2) {
        return {
            nextState: { ...state, lastGuideClickTick: obs.tick },
            packets: [{ kind: 'opNpc', npcIndex: obs.guideNpcIndex, option: 1 }],
            done: false,
        };
    }

    return { nextState: state, packets: [], done: false };
}

// ---------- Phase 1B: Ordinary Trade at Lumbridge (Ticks 3–4/5, 0 stranger theft risk) ----------

export interface TradePairObs {
    readonly tick: number;
    readonly specName: string;
    readonly helperName: string;
    readonly specInv: readonly SlotItem[];
    readonly helperInv: readonly SlotItem[];
    readonly specTrade: TradeSnapshot;
    readonly helperTrade: TradeSnapshot;
    readonly helperRefFromSpec?: PlayerRef;
    readonly specRefFromHelper?: PlayerRef;
    readonly specDialogOpen: boolean;
    readonly helperDialogOpen: boolean;
}

export interface TradePairState {
    readonly lastOpenReqTick: number;
    readonly gloryRubbedOnOverlap: boolean;
    readonly lastGloryRubTick: number;
}

export const INITIAL_TRADE_PAIR_STATE: TradePairState = {
    lastOpenReqTick: -10,
    gloryRubbedOnOverlap: false,
    lastGloryRubTick: -10,
};

const KIT_KEEP_IDS: ReadonlySet<number> = new Set([
    ...CHARGED_GLORY_IDS,
    CERT_DRAGON_BONES_ID,
    DRAGON_BONES_ID,
]);

export function hasEdgevilleKit(inv: readonly SlotItem[], minBones = PRAYER_BONES_NEEDED): boolean {
    const hasGlory = inv.some(i => CHARGED_GLORY_IDS.includes(i.id));
    let noted = 0;
    for (const i of inv) if (i.id === CERT_DRAGON_BONES_ID) noted += i.count;
    return hasGlory && noted >= minBones;
}

/**
 * Pure 1-tick planner for the Lumbridge ordinary trade between specialist and helper.
 * - Rejects any trade whose partner name does not match the named helper/specialist (zero stranger risk).
 * - Tick 3: spec drops up to 4 starter items + raw OpPlayer4(helper); helper sends raw OpPlayer4(spec) -> opens regardless of PID.
 * - Tick 4: helper offers Glory(1) + 555 noted bones + accepts main + confirm; spec accepts main + confirm.
 * - Tick 5 (Helper PID): helper sends confirm -> completes trade; spec overlaps ONLY OpHeld4(glory, freeSlot) + IfButton(2494)
 *   (no OpHeld5 drops on this tick so a PID reroll cannot close the trade).
 */
export function planInProcessTradeTick(
    obs: TradePairObs,
    state: TradePairState,
    minBones = PRAYER_BONES_NEEDED,
): {
    readonly nextState: TradePairState;
    readonly specPackets: readonly PlannedPacket[];
    readonly helperPackets: readonly PlannedPacket[];
    readonly done: boolean;
} {
    if (hasEdgevilleKit(obs.specInv, minBones)) {
        return { nextState: state, specPackets: [], helperPackets: [], done: true };
    }

    const st = obs.specTrade;
    const ht = obs.helperTrade;
    const helperLower = obs.helperName.toLowerCase();
    const specLower = obs.specName.toLowerCase();

    // Stranger guard: close immediately if either side opened a trade with someone else.
    const specWrongPartner = st.isOpen && !!st.partner && st.partner.toLowerCase() !== helperLower;
    const helperWrongPartner = ht.isOpen && !!ht.partner && ht.partner.toLowerCase() !== specLower;
    if (specWrongPartner || helperWrongPartner) {
        return {
            nextState: { ...state, lastOpenReqTick: -10 },
            specPackets: specWrongPartner ? [{ kind: 'closeModal' }] : [],
            helperPackets: helperWrongPartner ? [{ kind: 'closeModal' }] : [],
            done: false,
        };
    }

    if (!st.isOpen && !ht.isOpen) {
        // Wait if only one client has observed the other on the first arrival tick (1 ms socket skew)
        // so spec does not spend all 5 USER_EVENTs on drops before helper's tick packet arrives.
        if (!!obs.helperRefFromSpec !== !!obs.specRefFromHelper) {
            return { nextState: state, specPackets: [], helperPackets: [], done: false };
        }
        const specPackets: PlannedPacket[] = [];
        const helperPackets: PlannedPacket[] = [];
        const canReq = !!obs.helperRefFromSpec && !!obs.specRefFromHelper && obs.tick - state.lastOpenReqTick >= 2;
        const dropLimit = canReq ? 4 : 5;
        for (const d of planJunkDropSlots(obs.specInv, KIT_KEEP_IDS, dropLimit)) {
            specPackets.push({ kind: 'opHeld', op: 5, objId: d.id, slot: d.slot, comId: INVENTORY_COM });
        }
        if (obs.helperDialogOpen) helperPackets.push({ kind: 'closeModal' });
        if (canReq) {
            // OpHeld5 precedes OpPlayer4 so clearPendingAction() does not wipe the trade target.
            specPackets.push({ kind: 'opPlayer', playerIndex: obs.helperRefFromSpec!.index, option: 4 });
            helperPackets.push({ kind: 'opPlayer', playerIndex: obs.specRefFromHelper!.index, option: 4 });
            return {
                nextState: { ...state, lastOpenReqTick: obs.tick },
                specPackets,
                helperPackets,
                done: false,
            };
        }
        if (obs.specDialogOpen && specPackets.length < USER_EVENT_LIMIT) {
            specPackets.push({ kind: 'closeModal' });
        }
        return { nextState: state, specPackets, helperPackets, done: false };
    }

    // One-sided lag guard: wait 1 tick when only one client has observed the open/closed transition.
    if (st.isOpen !== ht.isOpen) {
        return { nextState: state, specPackets: [], helperPackets: [], done: false };
    }

    // Confirm screen.
    if (st.screen === 'confirm' || ht.screen === 'confirm') {
        const helperPackets: PlannedPacket[] = [];
        const specPackets: PlannedPacket[] = [];
        const helperNeedsConfirm = ht.screen === 'confirm' && !ht.myAccepted;
        const specNeedsConfirm = st.screen === 'confirm' && !st.myAccepted;
        if (helperNeedsConfirm) helperPackets.push({ kind: 'ifButton', componentId: TRADE_CONFIRM_ACCEPT_COM });
        if (specNeedsConfirm) specPackets.push({ kind: 'ifButton', componentId: TRADE_CONFIRM_ACCEPT_COM });

        // Helper PID detected: spec's main+confirm both landed on the prior tick, so helper decodes first on this tick.
        // Send ONLY Glory rub + Edgeville choice (never OpHeld5): if PID rerolls on this exact tick, OpHeld4 checks
        // inv.hasAt(freeSlot, 1706) BEFORE clearPendingAction() and safely no-ops without declining the trade.
        if (!specNeedsConfirm && st.myAccepted && helperNeedsConfirm) {
            const expectedGlorySlot = predictFirstFreeSlot(obs.specInv);
            if (expectedGlorySlot >= 0) {
                specPackets.push(
                    { kind: 'opHeld', op: 4, objId: KIT_GLORY_ID, slot: expectedGlorySlot, comId: INVENTORY_COM },
                    { kind: 'ifButton', componentId: GLORY_EDGEVILLE_COM },
                );
                return {
                    nextState: { ...state, gloryRubbedOnOverlap: true, lastGloryRubTick: obs.tick },
                    specPackets,
                    helperPackets,
                    done: false,
                };
            }
        }
        return { nextState: state, specPackets, helperPackets, done: false };
    }

    // Offer screen (trademain).
    const helperPackets: PlannedPacket[] = [];
    const specPackets: PlannedPacket[] = [];
    const offeredIds = new Set(ht.myOffer.map(o => o.id));
    const gloryItem = !CHARGED_GLORY_IDS.some(id => offeredIds.has(id))
        ? obs.helperInv.find(i => CHARGED_GLORY_IDS.includes(i.id))
        : undefined;
    const bonesItem = !offeredIds.has(CERT_DRAGON_BONES_ID)
        ? obs.helperInv.find(i => i.id === CERT_DRAGON_BONES_ID)
        : undefined;
    if (gloryItem) {
        helperPackets.push({ kind: 'invButton4', objId: gloryItem.id, slot: gloryItem.slot, comId: TRADE_OFFER_INV_COM });
    }
    if (bonesItem) {
        helperPackets.push({ kind: 'invButton4', objId: bonesItem.id, slot: bonesItem.slot, comId: TRADE_OFFER_INV_COM });
    }
    if (!ht.myAccepted) helperPackets.push({ kind: 'ifButton', componentId: TRADE_MAIN_ACCEPT_COM });
    // Helper also pipelines confirm: succeeds same tick when Spec has PID and accepts main+confirm on this tick.
    helperPackets.push({ kind: 'ifButton', componentId: TRADE_CONFIRM_ACCEPT_COM });

    if (!st.myAccepted) specPackets.push({ kind: 'ifButton', componentId: TRADE_MAIN_ACCEPT_COM });
    specPackets.push({ kind: 'ifButton', componentId: TRADE_CONFIRM_ACCEPT_COM });

    return { nextState: state, specPackets, helperPackets, done: false };
}

// ---------- Phase 1C: Glory Teleport -> 9-tile Edgeville Run + Banker Open (Ticks 5–13) ----------

export interface ApproachObs {
    readonly tick: number;
    readonly pos: TileCoord | null;
    readonly inv: readonly SlotItem[];
    readonly bankOpen: boolean;
    readonly dialogOpen: boolean;
    readonly dialogHasEdgeville: boolean;
    readonly gloryRubAcked?: boolean;
    readonly nearbyNpcs: readonly NpcRef[];
}

export interface ApproachState {
    readonly lastGloryRubTick: number;
    readonly rubConfirmed: boolean;
    readonly walkSent: boolean;
    readonly walkSentTick: number;
    readonly bankerClicked: boolean;
    readonly bankerClickTick: number;
    readonly bankerRetries: number;
}

export function createApproachState(lastGloryRubTick = -10): ApproachState {
    return {
        lastGloryRubTick,
        rubConfirmed: false,
        walkSent: false,
        walkSentTick: -10,
        bankerClicked: false,
        bankerClickTick: -10,
        bankerRetries: 0,
    };
}

const BANKING_KEEP_IDS: ReadonlySet<number> = new Set([CERT_DRAGON_BONES_ID, DRAGON_BONES_ID]);

/**
 * Drives ticks 5–13 (or 6–14 after Spec-PID trade):
 * - Before Edgeville: drops up to 3 starter items + Rub Glory + Edgeville choice (2494) in 1 tick.
 * - On landing (3087,3496): drops up to 4 junk (incl. spent Glory(3)) + MOVE_GAMECLICK(ctrl=1, 4 waypoints).
 * - While running: drops up to 5 junk/tick without breaking waypoints (OpHeld5 keeps walk queue intact).
 * - Inside bank (x >= 3091) once junk <= 4: drops remaining junk + raw OPNPC3(banker2) so @openbank fires on arrival tick.
 */
export function planEdgevilleApproachTick(
    obs: ApproachObs,
    state: ApproachState,
): {
    readonly nextState: ApproachState;
    readonly packets: readonly PlannedPacket[];
    readonly useBoothFallback: boolean;
    readonly done: boolean;
} {
    if (obs.bankOpen) {
        return { nextState: state, packets: [], useBoothFallback: false, done: true };
    }
    if (!obs.pos) {
        return { nextState: state, packets: [], useBoothFallback: false, done: false };
    }

    if (!inEdgeville(obs.pos)) {
        if (obs.dialogOpen && obs.dialogHasEdgeville) {
            return {
                nextState: { ...state, lastGloryRubTick: obs.tick, rubConfirmed: true },
                packets: [{ kind: 'ifButton', componentId: GLORY_EDGEVILLE_COM }],
                useBoothFallback: false,
                done: false,
            };
        }
        const confirmed = state.rubConfirmed || obs.gloryRubAcked === true;
        // If an overlap rub on Tick 5 was skipped by a same-tick PID reroll, gloryRubAcked is explicitly false on Tick 6;
        // re-rub immediately instead of waiting out 4 teleport ticks.
        const overlapMissed =
            obs.gloryRubAcked === false &&
            !state.rubConfirmed &&
            state.lastGloryRubTick >= 0 &&
            obs.tick === state.lastGloryRubTick + 1;
        if (!overlapMissed && obs.tick - state.lastGloryRubTick < GLORY_TELEPORT_TICKS) {
            return {
                nextState: confirmed !== state.rubConfirmed ? { ...state, rubConfirmed: confirmed } : state,
                packets: [],
                useBoothFallback: false,
                done: false,
            };
        }
        const glory = obs.inv.find(i => CHARGED_GLORY_IDS.includes(i.id));
        if (!glory) {
            return { nextState: state, packets: [], useBoothFallback: false, done: false };
        }
        const drops = planJunkDropSlots(obs.inv, KIT_KEEP_IDS, 3).map(
            (d): PlannedPacket => ({ kind: 'opHeld', op: 5, objId: d.id, slot: d.slot, comId: INVENTORY_COM }),
        );
        return {
            nextState: { ...state, lastGloryRubTick: obs.tick, rubConfirmed: false },
            packets: [
                ...drops,
                { kind: 'opHeld', op: 4, objId: glory.id, slot: glory.slot, comId: INVENTORY_COM },
                { kind: 'ifButton', componentId: GLORY_EDGEVILLE_COM },
            ],
            useBoothFallback: false,
            done: false,
        };
    }

    // In Edgeville.
    const junk = planJunkDropSlots(obs.inv, BANKING_KEEP_IDS, 28);
    const atStand = obs.pos.x === EDGEVILLE_BANK_STAND.x && obs.pos.z === EDGEVILLE_BANK_STAND.z;
    const banker = findEdgevilleBanker(obs.nearbyNpcs);

    // Tick 9: send exact 9-tile run path + up to 4 junk drops (including spent Glory(3)).
    if (!state.walkSent) {
        const drops = junk.slice(0, 4).map(
            (d): PlannedPacket => ({ kind: 'opHeld', op: 5, objId: d.id, slot: d.slot, comId: INVENTORY_COM }),
        );
        const waypoints = atStand
            ? [{ x: EDGEVILLE_BANK_STAND.x, z: EDGEVILLE_BANK_STAND.z }]
            : obs.pos.x >= 3091
              ? [{ x: EDGEVILLE_BANK_STAND.x, z: EDGEVILLE_BANK_STAND.z }]
              : EDGEVILLE_WALK_WAYPOINTS;
        return {
            nextState: { ...state, walkSent: true, walkSentTick: obs.tick },
            packets: [...drops, { kind: 'moveGameClick', ctrlHeld: 1, waypoints }],
            useBoothFallback: false,
            done: false,
        };
    }

    // Once inside the bank (x >= 3091) and remaining junk fits alongside OpNpc3 (<= 4 drops), click banker2
    // so [apnpc3,_bank_teller] opens the bank on the exact arrival tick (tick 13).
    if (!state.bankerClicked && obs.pos.x >= 3091 && junk.length <= 4 && banker) {
        const drops = junk.map(
            (d): PlannedPacket => ({ kind: 'opHeld', op: 5, objId: d.id, slot: d.slot, comId: INVENTORY_COM }),
        );
        return {
            nextState: { ...state, bankerClicked: true, bankerClickTick: obs.tick },
            packets: [...drops, { kind: 'opNpc', npcIndex: banker.index, option: 3 }],
            useBoothFallback: false,
            done: false,
        };
    }

    // Still dropping junk while running (Ticks 10–11): up to 5 drops/tick without stopping the walk.
    if (junk.length > 0 && !state.bankerClicked) {
        const drops = junk.slice(0, USER_EVENT_LIMIT).map(
            (d): PlannedPacket => ({ kind: 'opHeld', op: 5, objId: d.id, slot: d.slot, comId: INVENTORY_COM }),
        );
        return { nextState: state, packets: drops, useBoothFallback: false, done: false };
    }

    // Recovery if walk stopped short or banker2 click missed.
    const walkElapsed = obs.tick - state.walkSentTick;
    if (!atStand && walkElapsed >= 6) {
        const waypoints = obs.pos.x < 3091 ? EDGEVILLE_WALK_WAYPOINTS : [{ x: EDGEVILLE_BANK_STAND.x, z: EDGEVILLE_BANK_STAND.z }];
        return {
            nextState: { ...state, walkSentTick: obs.tick, bankerClicked: false },
            packets: [{ kind: 'moveGameClick', ctrlHeld: 1, waypoints }],
            useBoothFallback: false,
            done: false,
        };
    }

    if (atStand || (state.bankerClicked && obs.tick - state.bankerClickTick >= 2)) {
        if (state.bankerRetries >= 2 || !banker) {
            return {
                nextState: { ...state, bankerClickTick: obs.tick, bankerRetries: state.bankerRetries + 1 },
                packets: [],
                useBoothFallback: true,
                done: false,
            };
        }
        const drops = junk.slice(0, 4).map(
            (d): PlannedPacket => ({ kind: 'opHeld', op: 5, objId: d.id, slot: d.slot, comId: INVENTORY_COM }),
        );
        return {
            nextState: {
                ...state,
                bankerClicked: true,
                bankerClickTick: obs.tick,
                bankerRetries: state.bankerRetries + 1,
            },
            packets: [...drops, { kind: 'opNpc', npcIndex: banker.index, option: 3 }],
            useBoothFallback: false,
            done: false,
        };
    }

    return { nextState: state, packets: [], useBoothFallback: false, done: false };
}

// ---------- Phase 2: 1-Tick Look-Ahead Banking & Burying Loop + Safe Fallback (Instructions 3 & 4) ----------

export type PrayerLoopMode = 'blind' | 'safe';

export type PreparedAction =
    | { readonly kind: 'bury'; readonly slot: number; readonly dueTick: number }
    | { readonly kind: 'openBank'; readonly dueTick: number }
    | { readonly kind: 'blindReload'; readonly dueTick: number }
    | { readonly kind: 'safeBank'; readonly dueTick: number }
    | { readonly kind: 'none'; readonly dueTick: number };

export type InFlightAction =
    | { readonly kind: 'idle' }
    | {
          readonly kind: 'bury';
          readonly slot: number;
          readonly sentAt: number;
          readonly xpBefore: number;
          readonly digSeqAtSend: number;
          readonly digSeen: boolean;
          readonly digSeenAt: number;
          readonly lateShifted: boolean;
      }
    | {
          readonly kind: 'openBank';
          readonly sentAt: number;
          readonly retries: number;
      }
    | {
          readonly kind: 'blindReload';
          readonly sentAt: number;
          readonly xpBefore: number;
          readonly digSeqAtSend: number;
          readonly wasFirstLoad: boolean;
          readonly lateGraceUsed: boolean;
      }
    | {
          readonly kind: 'safeDeposit';
          readonly sentAt: number;
      }
    | {
          readonly kind: 'safeWithdraw';
          readonly sentAt: number;
      }
    | {
          readonly kind: 'safeClose';
          readonly sentAt: number;
      };

export interface PrayerLoopState {
    readonly mode: PrayerLoopMode;
    readonly targetLevel: number;
    readonly targetXp: number;
    readonly bankBoneSlot: number;
    readonly inFlight: InFlightAction;
    readonly planned: PreparedAction;
    readonly lateClicks: number;
    readonly blindFailures: number;
    readonly droppedClicks: number;
    readonly reloadsCompleted: number;
    readonly lastFailureReason: string | null;
}

export interface PrayerLoopObs {
    readonly tick: number;
    readonly pos: TileCoord | null;
    readonly prayerLevel: number;
    readonly prayerXp: number;
    readonly inv: readonly SlotItem[];
    readonly bankOpen: boolean;
    readonly bankItems?: readonly SlotItem[];
    readonly bankObserved?: boolean;
    readonly digMsgSeq: number;
    readonly bankerNpcIndex?: number;
}

export function createPrayerLoopState(opts: {
    targetLevel?: number;
    targetXp?: number;
    bankBoneSlot?: number;
    mode?: PrayerLoopMode;
} = {}): PrayerLoopState {
    const targetLevel = opts.targetLevel ?? 99;
    const targetXp = opts.targetXp ?? (targetLevel === 99 ? PRAYER_LEVEL_99_XP : 0);
    return {
        mode: opts.mode ?? 'blind',
        targetLevel,
        targetXp,
        bankBoneSlot: opts.bankBoneSlot ?? DEFAULT_BANK_BONE_SLOT,
        inFlight: { kind: 'idle' },
        planned: { kind: 'none', dueTick: -1 },
        lateClicks: 0,
        blindFailures: 0,
        droppedClicks: 0,
        reloadsCompleted: 0,
        lastFailureReason: null,
    };
}

export function canReloadAhead(obs: PrayerLoopObs, state: PrayerLoopState): boolean {
    if (state.mode !== 'blind' || !obs.bankOpen || !obs.pos) return false;
    // Any non-bone junk in inv would prevent bone #1 from landing in slot 0.
    const hasJunk = obs.inv.some(i => i.id !== CERT_DRAGON_BONES_ID && i.id !== DRAGON_BONES_ID);
    if (hasJunk) return false;
    const hasUnnoted = obs.inv.some(i => i.id === DRAGON_BONES_ID);
    if (hasUnnoted) return false;
    return true;
}

export function resolveBankBoneSlot(obs: PrayerLoopObs, fallbackSlot: number): number {
    if (obs.bankItems && (obs.bankItems.length > 0 || obs.bankObserved === true)) {
        const existing = obs.bankItems.find(i => i.id === DRAGON_BONES_ID && i.count > 0);
        if (existing) return existing.slot;
        const hasNoted = obs.inv.some(i => i.id === CERT_DRAGON_BONES_ID);
        if (hasNoted) return firstFreeBankSlot(obs.bankItems);
    }
    return fallbackSlot;
}

/**
 * Builds the 1-tick blind bank reload burst (3 or 4 USER_EVENTs <= 5):
 * - Load #1 (holding noted dragon bones): InvButton4(bank_side) + InvButton4(bank_main) + MoveClick(ownTile) + OpHeld1(slot 0)
 * - Loads #2..#20 (empty pack):          InvButton4(bank_main) + MoveClick(ownTile) + OpHeld1(slot 0)
 */
export function buildReloadAheadBurst(
    obs: PrayerLoopObs,
    bankBoneSlot: number,
): { readonly packets: readonly PlannedPacket[]; readonly wasFirstLoad: boolean } {
    const noted = obs.inv.find(i => i.id === CERT_DRAGON_BONES_ID);
    const tile = obs.pos ?? EDGEVILLE_BANK_STAND;
    const packets: PlannedPacket[] = [];
    if (noted) {
        packets.push({
            kind: 'invButton4',
            objId: CERT_DRAGON_BONES_ID,
            slot: noted.slot,
            comId: BANK_SIDE_COM,
        });
    }
    packets.push(
        { kind: 'invButton4', objId: DRAGON_BONES_ID, slot: bankBoneSlot, comId: BANK_MAIN_COM },
        { kind: 'moveGameClick', ctrlHeld: 0, waypoints: [{ x: tile.x, z: tile.z }] },
        { kind: 'opHeld', op: 1, objId: DRAGON_BONES_ID, slot: 0, comId: INVENTORY_COM },
    );
    return { packets, wasFirstLoad: !!noted };
}

/**
 * Plans the next click 1 tick ahead from the current pack and XP, accounting for an in-flight bury on `activeSlot`.
 */
export function prepareNextAfterBury(
    obs: PrayerLoopObs,
    activeSlot: number,
    dueTick: number,
    targetXp: number,
    inFlightStillPending: boolean,
): PreparedAction {
    const predictedXp = obs.prayerXp + (inFlightStillPending ? DRAGON_BONE_XP : 0);
    if (targetXp > 0 && predictedXp >= targetXp) {
        return { kind: 'none', dueTick };
    }
    const nextBone = [...obs.inv]
        .filter(i => i.id === DRAGON_BONES_ID && i.slot !== activeSlot)
        .sort((a, b) => a.slot - b.slot)[0];
    if (nextBone) {
        return { kind: 'bury', slot: nextBone.slot, dueTick };
    }
    return { kind: 'openBank', dueTick };
}

export interface SafeBankDecision {
    readonly packets: readonly PlannedPacket[];
    readonly nextInFlight: InFlightAction;
    readonly nextBankSlot: number;
    readonly needBoothOpen: boolean;
    readonly error?: string;
}

/** Slower safe bank reload path (Instruction 4): observes bank items, uses explicit slots and CloseModal. */
export function planSafeBankStep(obs: PrayerLoopObs, state: PrayerLoopState): SafeBankDecision {
    if (!obs.bankOpen) {
        const retries = state.inFlight.kind === 'openBank' ? state.inFlight.retries : 0;
        if (obs.bankerNpcIndex !== undefined && retries < 2) {
            return {
                packets: [{ kind: 'opNpc', npcIndex: obs.bankerNpcIndex, option: 3 }],
                nextInFlight: { kind: 'openBank', sentAt: obs.tick, retries: retries + 1 },
                nextBankSlot: state.bankBoneSlot,
                needBoothOpen: false,
            };
        }
        return {
            packets: [],
            nextInFlight: { kind: 'openBank', sentAt: obs.tick, retries: retries + 1 },
            nextBankSlot: state.bankBoneSlot,
            needBoothOpen: true,
        };
    }

    // Deposit noted dragon bones or any junk first, then wait 1 tick to observe the updated bank slots.
    const toDeposit = obs.inv.filter(i => i.id !== DRAGON_BONES_ID).slice(0, USER_EVENT_LIMIT);
    if (toDeposit.length > 0) {
        const seen = new Set<number>();
        const packets: PlannedPacket[] = [];
        for (const item of toDeposit) {
            if (seen.has(item.id)) continue;
            seen.add(item.id);
            packets.push({ kind: 'invButton4', objId: item.id, slot: item.slot, comId: BANK_SIDE_COM });
        }
        return {
            packets,
            nextInFlight: { kind: 'safeDeposit', sentAt: obs.tick },
            nextBankSlot: state.bankBoneSlot,
            needBoothOpen: false,
        };
    }

    // Wait for bankItems observation if bank just opened without items populated.
    if (!obs.bankItems) {
        return {
            packets: [],
            nextInFlight: { kind: 'safeDeposit', sentAt: obs.tick },
            nextBankSlot: state.bankBoneSlot,
            needBoothOpen: false,
        };
    }

    const boneRow = obs.bankItems.find(i => i.id === DRAGON_BONES_ID && i.count > 0);
    if (!boneRow) {
        return {
            packets: [],
            nextInFlight: { kind: 'idle' },
            nextBankSlot: state.bankBoneSlot,
            needBoothOpen: false,
            error: 'out of dragon bones in bank',
        };
    }

    return {
        packets: [
            { kind: 'invButton4', objId: DRAGON_BONES_ID, slot: boneRow.slot, comId: BANK_MAIN_COM },
            { kind: 'closeModal' },
        ],
        nextInFlight: { kind: 'safeWithdraw', sentAt: obs.tick },
        nextBankSlot: boneRow.slot,
        needBoothOpen: false,
    };
}

export interface PrayerLoopStepResult {
    readonly nextState: PrayerLoopState;
    readonly packets: readonly PlannedPacket[];
    readonly needBoothOpen: boolean;
    readonly done: boolean;
    readonly error?: string;
}

/**
 * Pure per-tick step executed first after every tick packet:
 * 1. Checks goal completion.
 * 2. Reconciles the prior in-flight action against the observed pack/bank/XP/dig state.
 * 3. Fires the 1-tick pre-planned click immediately when due, shifts +1 tick on a late click,
 *    re-sends on a dropped click, or switches to the slower safe path if a blind reload fails.
 */
export function stepPrayerLoop(state: PrayerLoopState, obs: PrayerLoopObs): PrayerLoopStepResult {
    if (obs.prayerLevel >= state.targetLevel && (state.targetXp === 0 || obs.prayerXp >= state.targetXp)) {
        return {
            nextState: { ...state, inFlight: { kind: 'idle' }, planned: { kind: 'none', dueTick: -1 } },
            packets: [],
            needBoothOpen: false,
            done: true,
        };
    }

    const bonesInInv = [...obs.inv].filter(i => i.id === DRAGON_BONES_ID).sort((a, b) => a.slot - b.slot);
    const hasNoted = obs.inv.some(i => i.id === CERT_DRAGON_BONES_ID);
    const learnedBankSlot = resolveBankBoneSlot(obs, state.bankBoneSlot);
    let cur: PrayerLoopState = learnedBankSlot !== state.bankBoneSlot ? { ...state, bankBoneSlot: learnedBankSlot } : state;

    const failBlindToSafe = (reason: string): PrayerLoopState => ({
        ...cur,
        mode: 'safe',
        blindFailures: cur.blindFailures + 1,
        lastFailureReason: reason,
        inFlight: { kind: 'idle' },
        planned: { kind: 'none', dueTick: -1 },
    });

    const fireBury = (base: PrayerLoopState, slot: number): PrayerLoopStepResult => {
        const nextDue = obs.tick + BURY_CYCLE_TICKS;
        const prepared = prepareNextAfterBury(obs, slot, nextDue, base.targetXp, true);
        return {
            nextState: {
                ...base,
                inFlight: {
                    kind: 'bury',
                    slot,
                    sentAt: obs.tick,
                    xpBefore: obs.prayerXp,
                    digSeqAtSend: obs.digMsgSeq,
                    digSeen: false,
                    digSeenAt: -1,
                    lateShifted: false,
                },
                planned: prepared,
            },
            packets: [{ kind: 'opHeld', op: 1, objId: DRAGON_BONES_ID, slot, comId: INVENTORY_COM }],
            needBoothOpen: false,
            done: false,
        };
    };

    const fireOpenBank = (base: PrayerLoopState, prevRetries = 0): PrayerLoopStepResult => {
        if (obs.bankerNpcIndex !== undefined && prevRetries < 2) {
            return {
                nextState: {
                    ...base,
                    inFlight: { kind: 'openBank', sentAt: obs.tick, retries: prevRetries + 1 },
                    planned: { kind: base.mode === 'blind' ? 'blindReload' : 'safeBank', dueTick: obs.tick + 1 },
                },
                packets: [{ kind: 'opNpc', npcIndex: obs.bankerNpcIndex, option: 3 }],
                needBoothOpen: false,
                done: false,
            };
        }
        return {
            nextState: {
                ...base,
                inFlight: { kind: 'openBank', sentAt: obs.tick, retries: prevRetries + 1 },
                planned: { kind: base.mode === 'blind' ? 'blindReload' : 'safeBank', dueTick: obs.tick + 1 },
            },
            packets: [],
            needBoothOpen: true,
            done: false,
        };
    };

    const fireReloadOrSafe = (base: PrayerLoopState): PrayerLoopStepResult => {
        if (canReloadAhead(obs, base)) {
            const { packets, wasFirstLoad } = buildReloadAheadBurst(obs, base.bankBoneSlot);
            return {
                nextState: {
                    ...base,
                    inFlight: {
                        kind: 'blindReload',
                        sentAt: obs.tick,
                        xpBefore: obs.prayerXp,
                        digSeqAtSend: obs.digMsgSeq,
                        wasFirstLoad,
                        lateGraceUsed: false,
                    },
                    planned: { kind: 'bury', slot: 1, dueTick: obs.tick + BURY_CYCLE_TICKS },
                },
                packets,
                needBoothOpen: false,
                done: false,
            };
        }
        const safe = planSafeBankStep(obs, base);
        return {
            nextState: {
                ...base,
                bankBoneSlot: safe.nextBankSlot,
                inFlight: safe.nextInFlight,
                planned: { kind: 'safeBank', dueTick: obs.tick + 1 },
            },
            packets: safe.packets,
            needBoothOpen: safe.needBoothOpen,
            done: false,
            error: safe.error,
        };
    };

    // 1. Reconcile in-flight blind reload (checked on the very next tick via the pack and bank state).
    if (cur.inFlight.kind === 'blindReload') {
        const fl = cur.inFlight;
        const digSeen = obs.digMsgSeq > fl.digSeqAtSend;
        const xpGained = obs.prayerXp > fl.xpBefore;
        const slot0Gone = !obs.inv.some(i => i.slot === 0 && i.id === DRAGON_BONES_ID);

        if (obs.tick === fl.sentAt + 1) {
            // Ideal 1-tick blind reload success: bank closed, noted bones gone, unnoted bones in pack, bone #1 digging.
            if (!obs.bankOpen && !hasNoted && bonesInInv.length > 0 && (digSeen || xpGained || slot0Gone)) {
                const nextDue = fl.sentAt + BURY_CYCLE_TICKS;
                const prepared = prepareNextAfterBury(obs, 0, nextDue, cur.targetXp, !xpGained && !slot0Gone);
                return {
                    nextState: {
                        ...cur,
                        reloadsCompleted: cur.reloadsCompleted + 1,
                        inFlight: {
                            kind: 'bury',
                            slot: 0,
                            sentAt: fl.sentAt,
                            xpBefore: fl.xpBefore,
                            digSeqAtSend: fl.digSeqAtSend,
                            digSeen: true,
                            digSeenAt: obs.tick,
                            lateShifted: false,
                        },
                        planned: prepared,
                    },
                    packets: [],
                    needBoothOpen: false,
                    done: false,
                };
            }
            // Entire burst may have arrived 1 tick late: bank still open, pack unchanged -> wait 1 grace tick.
            if (obs.bankOpen && bonesInInv.length === 0 && !digSeen && !fl.lateGraceUsed) {
                return {
                    nextState: {
                        ...cur,
                        lateClicks: cur.lateClicks + 1,
                        inFlight: { ...fl, lateGraceUsed: true },
                        planned: { kind: 'bury', slot: 1, dueTick: fl.sentAt + BURY_CYCLE_TICKS + 1 },
                    },
                    packets: [],
                    needBoothOpen: false,
                    done: false,
                };
            }
            // Otherwise blind reload failed (partial or rejected): switch permanently to slower safe path and recover now.
            if (obs.bankOpen && bonesInInv.length > 0) {
                const safeState = failBlindToSafe('blind_close_failed_bank_still_open');
                return {
                    nextState: { ...safeState, inFlight: { kind: 'safeClose', sentAt: obs.tick } },
                    packets: [{ kind: 'closeModal' }],
                    needBoothOpen: false,
                    done: false,
                };
            }
            if (!obs.bankOpen && bonesInInv.length > 0) {
                const safeState = failBlindToSafe('blind_bury_missed_after_withdraw');
                return fireBury({ ...safeState, reloadsCompleted: safeState.reloadsCompleted + 1 }, bonesInInv[0]!.slot);
            }
            const safeState = failBlindToSafe(
                hasNoted ? 'blind_deposit_failed_noted_still_held' : 'blind_withdraw_failed_pack_empty',
            );
            return fireReloadOrSafe(safeState);
        }

        if (obs.tick >= fl.sentAt + 2) {
            // Late burst check (after 1-tick grace): if it succeeded on sentAt + 1, shift cleanly into phase at sentAt + 3!
            if (fl.lateGraceUsed && !obs.bankOpen && !hasNoted && bonesInInv.length > 0 && digSeen && !xpGained) {
                const nextDue = fl.sentAt + 1 + BURY_CYCLE_TICKS;
                const prepared = prepareNextAfterBury(obs, 0, nextDue, cur.targetXp, true);
                return {
                    nextState: {
                        ...cur,
                        reloadsCompleted: cur.reloadsCompleted + 1,
                        inFlight: {
                            kind: 'bury',
                            slot: 0,
                            sentAt: fl.sentAt + 1,
                            xpBefore: fl.xpBefore,
                            digSeqAtSend: fl.digSeqAtSend,
                            digSeen: true,
                            digSeenAt: obs.tick,
                            lateShifted: false,
                        },
                        planned: prepared,
                    },
                    packets: [],
                    needBoothOpen: false,
                    done: false,
                };
            }
            // Blind burst still failed after grace -> switch to safe path.
            const safeState = failBlindToSafe('blind_reload_timeout_after_grace');
            if (obs.bankOpen && bonesInInv.length > 0) {
                return {
                    nextState: { ...safeState, inFlight: { kind: 'safeClose', sentAt: obs.tick } },
                    packets: [{ kind: 'closeModal' }],
                    needBoothOpen: false,
                    done: false,
                };
            }
            if (!obs.bankOpen && bonesInInv.length > 0) {
                return fireBury(safeState, bonesInInv[0]!.slot);
            }
            return fireReloadOrSafe(safeState);
        }

        return { nextState: cur, packets: [], needBoothOpen: false, done: false };
    }

    // 2. Reconcile in-flight bank open (OpNpc3).
    if (cur.inFlight.kind === 'openBank') {
        const fl = cur.inFlight;
        if (obs.bankOpen) {
            return fireReloadOrSafe({ ...cur, inFlight: { kind: 'idle' } });
        }
        if (obs.tick === fl.sentAt + 1) {
            // 1-tick late OpNpc3: wait 1 tick for bank to open rather than firing blindly into closed bank.
            return {
                nextState: {
                    ...cur,
                    lateClicks: cur.lateClicks + 1,
                    planned: { kind: cur.mode === 'blind' ? 'blindReload' : 'safeBank', dueTick: obs.tick + 1 },
                },
                packets: [],
                needBoothOpen: false,
                done: false,
            };
        }
        if (obs.tick >= fl.sentAt + 2) {
            return fireOpenBank({ ...cur, droppedClicks: cur.droppedClicks + 1 }, fl.retries);
        }
        return { nextState: cur, packets: [], needBoothOpen: false, done: false };
    }

    // 3. Reconcile safe-mode bank steps.
    if (cur.inFlight.kind === 'safeDeposit' || cur.inFlight.kind === 'safeWithdraw' || cur.inFlight.kind === 'safeClose') {
        if (obs.bankOpen) {
            if (bonesInInv.length > 0) {
                return {
                    nextState: { ...cur, inFlight: { kind: 'safeClose', sentAt: obs.tick } },
                    packets: [{ kind: 'closeModal' }],
                    needBoothOpen: false,
                    done: false,
                };
            }
            const safe = planSafeBankStep(obs, cur);
            return {
                nextState: {
                    ...cur,
                    bankBoneSlot: safe.nextBankSlot,
                    inFlight: safe.nextInFlight,
                    planned: { kind: 'safeBank', dueTick: obs.tick + 1 },
                },
                packets: safe.packets,
                needBoothOpen: safe.needBoothOpen,
                done: false,
                error: safe.error,
            };
        }
        // Bank is closed now: bury held bones or reopen bank if still empty.
        if (bonesInInv.length > 0) {
            const countReload = cur.inFlight.kind === 'safeWithdraw' || cur.inFlight.kind === 'safeClose' ? 1 : 0;
            // The bank is in order again, so the next reload is the fast one. After 3 misses the slow reload stays.
            const mode = countReload && cur.blindFailures < 3 ? 'blind' : cur.mode;
            return fireBury({ ...cur, mode, reloadsCompleted: cur.reloadsCompleted + countReload }, bonesInInv[0]!.slot);
        }
        return fireOpenBank({ ...cur, inFlight: { kind: 'idle' } });
    }

    // 4. Reconcile in-flight bone bury (2-tick cadence + instant 1-tick late-click resync).
    if (cur.inFlight.kind === 'bury') {
        const fl = cur.inFlight;
        const slotGone = !obs.inv.some(i => i.slot === fl.slot && i.id === DRAGON_BONES_ID);
        const xpGained = obs.prayerXp > fl.xpBefore;
        const digJustArrived = !fl.digSeen && obs.digMsgSeq > fl.digSeqAtSend;
        const dueTick = fl.sentAt + BURY_CYCLE_TICKS + (fl.lateShifted ? 1 : 0);

        if (obs.tick < dueTick) {
            // Delay tick (sentAt + 1): record whether dig message arrived on time and refine the 1-tick-ahead plan.
            const updatedInFlight: InFlightAction = digJustArrived
                ? { ...fl, digSeen: true, digSeenAt: obs.tick }
                : fl;
            const prepared = prepareNextAfterBury(obs, fl.slot, dueTick, cur.targetXp, !slotGone && !xpGained);
            return {
                nextState: { ...cur, inFlight: updatedInFlight, planned: prepared },
                packets: [],
                needBoothOpen: false,
                done: false,
            };
        }

        // At or past dueTick:
        // Case 4a: Bone completed (slot deleted or XP gained) OR dig arrived on time at sentAt + 1 (sight-lag safe).
        const onTimeDigConfirmed = fl.digSeen && fl.digSeenAt === fl.sentAt + 1;
        if (slotGone || xpGained || onTimeDigConfirmed) {
            const remainingBones = bonesInInv.filter(b => b.slot !== fl.slot);
            if (remainingBones.length > 0) {
                return fireBury(cur, remainingBones[0]!.slot);
            }
            // All bones in pack buried -> reopen bank if more XP is needed.
            if (cur.targetXp > 0 && obs.prayerXp + (!xpGained && !slotGone ? DRAGON_BONE_XP : 0) >= cur.targetXp) {
                return {
                    nextState: { ...cur, inFlight: { kind: 'idle' }, planned: { kind: 'none', dueTick: -1 } },
                    packets: [],
                    needBoothOpen: false,
                    done: false,
                };
            }
            return fireOpenBank(cur, 0);
        }

        // Case 4b: 1-tick LATE click! Dig message just arrived at sentAt + 2, so server is delayed right now and
        // unlocks on sentAt + 3. Hold for 1 tick so we fall right back into step with exact +1 tick cost!
        if (!fl.lateShifted && digJustArrived) {
            const shiftedDue = obs.tick + 1;
            const prepared = prepareNextAfterBury(obs, fl.slot, shiftedDue, cur.targetXp, true);
            return {
                nextState: {
                    ...cur,
                    lateClicks: cur.lateClicks + 1,
                    inFlight: { ...fl, digSeen: true, digSeenAt: obs.tick, lateShifted: true },
                    planned: prepared,
                },
                packets: [],
                needBoothOpen: false,
                done: false,
            };
        }

        // Case 4c: Click was dropped/rejected (no dig message, slot still held, XP unchanged) -> re-send same slot now!
        const retryState: PrayerLoopState = { ...cur, droppedClicks: cur.droppedClicks + 1 };
        if (obs.inv.some(i => i.slot === fl.slot && i.id === DRAGON_BONES_ID)) {
            return fireBury(retryState, fl.slot);
        }
        if (bonesInInv.length > 0) return fireBury(retryState, bonesInInv[0]!.slot);
        return fireOpenBank(retryState, 0);
    }

    // 5. Idle initial state (e.g., bank just opened on tick 13, or bones already in pack).
    if (obs.bankOpen) {
        if (bonesInInv.length > 0) {
            return {
                nextState: { ...cur, inFlight: { kind: 'safeClose', sentAt: obs.tick } },
                packets: [{ kind: 'closeModal' }],
                needBoothOpen: false,
                done: false,
            };
        }
        return fireReloadOrSafe(cur);
    }
    if (bonesInInv.length > 0) {
        return fireBury(cur, bonesInInv[0]!.slot);
    }
    return fireOpenBank(cur, 0);
}

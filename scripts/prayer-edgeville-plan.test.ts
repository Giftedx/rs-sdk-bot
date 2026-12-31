import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
    BANK_MAIN_COM,
    BANK_SIDE_COM,
    bonesRemainingForTarget,
    buildReloadAheadBurst,
    canReloadAhead,
    CERT_DRAGON_BONES_ID,
    COINS_ID,
    computeHandoffComparison,
    countNewDigMessages,
    countUserEvents,
    createApproachState,
    createPrayerLoopState,
    DEFAULT_BANK_BONE_SLOT,
    DRAGON_BONE_XP,
    DRAGON_BONES_ID,
    EDGEVILLE_BANK_STAND,
    EDGEVILLE_BANKER_TILE,
    EDGEVILLE_GLORY_LANDING,
    EDGEVILLE_WALK_WAYPOINTS,
    encodePlannedPacket,
    estimateRouteTicks,
    findEdgevilleBanker,
    firstFreeBankSlot,
    GLORY_3_ID,
    KIT_GLORY_ID,
    GLORY_EDGEVILLE_COM,
    hasEdgevilleKit,
    INITIAL_DIG_CURSOR,
    INITIAL_TRADE_PAIR_STATE,
    INITIAL_TUTORIAL_STATE,
    INVENTORY_COM,
    LUMBRIDGE_HELPER_STAND,
    LUMBRIDGE_SPAWN,
    planEdgevilleApproachTick,
    planInProcessTradeTick,
    planJunkDropSlots,
    planSafeBankStep,
    planTutorialTick,
    PLAYER_KIT_MODAL,
    PRAYER_BONES_NEEDED,
    PRAYER_EDGEVILLE_KIT,
    PRAYER_HELPER_COUNT,
    PRAYER_LEVEL_99_XP,
    predictFirstFreeSlot,
    prepareNextAfterBury,
    PROTO,
    resolveBankBoneSlot,
    SKIP_TUTORIAL_YES_COM,
    stepPrayerLoop,
    TRADE_CONFIRM_ACCEPT_COM,
    TRADE_MAIN_ACCEPT_COM,
    TRADE_OFFER_INV_COM,
    TUTORIAL_STARTER_ITEMS,
    USER_EVENT_LIMIT,
    writeRawPacketBurst,
    type DigMessageCursor,
    type GameMessageLike,
    type PlannedPacket,
    type PrayerLoopObs,
    type SlotItem,
    type TileCoord,
    type TradeSnapshot,
} from './prayer-edgeville-plan';

const ROOT = resolve(import.meta.dir, '..');
const SERVER = existsSync(join(ROOT, 'vendor/rs-sdk/server/content/scripts'));

// Deterministic rev-289 engine simulator reproducing World.ts tick order:
// advancePlaytime -> processClientsIn (USER_EVENT_LIMIT=5, delayed, synchronous MoveClick/OpHeld/InvButton/IfButton)
// -> processPlayers (delayed clear, bone delete+XP+levelPlaytime, queues, interaction, 2t/tick run).
interface SimFaults {
    readonly pidOrder?: 'helper-first' | 'spec-first';
    readonly flipPidOnTick?: number;
    readonly delaySpecPacketsAtTicks?: ReadonlySet<number>;
    readonly dropSpecPacketsAtTicks?: ReadonlySet<number>;
    readonly failMoveClickClose?: boolean;
    readonly failSameTickBuryAfterWithdraw?: boolean;
    readonly failFirstDeposit?: boolean;
    readonly hideBankItemsOnFirstOpen?: boolean;
    readonly extraBankItemsBeforeCoins?: number;
}

interface SimPlayer {
    readonly name: string;
    x: number;
    z: number;
    level: number;
    playtime: number;
    prayerXp: number;
    prayerLevel: number;
    level99Playtime: number | null;
    delayed: boolean;
    delayedUntil: number;
    teleStage: 'none' | 'delay1' | 'delay0';
    teleAtTick: number;
    tutorialStep: number; // 0=start(player_kit), 1=designed, 2=skip_prompt, 3=skip_choice, 1000=complete
    modalMain: number; // -1, 3559, 5292, 3323(trademain), 3443(tradeconfirm)
    modalSide: boolean;
    dialogOpen: boolean;
    dialogText: string;
    dialogHasYesSkip: boolean;
    dialogHasEdgeville: boolean;
    pendingQueueDesign: boolean;
    inv: (SlotItem | null)[];
    bank: (SlotItem | null)[];
    bankOpensSeen: number;
    tradePartner: string | null;
    tradeStatus: 0 | 1 | 2 | 3 | 4; // 0=reset, 1=received, 2=pending_accept, 3=accept(confirm), 4=pending_confirm
    tradeOffer: SlotItem[];
    waypoints: { x: number; z: number }[];
    tempRun: number;
    targetKind: 'none' | 'guide' | 'banker' | 'player';
    targetRange: number;
    apRange: number;
    messages: GameMessageLike[];
    nextObsId: number;
    animId: number;
}

function makeSimPlayer(name: string, x: number, z: number): SimPlayer {
    return {
        name,
        x,
        z,
        level: 0,
        playtime: 0,
        prayerXp: 0,
        prayerLevel: 1,
        level99Playtime: null,
        delayed: false,
        delayedUntil: -1,
        teleStage: 'none',
        teleAtTick: -1,
        tutorialStep: 1000,
        modalMain: -1,
        modalSide: false,
        dialogOpen: false,
        dialogText: '',
        dialogHasYesSkip: false,
        dialogHasEdgeville: false,
        pendingQueueDesign: false,
        inv: Array.from({ length: 28 }, () => null),
        bank: Array.from({ length: 400 }, () => null),
        bankOpensSeen: 0,
        tradePartner: null,
        tradeStatus: 0,
        tradeOffer: [],
        waypoints: [],
        tempRun: 0,
        targetKind: 'none',
        targetRange: 1,
        apRange: 10,
        messages: [],
        nextObsId: 1,
        animId: -1,
    };
}

function addMsg(p: SimPlayer, tick: number, text: string): void {
    p.messages.push({ text, tick, observationId: p.nextObsId++ });
    if (p.messages.length > 60) p.messages.shift();
}

function invList(arr: readonly (SlotItem | null)[]): SlotItem[] {
    return arr.filter((x): x is SlotItem => x !== null && x.count > 0);
}

function invAddItem(arr: (SlotItem | null)[], id: number, count: number, stackable: boolean): number {
    if (stackable) {
        const existing = arr.findIndex(x => x && x.id === id);
        if (existing >= 0) {
            arr[existing] = { id, slot: existing, count: arr[existing]!.count + count };
            return count;
        }
        const free = arr.findIndex(x => x === null);
        if (free < 0) return 0;
        arr[free] = { id, slot: free, count };
        return count;
    }
    let added = 0;
    for (let s = 0; s < arr.length && added < count; s++) {
        if (arr[s] === null) {
            arr[s] = { id, slot: s, count: 1 };
            added++;
        }
    }
    return added;
}

function isStackableId(id: number): boolean {
    return id === CERT_DRAGON_BONES_ID || id === COINS_ID || id === 882 || id === 556 || id === 558 || id === 555 || id === 557 || id === 559;
}

function closeSimModal(p: SimPlayer, other?: SimPlayer): void {
    const wasTrade = p.modalMain === 3323 || p.modalMain === 3443;
    p.modalMain = -1;
    p.modalSide = false;
    p.dialogOpen = false;
    p.dialogHasYesSkip = false;
    p.dialogHasEdgeville = false;
    if (wasTrade) {
        for (const it of p.tradeOffer) invAddItem(p.inv, it.id, it.count, isStackableId(it.id));
        p.tradeOffer = [];
        p.tradePartner = null;
        p.tradeStatus = 0;
        if (other && (other.modalMain === 3323 || other.modalMain === 3443)) {
            for (const it of other.tradeOffer) invAddItem(other.inv, it.id, it.count, isStackableId(it.id));
            other.tradeOffer = [];
            other.tradePartner = null;
            other.tradeStatus = 0;
            other.modalMain = -1;
            other.modalSide = false;
        }
    }
}

function runSimulatedEdgevilleRun(faults: SimFaults = {}): {
    readonly level99Playtime: number;
    readonly totalServerTicks: number;
    readonly prayerXp: number;
    readonly mode: 'blind' | 'safe';
    readonly reloadsCompleted: number;
    readonly lateClicks: number;
    readonly blindFailures: number;
    readonly droppedClicks: number;
    readonly lastFailureReason: string | null;
    readonly startBankOpenPlaytime: number;
} {
    const spec = makeSimPlayer('BigBoner', 3094, 3106);
    spec.tutorialStep = 0;
    spec.modalMain = PLAYER_KIT_MODAL;

    const helper = makeSimPlayer('BigBonerb', LUMBRIDGE_HELPER_STAND.x, LUMBRIDGE_HELPER_STAND.z);
    invAddItem(helper.inv, KIT_GLORY_ID, 1, false);
    invAddItem(helper.inv, CERT_DRAGON_BONES_ID, PRAYER_BONES_NEEDED, true);

    let pendingBurySlot: number | null = null;
    let firstDepositFaultLeft = faults.failFirstDeposit ? 1 : 0;
    let specRequestModalClose = false;
    let helperRequestModalClose = false;

    const isInventoryVisible = (p: SimPlayer): boolean => !p.modalSide && p.tutorialStep === 1000;

    const decodePackets = (
        p: SimPlayer,
        other: SimPlayer,
        packets: readonly PlannedPacket[],
        serverTick: number,
        isSpec: boolean,
    ): void => {
        let userEvents = 0;
        let withdrewThisTick = false;
        for (const pkt of packets) {
            const cost = pkt.kind === 'acceptDesign' ? 2 : 1;
            if (userEvents + cost > USER_EVENT_LIMIT) break;
            userEvents += cost;

            if (pkt.kind === 'acceptDesign') {
                if (p.modalMain === PLAYER_KIT_MODAL) {
                    p.modalMain = -1;
                    p.pendingQueueDesign = true;
                }
                continue;
            }
            if (pkt.kind === 'closeModal') {
                if (isSpec) specRequestModalClose = true;
                else helperRequestModalClose = true;
                continue;
            }
            if (pkt.kind === 'resumePause') {
                if (p.tutorialStep === 2 && p.dialogOpen && !p.dialogHasYesSkip) {
                    p.tutorialStep = 3;
                    p.dialogHasYesSkip = true;
                }
                continue;
            }
            if (pkt.kind === 'ifButton') {
                if (pkt.componentId === SKIP_TUTORIAL_YES_COM && p.tutorialStep === 3 && p.dialogHasYesSkip) {
                    // @tutorial_complete (tutorial.rs2:332-363)
                    p.tutorialStep = 1000;
                    p.dialogOpen = false;
                    p.dialogHasYesSkip = false;
                    p.x = LUMBRIDGE_SPAWN.x;
                    p.z = LUMBRIDGE_SPAWN.z;
                    p.inv.fill(null);
                    for (const item of TUTORIAL_STARTER_ITEMS) {
                        p.inv[item.slot] = { id: item.id, slot: item.slot, count: 1 };
                    }
                    p.bank.fill(null);
                    const extra = faults.extraBankItemsBeforeCoins ?? 0;
                    for (let k = 0; k < extra; k++) {
                        p.bank[k] = { id: 1000 + k, slot: k, count: 1 };
                    }
                    p.bank[extra] = { id: COINS_ID, slot: extra, count: 25 };
                    continue;
                }
                if (pkt.componentId === GLORY_EDGEVILLE_COM && p.dialogHasEdgeville && !p.delayed) {
                    p.dialogOpen = false;
                    p.dialogHasEdgeville = false;
                    p.delayed = true;
                    p.delayedUntil = serverTick + 2; // p_delay(1) -> clears at serverTick + 2
                    p.teleStage = 'delay1';
                    p.teleAtTick = serverTick;
                    p.animId = 714;
                    addMsg(p, serverTick, 'Your amulet has three charges left.');
                    continue;
                }
                if (pkt.componentId === TRADE_MAIN_ACCEPT_COM && p.modalMain === 3323) {
                    p.tradeStatus = 2;
                    if (other.modalMain === 3323 && other.tradeStatus === 2) {
                        p.modalMain = 3443;
                        p.modalSide = false;
                        other.modalMain = 3443;
                        other.modalSide = false;
                        p.tradeStatus = 3;
                        other.tradeStatus = 3;
                    }
                    continue;
                }
                if (pkt.componentId === TRADE_CONFIRM_ACCEPT_COM && p.modalMain === 3443) {
                    p.tradeStatus = 4;
                    if (other.modalMain === 3443 && other.tradeStatus === 4) {
                        // both_moveinv + close both
                        for (const it of p.tradeOffer) invAddItem(other.inv, it.id, it.count, isStackableId(it.id));
                        for (const it of other.tradeOffer) invAddItem(p.inv, it.id, it.count, isStackableId(it.id));
                        p.tradeOffer = [];
                        other.tradeOffer = [];
                        p.tradePartner = null;
                        other.tradePartner = null;
                        p.tradeStatus = 0;
                        other.tradeStatus = 0;
                        p.modalMain = -1;
                        p.modalSide = false;
                        other.modalMain = -1;
                        other.modalSide = false;
                    }
                    continue;
                }
                continue;
            }
            if (p.delayed) continue;

            if (pkt.kind === 'invButton4') {
                if (pkt.comId === TRADE_OFFER_INV_COM && p.modalMain === 3323) {
                    const it = p.inv[pkt.slot];
                    if (it && it.id === pkt.objId) {
                        p.inv[pkt.slot] = null;
                        p.tradeOffer.push({ id: it.id, slot: p.tradeOffer.length, count: it.count });
                        p.tradeStatus = 0;
                        other.tradeStatus = 0;
                    }
                    continue;
                }
                if (pkt.comId === BANK_SIDE_COM && p.modalMain === 5292) {
                    if (isSpec && firstDepositFaultLeft > 0) {
                        firstDepositFaultLeft--;
                        continue;
                    }
                    const it = p.inv[pkt.slot];
                    if (it && it.id === pkt.objId) {
                        p.inv[pkt.slot] = null;
                        const bankId = it.id === CERT_DRAGON_BONES_ID ? DRAGON_BONES_ID : it.id;
                        invAddItem(p.bank, bankId, it.count, true);
                    }
                    continue;
                }
                if (pkt.comId === BANK_MAIN_COM && p.modalMain === 5292) {
                    const row = p.bank[pkt.slot];
                    if (row && row.id === pkt.objId && row.count > 0) {
                        const free = p.inv.filter(x => x === null).length;
                        const take = Math.min(row.count, free);
                        if (take > 0) {
                            invAddItem(p.inv, row.id, take, false);
                            const rem = row.count - take;
                            p.bank[pkt.slot] = rem > 0 ? { id: row.id, slot: pkt.slot, count: rem } : null;
                            withdrewThisTick = true;
                        }
                    }
                    continue;
                }
                continue;
            }
            if (pkt.kind === 'moveGameClick') {
                const isOwnTile = pkt.waypoints.length === 1 && pkt.waypoints[0]!.x === p.x && pkt.waypoints[0]!.z === p.z;
                if (!(isSpec && isOwnTile && faults.failMoveClickClose)) {
                    p.targetKind = 'none';
                    closeSimModal(p, other);
                }
                p.tempRun = pkt.ctrlHeld;
                p.waypoints = pkt.waypoints.map(w => ({ ...w }));
                continue;
            }
            if (pkt.kind === 'opHeld') {
                if (!isInventoryVisible(p)) continue;
                const it = p.inv[pkt.slot];
                if (!it || it.id !== pkt.objId) continue; // OpHeldHandler.ts:36 BEFORE clearPendingAction()!
                p.targetKind = 'none';
                closeSimModal(p, other);
                if (pkt.op === 5) {
                    p.inv[pkt.slot] = null;
                } else if (pkt.op === 4 && pkt.objId === KIT_GLORY_ID) {
                    p.dialogOpen = true;
                    p.dialogHasEdgeville = true;
                    addMsg(p, serverTick, 'You rub the amulet...');
                } else if (pkt.op === 1 && pkt.objId === DRAGON_BONES_ID) {
                    if (isSpec && withdrewThisTick && faults.failSameTickBuryAfterWithdraw) {
                        continue;
                    }
                    p.waypoints = [];
                    p.delayed = true;
                    p.delayedUntil = serverTick + 1; // p_delay(0)
                    pendingBurySlot = pkt.slot;
                    addMsg(p, serverTick, 'You dig a hole in the ground...');
                }
                continue;
            }
            if (pkt.kind === 'opNpc') {
                p.targetKind = pkt.option === 1 ? 'guide' : 'banker';
                p.apRange = 10;
                closeSimModal(p, other);
                continue;
            }
            if (pkt.kind === 'opPlayer' && pkt.option === 4) {
                p.targetKind = 'player';
                closeSimModal(p, other);
                continue;
            }
        }
    };

    const advanceMovement = (p: SimPlayer): void => {
        const steps = p.tempRun ? 2 : 1;
        for (let s = 0; s < steps && p.waypoints.length > 0; s++) {
            const wp = p.waypoints[0]!;
            const dx = p.x === wp.x ? 0 : p.x < wp.x ? 1 : -1;
            const dz = p.z === wp.z ? 0 : p.z < wp.z ? 1 : -1;
            if (dx === 0 && dz === 0) {
                p.waypoints.shift();
                s--;
                continue;
            }
            p.x += dx;
            p.z += dz;
            if (p.x === wp.x && p.z === wp.z) p.waypoints.shift();
        }
        if (p.waypoints.length === 0) p.tempRun = 0;
    };

    const processPlayer = (p: SimPlayer, other: SimPlayer, serverTick: number, isSpec: boolean): void => {
        if (p.delayed && serverTick >= p.delayedUntil) {
            p.delayed = false;
            if (isSpec && pendingBurySlot !== null) {
                const slot = pendingBurySlot;
                pendingBurySlot = null;
                if (p.inv[slot]?.id === DRAGON_BONES_ID) {
                    p.inv[slot] = null;
                    p.prayerXp += DRAGON_BONE_XP;
                    if (p.prayerXp >= PRAYER_LEVEL_99_XP && p.prayerLevel < 99) {
                        p.prayerLevel = 99;
                        p.level99Playtime = p.playtime;
                    }
                    addMsg(p, serverTick, 'You bury the bones.');
                }
            } else if (p.teleStage === 'delay1') {
                p.teleStage = 'delay0';
                p.delayed = true;
                p.delayedUntil = serverTick + 1; // p_delay(0)
            } else if (p.teleStage === 'delay0') {
                p.teleStage = 'none';
                p.x = EDGEVILLE_GLORY_LANDING.x;
                p.z = EDGEVILLE_GLORY_LANDING.z;
                p.animId = -1;
                const gSlot = p.inv.findIndex(x => x?.id === KIT_GLORY_ID);
                if (gSlot >= 0) p.inv[gSlot] = { id: 1704, slot: gSlot, count: 1 };
            }
        }
        if (isSpec && specRequestModalClose) {
            specRequestModalClose = false;
            closeSimModal(p, other);
        }
        if (!isSpec && helperRequestModalClose) {
            helperRequestModalClose = false;
            closeSimModal(p, other);
        }
        if (p.pendingQueueDesign) {
            p.pendingQueueDesign = false;
            p.tutorialStep = 1;
        }

        // Interaction before movement, then movement, then interaction after movement (Player.ts:1443-1495).
        const tryTarget = (): boolean => {
            if (p.delayed || p.modalMain !== -1 || p.dialogOpen) return false;
            if (p.targetKind === 'guide' && p.tutorialStep === 1) {
                p.targetKind = 'none';
                p.tutorialStep = 2;
                p.dialogOpen = true;
                p.dialogText = 'Do you want to skip the tutorial?';
                return true;
            }
            if (p.targetKind === 'player') {
                const dist = Math.max(Math.abs(p.x - other.x), Math.abs(p.z - other.z));
                if (dist <= 1) {
                    p.targetKind = 'none';
                    p.tradePartner = other.name;
                    if (other.tradePartner === p.name && p.tradeStatus === 1) {
                        p.modalMain = 3323;
                        p.modalSide = true;
                        other.modalMain = 3323;
                        other.modalSide = true;
                        p.tradeStatus = 0;
                        other.tradeStatus = 0;
                    } else {
                        other.tradeStatus = 1;
                    }
                    return true;
                }
            }
            if (p.targetKind === 'banker') {
                const dist = Math.max(Math.abs(p.x - EDGEVILLE_BANKER_TILE.x), Math.abs(p.z - EDGEVILLE_BANKER_TILE.z));
                if (dist <= p.apRange) {
                    if (dist > 2) {
                        p.apRange = 2;
                        return false;
                    }
                    // apnpc3 fires @openbank on arrival tick!
                    p.targetKind = 'none';
                    p.waypoints = [];
                    p.modalMain = 5292;
                    p.modalSide = true;
                    p.bankOpensSeen++;
                    return true;
                }
            }
            return false;
        };

        if (!tryTarget()) {
            advanceMovement(p);
            tryTarget();
        }
    };

    // Bot client state across ticks.
    let tutState = INITIAL_TUTORIAL_STATE;
    let tradeState = INITIAL_TRADE_PAIR_STATE;
    let approachState = createApproachState(-10);
    let loopState = createPrayerLoopState({ targetLevel: 99, targetXp: PRAYER_LEVEL_99_XP });
    let digCursor: DigMessageCursor = INITIAL_DIG_CURSOR;
    let phase: 'tutorial' | 'trade' | 'approach' | 'bankBury' = 'tutorial';
    let delayedSpecQueue: PlannedPacket[] = [];
    let startBankOpenPlaytime = -1;
    let preRubObsId = 0;

    const tradeSnap = (p: SimPlayer, other: SimPlayer): TradeSnapshot => ({
        isOpen: p.modalMain === 3323 || p.modalMain === 3443,
        screen: p.modalMain === 3443 ? 'confirm' : p.modalMain === 3323 ? 'offer' : undefined,
        partner: p.tradePartner ?? (p.modalMain === 3323 || p.modalMain === 3443 ? other.name : undefined),
        myAccepted: p.modalMain === 3323 ? p.tradeStatus === 2 : p.modalMain === 3443 ? p.tradeStatus === 4 : false,
        partnerAccepted:
            other.modalMain === 3323 ? other.tradeStatus === 2 : other.modalMain === 3443 ? other.tradeStatus === 4 : false,
        myOffer: p.tradeOffer.map(o => ({ id: o.id, count: o.count })),
        theirOffer: other.tradeOffer.map(o => ({ id: o.id, count: o.count })),
    });

    for (let serverTick = 1; serverTick <= 1400; serverTick++) {
        // Client observes state published at end of serverTick - 1 and emits packets for serverTick.
        const clientTick = serverTick;
        digCursor = countNewDigMessages(spec.messages, digCursor);

        let specOut: PlannedPacket[] = [];
        let helperOut: PlannedPacket[] = [];

        if (phase === 'tutorial') {
            const res = planTutorialTick(
                {
                    tick: clientTick,
                    pos: { x: spec.x, z: spec.z, level: spec.level },
                    modalOpen: spec.modalMain !== -1,
                    modalInterface: spec.modalMain,
                    dialogOpen: spec.dialogOpen,
                    dialogWaiting: false,
                    dialogText: spec.dialogText,
                    dialogHasYesSkip: spec.dialogHasYesSkip,
                    guideNpcIndex: 1,
                },
                tutState,
            );
            tutState = res.nextState;
            if (res.done) phase = 'trade';
            else specOut = [...res.packets];
        }

        if (phase === 'trade') {
            const inLumbridge = spec.x === LUMBRIDGE_SPAWN.x && spec.z === LUMBRIDGE_SPAWN.z;
            const res = planInProcessTradeTick(
                {
                    tick: clientTick,
                    specName: spec.name,
                    helperName: helper.name,
                    specInv: invList(spec.inv),
                    helperInv: invList(helper.inv),
                    specTrade: tradeSnap(spec, helper),
                    helperTrade: tradeSnap(helper, spec),
                    helperRefFromSpec: inLumbridge
                        ? { index: 2, name: helper.name, x: helper.x, z: helper.z, distance: 1 }
                        : undefined,
                    specRefFromHelper: inLumbridge
                        ? { index: 1, name: spec.name, x: spec.x, z: spec.z, distance: 1 }
                        : undefined,
                    specDialogOpen: spec.dialogOpen,
                    helperDialogOpen: helper.dialogOpen,
                },
                tradeState,
            );
            if (!tradeState.gloryRubbedOnOverlap && res.nextState.gloryRubbedOnOverlap) {
                preRubObsId = spec.nextObsId - 1;
            }
            tradeState = res.nextState;
            if (res.done) {
                approachState = createApproachState(tradeState.lastGloryRubTick);
                phase = 'approach';
            } else {
                specOut = [...res.specPackets];
                helperOut = [...res.helperPackets];
            }
        }

        if (phase === 'approach') {
            const gloryAcked =
                approachState.lastGloryRubTick >= 0
                    ? spec.animId !== -1 ||
                      spec.messages.some(m => (m.observationId ?? 0) > preRubObsId && /You rub the amulet|Your amulet has/i.test(m.text))
                    : undefined;
            const res = planEdgevilleApproachTick(
                {
                    tick: clientTick,
                    pos: { x: spec.x, z: spec.z, level: spec.level },
                    inv: invList(spec.inv),
                    bankOpen: spec.modalMain === 5292,
                    dialogOpen: spec.dialogOpen,
                    dialogHasEdgeville: spec.dialogHasEdgeville,
                    gloryRubAcked: gloryAcked,
                    nearbyNpcs:
                        spec.x >= 3075
                            ? [
                                  {
                                      index: 99,
                                      name: 'Banker',
                                      x: EDGEVILLE_BANKER_TILE.x,
                                      z: EDGEVILLE_BANKER_TILE.z,
                                      optionsWithIndex: [
                                          { text: 'Talk-to', opIndex: 1 },
                                          { text: 'Bank', opIndex: 3 },
                                      ],
                                  },
                              ]
                            : [],
                },
                approachState,
            );
            if (res.nextState.lastGloryRubTick !== approachState.lastGloryRubTick) {
                preRubObsId = spec.nextObsId - 1;
            }
            approachState = res.nextState;
            if (res.done) {
                startBankOpenPlaytime = spec.playtime;
                phase = 'bankBury';
            } else {
                specOut = [...res.packets];
            }
        }

        if (phase === 'bankBury') {
            const hideBank = faults.hideBankItemsOnFirstOpen && spec.bankOpensSeen === 1;
            const obs: PrayerLoopObs = {
                tick: clientTick,
                pos: { x: spec.x, z: spec.z, level: spec.level },
                prayerLevel: spec.prayerLevel,
                prayerXp: spec.prayerXp,
                inv: invList(spec.inv),
                bankOpen: spec.modalMain === 5292,
                bankItems: spec.modalMain === 5292 && !hideBank ? invList(spec.bank) : undefined,
                bankObserved: spec.modalMain === 5292 && !hideBank,
                digMsgSeq: digCursor.seq,
                bankerNpcIndex: 99,
            };
            const res = stepPrayerLoop(loopState, obs);
            loopState = res.nextState;
            if (res.error) throw Error(res.error);
            if (res.done) {
                return {
                    level99Playtime: spec.level99Playtime!,
                    totalServerTicks: serverTick,
                    prayerXp: spec.prayerXp,
                    mode: loopState.mode,
                    reloadsCompleted: loopState.reloadsCompleted,
                    lateClicks: loopState.lateClicks,
                    blindFailures: loopState.blindFailures,
                    droppedClicks: loopState.droppedClicks,
                    lastFailureReason: loopState.lastFailureReason,
                    startBankOpenPlaytime,
                };
            }
            specOut = [...res.packets];
            if (res.needBoothOpen) {
                specOut.push({ kind: 'opNpc', npcIndex: 99, option: 3 });
            }
        }

        // Inject packet drop or 1-tick network delay fault if configured for this tick.
        let deliverToSpec: PlannedPacket[] = [];
        if (delayedSpecQueue.length) {
            deliverToSpec.push(...delayedSpecQueue);
            delayedSpecQueue = [];
        }
        if (faults.dropSpecPacketsAtTicks?.has(serverTick)) {
            // drop specOut
        } else if (faults.delaySpecPacketsAtTicks?.has(serverTick)) {
            delayedSpecQueue.push(...specOut);
        } else {
            deliverToSpec.push(...specOut);
        }

        // Server tick: advancePlaytime -> processClientsIn -> processPlayers.
        spec.playtime++;
        helper.playtime++;
        let helperFirst = (faults.pidOrder ?? 'helper-first') === 'helper-first';
        if (faults.flipPidOnTick === serverTick) helperFirst = !helperFirst;

        if (helperFirst) {
            decodePackets(helper, spec, helperOut, serverTick, false);
            decodePackets(spec, helper, deliverToSpec, serverTick, true);
            processPlayer(helper, spec, serverTick, false);
            processPlayer(spec, helper, serverTick, true);
        } else {
            decodePackets(spec, helper, deliverToSpec, serverTick, true);
            decodePackets(helper, spec, helperOut, serverTick, false);
            processPlayer(spec, helper, serverTick, true);
            processPlayer(helper, spec, serverTick, false);
        }
    }

    throw Error(`simulation did not reach 99 within 1400 ticks (xp=${spec.prayerXp}, mode=${loopState.mode})`);
}

describe('server truth cross-checks', () => {
    test.skipIf(!SERVER)('PROTO opcodes match server/engine/src/network/game/client/ClientGameProt.ts exactly', () => {
        const src = readFileSync(join(ROOT, 'vendor/rs-sdk/server/engine/src/network/game/client/ClientGameProt.ts'), 'utf8');
        for (const [name, expectedOpcode] of Object.entries(PROTO)) {
            const re = new RegExp(`static readonly ${name}\\s*=\\s*new ClientGameProt\\((\\d+),`);
            const m = re.exec(src);
            expect(m).not.toBeNull();
            expect(Number(m![1])).toBe(expectedOpcode);
        }
    });

    test('Level 99 XP threshold (998,458), 25x dragon bone XP (1,800), and 555 bone count match engine formula', () => {
        let acc = 0;
        let xp99Tenths = 0;
        for (let i = 0; i < 99; i++) {
            const level = i + 1;
            acc += Math.floor(level + Math.pow(2.0, level / 10.0) * 300.0);
            if (i === 97) xp99Tenths = Math.floor(acc / 4) * 10;
        }
        expect(xp99Tenths / 10).toBe(PRAYER_LEVEL_99_XP);
        expect(554 * DRAGON_BONE_XP).toBeLessThan(PRAYER_LEVEL_99_XP);
        expect(PRAYER_BONES_NEEDED * DRAGON_BONE_XP).toBeGreaterThanOrEqual(PRAYER_LEVEL_99_XP);
        expect(bonesRemainingForTarget(0)).toBe(555);
        expect(bonesRemainingForTarget(997_200)).toBe(1);
        expect(bonesRemainingForTarget(999_000)).toBe(0);
    });

    test.skipIf(!SERVER)('tutorial.rs2 grants 18 starter items (not 16) plus 25 coins in bank slot 0', () => {
        const src = readFileSync(join(ROOT, 'vendor/rs-sdk/server/content/scripts/tutorial/scripts/tutorial.rs2'), 'utf8');
        const completeBlock = src.slice(src.indexOf('[label,tutorial_complete]'));
        const invAdds = [...completeBlock.matchAll(/inv_add\(inv,\s*(\w+),/g)].map(m => m[1]!);
        expect(invAdds).toHaveLength(18);
        expect(invAdds).toEqual(TUTORIAL_STARTER_ITEMS.map(i => i.name));
        expect(completeBlock).toContain('inv_add(bank, coins, 25);');
        expect(DEFAULT_BANK_BONE_SLOT).toBe(1);
    });

    test('wire encoders produce exact rev-289 bytes including signed waypoint deltas', () => {
        const ownTile = encodePlannedPacket({
            kind: 'moveGameClick',
            ctrlHeld: 0,
            waypoints: [{ x: 3094, z: 3491 }],
        });
        expect(ownTile.opcode).toBe(234);
        expect(ownTile.bytes).toEqual([5, 0, (3094 >> 8) & 0xff, 3094 & 0xff, (3491 >> 8) & 0xff, 3491 & 0xff]);

        const edgeWalk = encodePlannedPacket({
            kind: 'moveGameClick',
            ctrlHeld: 1,
            waypoints: EDGEVILLE_WALK_WAYPOINTS,
        });
        expect(edgeWalk.opcode).toBe(234);
        // 1 ctrl + 2 startX + 2 startZ + 3*2 deltas = 11 payload bytes
        expect(edgeWalk.bytes[0]).toBe(11);
        expect(edgeWalk.bytes[1]).toBe(1);
        // Delta 1: (3089,3492) - (3089,3494) = (0, -2) -> (0, 254)
        expect(edgeWalk.bytes.slice(6, 8)).toEqual([0, 254]);
        // Delta 2: (3090,3491) - (3089,3494) = (+1, -3) -> (1, 253)
        expect(edgeWalk.bytes.slice(8, 10)).toEqual([1, 253]);
        // Delta 3: (3094,3491) - (3089,3494) = (+5, -3) -> (5, 253)
        expect(edgeWalk.bytes.slice(10, 12)).toEqual([5, 253]);

        const written: number[] = [];
        let flushed = 0;
        const count = writeRawPacketBurst(
            {
                writeOpcode: op => written.push(op),
                out: { p1: v => written.push(v), p2: v => written.push((v >> 8) & 0xff, v & 0xff) },
                flush: () => flushed++,
            },
            [
                { kind: 'invButton4', objId: DRAGON_BONES_ID, slot: 1, comId: BANK_MAIN_COM },
                { kind: 'moveGameClick', ctrlHeld: 0, waypoints: [{ x: 3094, z: 3491 }] },
                { kind: 'opHeld', op: 1, objId: DRAGON_BONES_ID, slot: 0, comId: INVENTORY_COM },
            ],
        );
        expect(count).toBe(3);
        expect(flushed).toBe(1);
        expect(written[0]).toBe(PROTO.INV_BUTTON4);
    });
});

describe('pure decision helpers', () => {
    test('computeHandoffComparison chooses ordinary trade over ground pickup and matches route tick math', () => {
        const ways = computeHandoffComparison();
        const trade = ways.find(w => w.method === 'ordinary-trade')!;
        const ground = ways.find(w => w.method === 'ground-pickup')!;
        expect(trade.chosen).toBe(true);
        expect(trade.strangerTheftRisk).toBe(false);
        expect(trade.totalTicksMin).toBe(1142);
        expect(trade.totalTicksMax).toBe(1143);
        expect(ground.chosen).toBe(false);
        expect(ground.strangerTheftRisk).toBe(true);
        expect(ground.totalTicksMin).toBe(1142);
        expect(estimateRouteTicks(13, 555, 1)).toBe(1142);
        expect(estimateRouteTicks(14, 555, 1)).toBe(1143);
    });

    test('planInProcessTradeTick rejects strangers immediately and never drops items on Tick-5 confirm overlap', () => {
        const stranger = planInProcessTradeTick(
            {
                tick: 4,
                specName: 'BigBoner',
                helperName: 'BigBonerb',
                specInv: [],
                helperInv: [],
                specTrade: { isOpen: true, screen: 'offer', partner: 'Stranger', myOffer: [], theirOffer: [] },
                helperTrade: { isOpen: false, myOffer: [], theirOffer: [] },
                specDialogOpen: false,
                helperDialogOpen: false,
            },
            INITIAL_TRADE_PAIR_STATE,
        );
        expect(stranger.specPackets).toEqual([{ kind: 'closeModal' }]);
        expect(stranger.done).toBe(false);

        // Tick-5 Helper PID confirm overlap: spec sends ONLY OpHeld4(glory, slot 0) + IfButton(2494), no OpHeld5.
        const starterRemaining: SlotItem[] = TUTORIAL_STARTER_ITEMS.slice(7).map(i => ({ id: i.id, slot: i.slot, count: 1 }));
        const overlap = planInProcessTradeTick(
            {
                tick: 5,
                specName: 'BigBoner',
                helperName: 'BigBonerb',
                specInv: starterRemaining,
                helperInv: [],
                specTrade: { isOpen: true, screen: 'confirm', partner: 'BigBonerb', myAccepted: true, myOffer: [], theirOffer: [] },
                helperTrade: { isOpen: true, screen: 'confirm', partner: 'BigBoner', myAccepted: false, myOffer: [], theirOffer: [] },
                specDialogOpen: false,
                helperDialogOpen: false,
            },
            INITIAL_TRADE_PAIR_STATE,
        );
        expect(overlap.helperPackets).toEqual([{ kind: 'ifButton', componentId: TRADE_CONFIRM_ACCEPT_COM }]);
        expect(overlap.specPackets).toEqual([
            { kind: 'opHeld', op: 4, objId: KIT_GLORY_ID, slot: 0, comId: INVENTORY_COM },
            { kind: 'ifButton', componentId: GLORY_EDGEVILLE_COM },
        ]);
        expect(overlap.specPackets.some(p => p.kind === 'opHeld' && p.op === 5)).toBe(false);
        expect(countUserEvents(overlap.specPackets)).toBeLessThanOrEqual(USER_EVENT_LIMIT);

        // One-sided visibility skew on arrival tick: waits instead of burning 5 drops before helper sees spec.
        const skewed = planInProcessTradeTick(
            {
                tick: 3,
                specName: 'BigBoner',
                helperName: 'BigBonerb',
                specInv: TUTORIAL_STARTER_ITEMS.slice(3).map(i => ({ id: i.id, slot: i.slot, count: 1 })),
                helperInv: [],
                specTrade: { isOpen: false, myOffer: [], theirOffer: [] },
                helperTrade: { isOpen: false, myOffer: [], theirOffer: [] },
                helperRefFromSpec: { index: 2, name: 'BigBonerb', x: 3222, z: 3223, distance: 1 },
                specRefFromHelper: undefined,
                specDialogOpen: false,
                helperDialogOpen: false,
            },
            INITIAL_TRADE_PAIR_STATE,
        );
        expect(skewed.specPackets).toEqual([]);
        expect(skewed.helperPackets).toEqual([]);
    });

    test('all 19 junk items (18 starter + Glory(3)) drop within the 5-tick Edgeville run and still click banker2 by Tick 13', () => {
        const inv: SlotItem[] = [
            ...TUTORIAL_STARTER_ITEMS.map(i => ({ id: i.id, slot: i.slot, count: 1 })),
            { id: GLORY_3_ID, slot: 18, count: 1 },
            { id: CERT_DRAGON_BONES_ID, slot: 19, count: 555 },
        ];
        const tiles: TileCoord[] = [
            { x: 3087, z: 3496, level: 0 }, // tick 9
            { x: 3089, z: 3494, level: 0 }, // tick 10
            { x: 3089, z: 3492, level: 0 }, // tick 11
            { x: 3091, z: 3491, level: 0 }, // tick 12
            { x: 3093, z: 3491, level: 0 }, // tick 13
        ];
        let st = createApproachState(5);
        let curInv = [...inv];
        let bankerClickTick = -1;
        for (let idx = 0; idx < tiles.length; idx++) {
            const tick = 9 + idx;
            const res = planEdgevilleApproachTick(
                {
                    tick,
                    pos: tiles[idx]!,
                    inv: curInv,
                    bankOpen: false,
                    dialogOpen: false,
                    dialogHasEdgeville: false,
                    nearbyNpcs: [
                        {
                            index: 99,
                            name: 'Banker',
                            x: EDGEVILLE_BANKER_TILE.x,
                            z: EDGEVILLE_BANKER_TILE.z,
                            optionsWithIndex: [{ text: 'Bank', opIndex: 3 }],
                        },
                    ],
                },
                st,
            );
            st = res.nextState;
            expect(countUserEvents(res.packets)).toBeLessThanOrEqual(USER_EVENT_LIMIT);
            for (const p of res.packets) {
                if (p.kind === 'opHeld' && p.op === 5) curInv = curInv.filter(x => x.slot !== p.slot);
                if (p.kind === 'opNpc' && p.option === 3) bankerClickTick = tick;
            }
        }
        expect(curInv).toEqual([{ id: CERT_DRAGON_BONES_ID, slot: 19, count: 555 }]);
        expect(bankerClickTick).toBe(13);
    });

    test('countNewDigMessages advances monotonically even as ring buffer evicts old entries', () => {
        let cur = INITIAL_DIG_CURSOR;
        const msgs: GameMessageLike[] = [];
        for (let i = 1; i <= 600; i++) {
            msgs.push({ text: 'You dig a hole in the ground...', observationId: i * 2 });
            if (msgs.length > 40) msgs.shift();
            cur = countNewDigMessages(msgs, cur);
        }
        expect(cur.seq).toBe(600);
        expect(cur.lastObsId).toBe(1200);
    });

    test('resolveBankBoneSlot defaults to slot 1 when bankItems are unobserved and learns exact slot once observed', () => {
        const obsBase: PrayerLoopObs = {
            tick: 14,
            pos: EDGEVILLE_BANK_STAND,
            prayerLevel: 1,
            prayerXp: 0,
            inv: [{ id: CERT_DRAGON_BONES_ID, slot: 1, count: 555 }],
            bankOpen: true,
            bankItems: [],
            bankObserved: false,
            digMsgSeq: 0,
            bankerNpcIndex: 99,
        };
        expect(resolveBankBoneSlot(obsBase, DEFAULT_BANK_BONE_SLOT)).toBe(1);
        expect(
            resolveBankBoneSlot(
                { ...obsBase, bankItems: [{ id: COINS_ID, slot: 0, count: 25 }], bankObserved: true },
                DEFAULT_BANK_BONE_SLOT,
            ),
        ).toBe(1);
        expect(
            resolveBankBoneSlot(
                {
                    ...obsBase,
                    inv: [],
                    bankItems: [
                        { id: COINS_ID, slot: 0, count: 25 },
                        { id: 999, slot: 1, count: 1 },
                        { id: DRAGON_BONES_ID, slot: 2, count: 527 },
                    ],
                    bankObserved: true,
                },
                DEFAULT_BANK_BONE_SLOT,
            ),
        ).toBe(2);
    });

    test('buildReloadAheadBurst stays within USER_EVENT_LIMIT=5 on Load #1 (4 pkts) and Loads #2..#20 (3 pkts)', () => {
        const load1 = buildReloadAheadBurst(
            {
                tick: 14,
                pos: EDGEVILLE_BANK_STAND,
                prayerLevel: 1,
                prayerXp: 0,
                inv: [{ id: CERT_DRAGON_BONES_ID, slot: 1, count: 555 }],
                bankOpen: true,
                digMsgSeq: 0,
            },
            1,
        );
        expect(load1.wasFirstLoad).toBe(true);
        expect(countUserEvents(load1.packets)).toBe(4);
        expect(load1.packets[0]).toEqual({ kind: 'invButton4', objId: CERT_DRAGON_BONES_ID, slot: 1, comId: BANK_SIDE_COM });
        expect(load1.packets[1]).toEqual({ kind: 'invButton4', objId: DRAGON_BONES_ID, slot: 1, comId: BANK_MAIN_COM });
        expect(load1.packets[2]).toEqual({ kind: 'moveGameClick', ctrlHeld: 0, waypoints: [{ x: 3094, z: 3491 }] });
        expect(load1.packets[3]).toEqual({ kind: 'opHeld', op: 1, objId: DRAGON_BONES_ID, slot: 0, comId: INVENTORY_COM });

        const load2 = buildReloadAheadBurst(
            {
                tick: 71,
                pos: EDGEVILLE_BANK_STAND,
                prayerLevel: 40,
                prayerXp: 50_400,
                inv: [],
                bankOpen: true,
                digMsgSeq: 28,
            },
            1,
        );
        expect(load2.wasFirstLoad).toBe(false);
        expect(countUserEvents(load2.packets)).toBe(3);
    });

    test('helper utilities handle junk drops, free slots, banker selection, next-action prep, and safe bank errors', () => {
        expect(predictFirstFreeSlot([{ id: 1351, slot: 1, count: 1 }])).toBe(0);
        expect(firstFreeBankSlot([{ id: COINS_ID, slot: 0, count: 25 }])).toBe(1);
        expect(planJunkDropSlots([{ id: GLORY_3_ID, slot: 0, count: 1 }, { id: CERT_DRAGON_BONES_ID, slot: 1, count: 555 }], new Set([CERT_DRAGON_BONES_ID]), 4)).toEqual([
            { slot: 0, id: GLORY_3_ID },
        ]);
        expect(
            findEdgevilleBanker([
                { index: 10, name: 'Banker', x: 3096, z: 3489, optionsWithIndex: [{ text: 'Bank', opIndex: 3 }] },
                { index: 11, name: 'Banker', x: 3096, z: 3491, optionsWithIndex: [{ text: 'Bank', opIndex: 3 }] },
            ])?.index,
        ).toBe(11);
        expect(
            hasEdgevilleKit([
                { id: KIT_GLORY_ID, slot: 0, count: 1 },
                { id: CERT_DRAGON_BONES_ID, slot: 1, count: 555 },
            ]),
        ).toBe(true);
        expect(
            prepareNextAfterBury(
                {
                    tick: 1141,
                    pos: EDGEVILLE_BANK_STAND,
                    prayerLevel: 98,
                    prayerXp: 997_200,
                    inv: [{ id: DRAGON_BONES_ID, slot: 22, count: 1 }],
                    bankOpen: false,
                    digMsgSeq: 554,
                },
                22,
                1143,
                PRAYER_LEVEL_99_XP,
                true,
            ),
        ).toEqual({ kind: 'none', dueTick: 1143 });
        expect(
            canReloadAhead(
                {
                    tick: 14,
                    pos: EDGEVILLE_BANK_STAND,
                    prayerLevel: 1,
                    prayerXp: 0,
                    inv: [{ id: GLORY_3_ID, slot: 0, count: 1 }],
                    bankOpen: true,
                    digMsgSeq: 0,
                },
                createPrayerLoopState(),
            ),
        ).toBe(false);
        const outOfBones = planSafeBankStep(
            {
                tick: 100,
                pos: EDGEVILLE_BANK_STAND,
                prayerLevel: 50,
                prayerXp: 100_000,
                inv: [],
                bankOpen: true,
                bankItems: [{ id: COINS_ID, slot: 0, count: 25 }],
                bankObserved: true,
                digMsgSeq: 50,
            },
            createPrayerLoopState({ mode: 'safe' }),
        );
        expect(outOfBones.error).toBe('out of dragon bones in bank');
    });
});

describe('full 1-to-99 rev-289 simulation: nominal, PID, late-click resync, and blind-failure safe fallback', () => {
    test('Helper PID ordinary trade reaches Level 99 in exact 1,142 ticks (13t start + 20 blind loads)', () => {
        const res = runSimulatedEdgevilleRun({ pidOrder: 'helper-first' });
        expect(res.startBankOpenPlaytime).toBe(13);
        expect(res.level99Playtime).toBe(1142);
        expect(res.prayerXp).toBe(999_000);
        expect(res.mode).toBe('blind');
        expect(res.reloadsCompleted).toBe(20);
        expect(res.lateClicks).toBe(0);
        expect(res.blindFailures).toBe(0);
        expect(res.droppedClicks).toBe(0);
    });

    test('Specialist PID ordinary trade reaches Level 99 in exact 1,143 ticks (14t start, -6 vs Rank 1 1,149)', () => {
        const res = runSimulatedEdgevilleRun({ pidOrder: 'spec-first' });
        expect(res.startBankOpenPlaytime).toBe(14);
        expect(res.level99Playtime).toBe(1143);
        expect(res.prayerXp).toBe(999_000);
        expect(res.mode).toBe('blind');
        expect(res.blindFailures).toBe(0);
    });

    test('PID reroll on Tick-5 confirm overlap does not cancel trade and recovers immediately on Tick 6 (1,143t)', () => {
        const res = runSimulatedEdgevilleRun({ pidOrder: 'helper-first', flipPidOnTick: 5 });
        expect(res.startBankOpenPlaytime).toBe(14);
        expect(res.level99Playtime).toBe(1143);
        expect(res.mode).toBe('blind');
        expect(res.blindFailures).toBe(0);
    });

    test('1-tick late bury click costs exact +1 tick (1,143) and falls back into step at once', () => {
        const res = runSimulatedEdgevilleRun({
            pidOrder: 'helper-first',
            delaySpecPacketsAtTicks: new Set([20]),
        });
        expect(res.level99Playtime).toBe(1143);
        expect(res.lateClicks).toBe(1);
        expect(res.blindFailures).toBe(0);
        expect(res.mode).toBe('blind');
    });

    test('late bury, late OpNpc3 bank-open, and late blind reload burst each cost exact +1 tick (+3 -> 1,145)', () => {
        // Tick 20 = bone #4 bury, Tick 71 = OpNpc3 bank reopen (shifted +1 from 70), Tick 129 = Load #3 blind reload (shifted +2 from 128).
        const res = runSimulatedEdgevilleRun({
            pidOrder: 'helper-first',
            delaySpecPacketsAtTicks: new Set([20, 71, 130]),
        });
        expect(res.level99Playtime).toBe(1145);
        expect(res.lateClicks).toBe(3);
        expect(res.blindFailures).toBe(0);
        expect(res.mode).toBe('blind');
    });

    test('completely dropped bury click re-sends same slot and reaches Level 99 (+2t -> 1,144)', () => {
        const res = runSimulatedEdgevilleRun({
            pidOrder: 'helper-first',
            dropSpecPacketsAtTicks: new Set([20]),
        });
        expect(res.level99Playtime).toBe(1144);
        expect(res.droppedClicks).toBe(1);
        expect(res.mode).toBe('blind');
    });

    test('safe fallback completes Level 99 when own-tile MoveClick fails to close bank', () => {
        const res = runSimulatedEdgevilleRun({ failMoveClickClose: true });
        expect(res.prayerXp).toBe(999_000);
        expect(res.mode).toBe('safe');
        expect(res.blindFailures).toBe(3);
        expect(res.lastFailureReason).toBe('blind_close_failed_bank_still_open');
        expect(res.level99Playtime).toBeLessThan(1210);
    });

    test('safe fallback completes Level 99 when same-tick OpHeld1 after blind withdraw is rejected', () => {
        const res = runSimulatedEdgevilleRun({ failSameTickBuryAfterWithdraw: true });
        expect(res.prayerXp).toBe(999_000);
        expect(res.mode).toBe('safe');
        expect(res.blindFailures).toBe(3);
        expect(res.lastFailureReason).toBe('blind_bury_missed_after_withdraw');
        expect(res.level99Playtime).toBeLessThan(1210);
    });

    test('safe fallback completes Level 99 when Load #1 blind deposit fails (noted bones remain in pack)', () => {
        const res = runSimulatedEdgevilleRun({ failFirstDeposit: true });
        expect(res.prayerXp).toBe(999_000);
        expect(res.mode).toBe('blind');
        expect(res.blindFailures).toBe(1);
        expect(res.lastFailureReason).toBe('blind_deposit_failed_noted_still_held');
        expect(res.level99Playtime).toBeLessThan(1210);
    });

    test('safe fallback discovers shifted bank slot and completes Level 99 when slot 1 is wrong and first bank view is hidden', () => {
        const res = runSimulatedEdgevilleRun({
            extraBankItemsBeforeCoins: 2,
            hideBankItemsOnFirstOpen: true,
        });
        expect(res.prayerXp).toBe(999_000);
        expect(res.mode).toBe('blind');
        expect(res.blindFailures).toBe(1);
        expect(res.lastFailureReason).toBe('blind_withdraw_failed_pack_empty');
        expect(res.level99Playtime).toBeLessThan(1210);
    });
});

describe('bench case wiring in scripts/measure/specialist-fast-skills-cases.ts', () => {
    test('skiller:prayer:specialist uses 1 Lumbridge kit helper with Glory(4) + 555 noted dragon bones', () => {
        const src = readFileSync(join(ROOT, 'scripts/measure/specialist-fast-skills-cases.ts'), 'utf8');
        expect(src).toContain('PRAYER_EDGEVILLE_KIT');
        expect(src).toContain('PRAYER_HELPER_COUNT');
        expect(src).toContain('CERT_DRAGON_BONES_ID');
        expect(src).toContain("scriptArgs: ['prayer', 'specialist', 'CAP=1350', helperArg(PRAYER_HELPER_COUNT)]");
        expect(src).toContain('staticCompanion(0, { x: 3222, z: 3223, level: 0 }, PRAYER_EDGEVILLE_KIT.give)');
        expect(PRAYER_HELPER_COUNT).toBe(1);
        expect(PRAYER_EDGEVILLE_KIT.give).toEqual([
            { id: KIT_GLORY_ID, count: 1 },
            { id: CERT_DRAGON_BONES_ID, count: 555 },
        ]);
    });
});

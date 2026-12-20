import type { BotSDK } from '../../../../vendor/rs-sdk/sdk/index';
import { isPlayerChat } from '../../../../vendor/rs-sdk/sdk/types';
import { ServerProt } from '../../../../vendor/rs-sdk/server/webclient/src/io/ServerProt';
import { SKILL_NAMES as STANDARD_SKILL_NAMES } from '../../../../vendor/rs-sdk/server/webclient/src/bot/types';
import { assertActionScope } from '../action-scope';
import { setEquipmentObserved } from '../container-observation';
import type { TickRecorder } from '../tick-record';
import { createLockstepClock } from './lockstep';
import { prepareCharacterDesign } from '../character-design';
import { createLandingHold } from '../landing-hold';
import { opcodeTap, type OpcodeTap, type PacketCounts } from './packet-counts';
import type { BankObservation, ClientLike, Shim } from './types';

type Queued = { actionId: string; action: { type: string; ticks?: number } };

const STANDARD_SKILLS_PROTO: object = (() => {
    const proto = Object.create(Array.prototype);
    for (let i = 0; i < STANDARD_SKILL_NAMES.length; i++) {
        const name = STANDARD_SKILL_NAMES[i]!;
        if (name.startsWith('Stat')) continue;
        const idx = i;
        Object.defineProperty(proto, name, {
            get(this: unknown[]) { return this[idx]; },
            enumerable: false,
            configurable: true,
        });
    }
    return proto;
})();

function isStandardSkillArray(skills: any[]): boolean {
    if (skills.length !== STANDARD_SKILL_NAMES.length) return false;
    for (let i = 0; i < STANDARD_SKILL_NAMES.length; i++) {
        if (skills[i]?.name !== STANDARD_SKILL_NAMES[i]) return false;
    }
    return true;
}

function isPlaceholderSkillName(name: string): boolean {
    if (name.length <= 4) return false;
    if ((name.charCodeAt(0) | 32) !== 115
        || (name.charCodeAt(1) | 32) !== 116
        || (name.charCodeAt(2) | 32) !== 97
        || (name.charCodeAt(3) | 32) !== 116) return false;
    for (let i = 4; i < name.length; i++) {
        const c = name.charCodeAt(i);
        if (c < 48 || c > 57) return false;
    }
    return true;
}

function createInventoryTracker(client: ClientLike, isStopped: () => boolean, getTick: () => number) {
    // ifMutable is used by text/model packets too. Only inventory packets for the
    // bank component establish data readiness. ptype0 + packetsReceived identify
    // the current dispatch (incoming.ts records both before calling ifMutable).
    const originalMutable = client.ifMutable;
    setEquipmentObserved(client, false);
    let seenPacket = -1, bankGeneration = 0, bankAt = 0, bankReady = false, pendingBank = 0, bankWasOpen = false;
    const trackedMutable = originalMutable ? function (id: number) {
        const component = originalMutable.call(client, id);
        const packet = client.packetsReceived, opcode = client.ptype0;
        if (packet == null || packet === seenPacket) return component;
        seenPacket = packet;
        if ((id !== 5382 && id !== 1688) || !component || (opcode !== ServerProt.UPDATE_INV_FULL && opcode !== ServerProt.UPDATE_INV_PARTIAL && opcode !== ServerProt.UPDATE_INV_STOP_TRANSMIT)) return component;
        if (id === 1688) {
            // Invalidate immediately; publish only after the handler fills all slots.
            const slots = component as { linkObjType?: unknown; linkObjNumber?: unknown };
            const wasReady = opcode !== ServerProt.UPDATE_INV_STOP_TRANSMIT && !!slots.linkObjType && !!slots.linkObjNumber;
            if (opcode !== ServerProt.UPDATE_INV_PARTIAL) setEquipmentObserved(client, false);
            queueMicrotask(() => {
                if (!isStopped() && opcode !== ServerProt.UPDATE_INV_PARTIAL) setEquipmentObserved(client, wasReady);
            });
            return component;
        }
        pendingBank++;
        // The packet handler fills the component after ifMutable returns. Publish
        // readiness after that synchronous handler, never while it is half filled.
        queueMicrotask(() => {
            pendingBank--;
            if (isStopped()) return;
            if (opcode === ServerProt.UPDATE_INV_STOP_TRANSMIT) { bankReady = false; bankWasOpen = false; return; }
            if (opcode === ServerProt.UPDATE_INV_FULL) bankReady = true;
            if (bankReady) { bankGeneration++; bankAt = Date.now(); }
        });
        return component;
    } : undefined;
    if (trackedMutable) client.ifMutable = trackedMutable;
    return {
        bankObservation(): BankObservation | null {
            if (isStopped()) return null;
            if (client.mainModalId !== 5292) {
                if (bankWasOpen) { bankReady = false; bankWasOpen = false; }
                return null;
            }
            if (!bankReady || pendingBank) return null;
            bankWasOpen = true;
            // Read the client now, not the SDK's previous PLAYER_INFO snapshot.
            const state = client.collectBotState(getTick()) as { bank?: { isOpen?: boolean; items?: BankObservation['items'] } };
            if (!state?.bank?.isOpen || !Array.isArray(state.bank.items)) return null;
            return { generation: bankGeneration, at: bankAt, items: state.bank.items.map(i => ({ id: i.id, name: i.name, count: i.count })) };
        },
        restore() {
            setEquipmentObserved(client, false);
            if (trackedMutable && client.ifMutable === trackedMutable) client.ifMutable = originalMutable;
        },
    };
}

// Runs BotSDK + BotActions in the same process as a LiteClient, with no gateway.
// BotSDK only speaks WebSocket (sdk/index.ts:272), so the shim fakes a connected socket and feeds it the
// same messages the gateway would (see research/phase2-recon.md section 1).
export function createShim(client: ClientLike, sdk: BotSDK, guard?: (action: unknown) => string | null, packets?: PacketCounts): Shim {
    const s = sdk as any;
    let tick = 0;
    let stopped = false;
    let running = false;
    let waitLeft = 0;
    let queuedLandingUntil = 0;
    let waitDone: (() => void) | null = null;
    const queue: Queued[] = [];
    let recorder: TickRecorder | null = null;
    let taps: OpcodeTap | null = null;
    let commands = 0;
    const indexes = new Map<string, number>();
    const listeners = new Set<() => void>();
    // Each command the client answered, with the tick it was sent on (session-stand.ts reads them).
    const commandListeners = new Set<(sentAt: number, action: unknown, result: unknown) => void>();
    const answered = (sentAt: number, action: unknown, result: unknown) => {
        for (const cb of commandListeners) { try { cb(sentAt, action, result); } catch { /* a watch must not stop the queue */ } }
    };
    let listenersDirty = false;
    // A click the server would drop after a loc or NPC op's teleport waits for the first tick it accepts (landing-hold.ts).
    const hold = createLandingHold();
    const npcTypeId = (action: unknown): number | undefined => {
        if (!action || typeof action !== 'object') return undefined;
        const a = action as { npcId?: unknown; npcIndex?: unknown };
        if (typeof a.npcId === 'number') return a.npcId;
        if (typeof a.npcIndex !== 'number') return undefined;
        const npcs = (client as { npc?: Record<number, { type?: { id?: unknown } } | null> }).npc;
        const id = npcs?.[a.npcIndex]?.type?.id;
        return typeof id === 'number' ? id : undefined;
    };
    const MAGIC_SKILL_INDEX = 6; // SKILL_NAMES[6] === 'Magic' (webclient/src/bot/types.ts:7)
    const magicXp = (): number | undefined => {
        const xp = (client as { statXP?: ArrayLike<number> }).statXP?.[MAGIC_SKILL_INDEX];
        return typeof xp === 'number' && Number.isFinite(xp) ? xp : undefined;
    };
    const holdWaits = new Set<() => void>();
    let teleported = false, lastTile: string | null = null, hookedPlayer: object | null = null, lastMessageObs = -1;
    // The server places the local player by teleport with player-info op 3, which the client applies through
    // ClientEntity.teleport (lite/protocol/entities.ts:105-109). Walk and run steps are ops 1 and 2.
    const hookTeleport = () => {
        const lp = (client as { localPlayer?: { teleport?: (...args: unknown[]) => unknown } | null }).localPlayer;
        if (!lp || lp === hookedPlayer || typeof lp.teleport !== 'function') return;
        const own = lp.teleport;
        lp.teleport = function (this: unknown, ...args: unknown[]) { teleported = true; return own.apply(this, args); };
        hookedPlayer = lp;
    };
    const untilTick = (target: number) => new Promise<void>(resolve => {
        const done = () => { listeners.delete(check); holdWaits.delete(done); resolve(); };
        const check = () => { if (tick >= target || stopped) done(); };
        holdWaits.add(done);
        listeners.add(check);
    });
    let listenerSnapshot: (() => void)[] = [];
    const rawListenerAdd = listeners.add.bind(listeners);
    const rawListenerDelete = listeners.delete.bind(listeners);
    listeners.add = (l: () => void) => { listenersDirty = true; return rawListenerAdd(l); };
    listeners.delete = (l: () => void) => { const deleted = rawListenerDelete(l); if (deleted) listenersDirty = true; return deleted; };
    const inventory = createInventoryTracker(client, () => stopped, () => tick);

    // Real BotSDK instances accept direct in-process delivery, avoiding a full-state JSON.stringify + JSON.parse
    // copy on every game tick and action. Unit doubles with custom handleMessage keep the JSON path.
    const canDeliverDirect = !Object.prototype.hasOwnProperty.call(s, 'handleMessage')
        && typeof s.chatHistory?.record === 'function'
        && s.stateListeners instanceof Set
        && s.pendingActions instanceof Map
        && s.config && typeof s.config === 'object';
    let lastChatLen = -1;
    let lastChatHead: unknown = null;
    let lastChatTail: unknown = null;
    const deliver = (msg: { type: string; state?: any; stateReceivedAt?: number; actionId?: string; result?: unknown; maxMessageLength?: number }) => {
        if (msg.type === 'sdk_state' && msg.state?.player && msg.state.player.index === undefined) {
            const slot = (client as { selfSlot?: unknown }).selfSlot;
            if (typeof slot === 'number' && slot >= 0) msg.state.player.index = slot;
        }
        if (!canDeliverDirect) {
            s.handleMessage(JSON.stringify(msg));
            return;
        }
        if (msg.type === 'sdk_info' && typeof msg.maxMessageLength === 'number' && msg.maxMessageLength > 0) {
            s.serverMaxMessageLength = msg.maxMessageLength;
            return;
        }
        if (msg.type === 'sdk_state' && msg.state) {
            const st = msg.state;
            if (s.config.showChat === false && st.gameMessages) {
                let hasChat = false;
                for (let i = 0; i < st.gameMessages.length; i++) {
                    if (isPlayerChat(st.gameMessages[i].type)) { hasChat = true; break; }
                }
                if (hasChat) st.gameMessages = st.gameMessages.filter((m: { type: number }) => !isPlayerChat(m.type));
            }
            if (st.gameMessages) {
                const msgs = st.gameMessages;
                const len = msgs.length;
                const head = len > 0 ? msgs[0] : null;
                const tail = len > 0 ? msgs[len - 1] : null;
                if (len !== lastChatLen || head !== lastChatHead || tail !== lastChatTail) {
                    lastChatLen = len;
                    lastChatHead = head;
                    lastChatTail = tail;
                    s.chatHistory.record(msgs);
                }
            }
            const npDesc = Object.getOwnPropertyDescriptor(st, 'nearbyPlayers');
            if (npDesc?.get) {
                const origGet = npDesc.get;
                Object.defineProperty(st, 'nearbyPlayers', {
                    enumerable: true,
                    configurable: true,
                    get() {
                        const arr = origGet.call(st);
                        if (arr && arr.length > 0) {
                            for (let i = 0; i < arr.length; i++) {
                                const p = arr[i];
                                if (p && p.worldX === undefined) { p.worldX = p.x; p.worldZ = p.z; }
                            }
                        }
                        Object.defineProperty(st, 'nearbyPlayers', { value: arr, enumerable: true, writable: true, configurable: true });
                        return arr;
                    },
                    set(v) {
                        Object.defineProperty(st, 'nearbyPlayers', { value: v, enumerable: true, writable: true, configurable: true });
                    },
                });
            } else if (st.nearbyPlayers && st.nearbyPlayers.length > 0) {
                for (let i = 0; i < st.nearbyPlayers.length; i++) {
                    const p = st.nearbyPlayers[i];
                    if (p && p.worldX === undefined) { p.worldX = p.x; p.worldZ = p.z; }
                }
            }
            const patchTrade = (tr: any) => {
                if (!tr) return tr;
                const myOffer = tr.myOffer;
                if (myOffer && myOffer.length > 0) {
                    for (let i = 0; i < myOffer.length; i++) {
                        const item = myOffer[i];
                        if (item && item.amount === undefined) item.amount = item.count;
                    }
                }
                const theirOffer = tr.theirOffer;
                if (theirOffer && theirOffer.length > 0) {
                    for (let i = 0; i < theirOffer.length; i++) {
                        const item = theirOffer[i];
                        if (item && item.amount === undefined) item.amount = item.count;
                    }
                }
                return tr;
            };
            const trDesc = Object.getOwnPropertyDescriptor(st, 'trade');
            if (trDesc?.get) {
                const origGet = trDesc.get;
                Object.defineProperty(st, 'trade', {
                    enumerable: true,
                    configurable: true,
                    get() {
                        const tr = patchTrade(origGet.call(st));
                        Object.defineProperty(st, 'trade', { value: tr, enumerable: true, writable: true, configurable: true });
                        return tr;
                    },
                    set(v) {
                        Object.defineProperty(st, 'trade', { value: v, enumerable: true, writable: true, configurable: true });
                    },
                });
            } else if (st.trade) {
                patchTrade(st.trade);
            }
            const attachSkillsProto = (skillsArr: any) => {
                if (!skillsArr) return skillsArr;
                if (isStandardSkillArray(skillsArr)) {
                    Object.setPrototypeOf(skillsArr, STANDARD_SKILLS_PROTO);
                } else {
                    for (let i = 0; i < skillsArr.length; i++) {
                        const skill = skillsArr[i];
                        const name = skill?.name;
                        if (name && !isPlaceholderSkillName(name)) {
                            Object.defineProperty(skillsArr, name, { value: skill, enumerable: false, writable: true, configurable: true });
                        }
                    }
                }
                return skillsArr;
            };
            const skDesc = Object.getOwnPropertyDescriptor(st, 'skills');
            if (skDesc?.get) {
                const origGet = skDesc.get;
                Object.defineProperty(st, 'skills', {
                    enumerable: true,
                    configurable: true,
                    get() {
                        const sk = attachSkillsProto(origGet.call(st));
                        Object.defineProperty(st, 'skills', { value: sk, enumerable: true, writable: true, configurable: true });
                        return sk;
                    },
                    set(v) {
                        Object.defineProperty(st, 'skills', { value: v, enumerable: true, writable: true, configurable: true });
                    },
                });
            } else if (st.skills) {
                attachSkillsProto(st.skills);
            }
            s.state = st;
            s.stateReceivedAt = msg.stateReceivedAt || Date.now();
            for (const listener of s.stateListeners as Set<(state: unknown) => void>) {
                try { listener(st); } catch (e) { console.error('State listener error:', e); }
            }
            return;
        }
        if (msg.type === 'sdk_action_result' && msg.actionId) {
            const pending = (s.pendingActions as Map<string, { resolve(r: unknown): void; reject(e: Error): void; timeout?: ReturnType<typeof setTimeout> }>).get(msg.actionId);
            if (pending) {
                if (pending.timeout) clearTimeout(pending.timeout);
                s.pendingActions.delete(msg.actionId);
                if (msg.result) pending.resolve(msg.result);
                else pending.reject(Object.assign(new Error('No result in action response'), { name: 'ActionDispatchError', reason: 'error' }));
            }
            return;
        }
        s.handleMessage(JSON.stringify(msg));
    };
    const pushState = (kind: 's' | 'p' = 'p') => {
        const state = client.collectBotState(tick);
        recorder?.publish(tick, state, kind);
        deliver({ type: 'sdk_state', state, stateReceivedAt: Date.now() });
        return state;
    };
    const execute = (action: unknown) => {
        assertActionScope(action);
        const refusal = guard?.(action);
        if (refusal) return { success: false, reason: 'unowned_partner', message: refusal };
        const dispatched = (result: unknown) => {
            const reply = result as { success?: unknown; phase?: unknown } | null;
            // Protocol actions append bytes synchronously. Send them before a
            // promise continuation or a busy packet pump can delay the flush.
            if (!stopped && reply?.success === true && reply.phase === 'dispatch') client.flush?.();
            return result;
        };
        if ((action as { type?: string } | null)?.type === 'acceptCharacterDesign') prepareCharacterDesign(client);
        const result = client.executeBotAction(action);
        return result && typeof (result as { then?: unknown }).then === 'function'
            ? Promise.resolve(result).then(dispatched) : dispatched(result);
    };

    const originalPacketPump = client.pumpPackets;
    let pumpingPackets = false, pendingTicks = 0;
    const lockstep = createLockstepClock(client, listeners, {
        getTick: () => tick,
        isStopped: () => stopped,
        isRunning: () => running,
        getWaitLeft: () => Math.max(waitLeft, queuedLandingUntil - tick),
    });

    const publishTick = () => {
        if (stopped) return;
        lockstep.onTickPublishStart();
        const listenersBefore = listeners.size;
        try {
            // The opcodes that the commands of the closing tick encoded, before the next tick's state.
            if (recorder && taps) recorder.packets(tick, taps.take());
            tick++;
            const t0 = performance.now();
            const state = pushState('s') as { player?: { worldX?: number; worldZ?: number; level?: number }; dialog?: { isOpen?: boolean };
                gameMessages?: { type?: number; text?: string; observationId?: number }[] } | null;
            const p = state?.player;
            const tile = p ? `${p.worldX},${p.worldZ},${p.level}` : null;
            // The game messages that this tick shows for the first time (a script's mes is type 0).
            const texts: string[] = [];
            let seenObs = lastMessageObs;
            for (const m of state?.gameMessages ?? []) {
                if (typeof m.observationId !== 'number' || m.observationId <= lastMessageObs) continue;
                seenObs = Math.max(seenObs, m.observationId);
                if (m.type === 0 && typeof m.text === 'string') texts.push(m.text);
            }
            lastMessageObs = seenObs;
            const mainModalId = typeof (client as { mainModalId?: unknown }).mainModalId === 'number'
                ? (client as { mainModalId: number }).mainModalId
                : undefined;
            hold.tick(tick, teleported, tile !== null && lastTile !== null && tile !== lastTile, !!state?.dialog?.isOpen, texts, magicXp(), mainModalId);
            teleported = false;
            if (tile !== null) lastTile = tile;
            hookTeleport();
            const t1 = performance.now();
            if (waitLeft > 0 && --waitLeft === 0) waitDone?.();
            // Like SDL_DispatchEventWatchList: freeze this dispatch's membership,
            // but respect removals. A new wait must start on the next game tick.
            if (listenersDirty) {
                listenerSnapshot = [...listeners];
                listenersDirty = false;
            }
            const snap = listenerSnapshot;
            for (let i = 0; i < snap.length; i++) {
                const l = snap[i]!;
                if (listeners.has(l)) l();
            }
            // A one-time tick wait (nextTick, a tick stream's step) leaves the set as it fires.
            lockstep.onTickDispatched(listenersBefore, t1 - t0, performance.now() - t1);
        } catch (e) {
            console.error('[inprocess] tick handler error', e);
        }
        lockstep.afterTickPublish();
    };
    const onGameTick = () => {
        // PLAYER_INFO can precede interface packets in the same socket batch.
        // LiteClient also snaps authoritative positions only after draining it.
        if (pumpingPackets) pendingTicks++;
        else {
            packets?.drain(tick, 1, true);
            publishTick();
        }
    };
    const drainOnce = originalPacketPump ? async () => {
        pumpingPackets = true;
        const t0 = performance.now();
        lockstep.beforePacketPump();
        try { await originalPacketPump.call(client); }
        catch (error) { packets?.drain(tick, 0, true); pendingTicks = 0; throw error; }
        finally { pumpingPackets = false; lockstep.recordPumpMs(performance.now() - t0); }
        const count = pendingTicks;
        pendingTicks = 0;
        packets?.drain(tick, count);
        for (let i = 0; i < count && !stopped; i++) publishTick();
    } : undefined;
    // One pump at a time: the session loop and the lockstep socket listener both ask for one.
    let pumpTail: Promise<void> = Promise.resolve();
    const drainPacketBatch = drainOnce ? () => { const run = pumpTail.then(drainOnce); pumpTail = run.catch(() => {}); return run; } : undefined;

    const pump = async () => {
        if (running || stopped) return;
        const next = queue.shift();
        if (!next) return;
        running = true;
        let result: unknown;
        let sentAt = -1;
        try {
            if (next.action.type === 'wait') {
                // The executor does not time waits (ActionExecutor.ts:48); the runner counts ticks.
                waitLeft = Math.max(1, next.action.ticks ?? 1);
                await new Promise<void>(r => { waitDone = r; });
                waitDone = null;
                result = { success: true, message: 'waited' };
            } else {
                let ready = hold.readyAt(next.action, tick);
                while (ready > tick) {
                    // The executor cannot run until the engine advances past this landing.
                    // Only this queued action grants a clock wait. A direct click can coexist with other work.
                    queuedLandingUntil = ready;
                    try { await untilTick(ready); } finally { queuedLandingUntil = 0; }
                    if (stopped) return;
                    ready = hold.readyAt(next.action, tick);
                }
                hold.sent(next.action, tick, npcTypeId(next.action), magicXp());
                sentAt = tick;
                const pending = execute(next.action);
                if (pending && typeof (pending as { then?: unknown }).then === 'function') {
                    lockstep.setActionPending(true);
                    try { result = await pending; } finally { lockstep.setActionPending(false); }
                } else result = pending;
            }
        } catch (e) {
            result = { success: false, reason: 'error', message: String(e) };
        }
        running = false;
        if (stopped) return;
        const index = indexes.get(next.actionId);
        if (index !== undefined) { indexes.delete(next.actionId); recorder?.result(tick, index, result); }
        if (sentAt >= 0) answered(sentAt, next.action, result);
        deliver({ type: 'sdk_action_result', actionId: next.actionId, result });
        if (next.action.type !== 'wait' && next.action.type !== 'none' && next.action.type !== 'scanNearbyLocs' && next.action.type !== 'scanGroundItems') {
            pushState();
        }
        void pump();
    };

    return {
        start() {
            s.ws = { readyState: WebSocket.OPEN, close() {} };
            s.connectionState = 'connected';
            s.authenticated = true;
            s.send = (msg: { type: string; actionId?: string; action?: Queued['action'] }) => {
                if (msg.type === 'sdk_action' && msg.actionId && msg.action) {
                    if (recorder) { const index = commands++; indexes.set(msg.actionId, index); recorder.action(tick, index, msg.action, false); }
                    queue.push({ actionId: msg.actionId, action: msg.action });
                    void pump();
                }
            };
            const max = client.getMaxMessageLength?.();
            if (max) deliver({ type: 'sdk_info', maxMessageLength: max });
            lockstep.installSdkHooks(s);
            if (drainPacketBatch) client.pumpPackets = drainPacketBatch;
            lockstep.installTickClock();
            client.setOnGameTickCallback(onGameTick);
            lockstep.installEagerRead(!!drainPacketBatch);
            hookTeleport();
        },
        stop(reason: string) {
            if (stopped) return;
            stopped = true;
            try { lockstep.stop(); } finally { packets?.stop(tick); }
            inventory.restore();
            client.setOnGameTickCallback(null);
            lockstep.stopEagerRead();
            pendingTicks = 0;
            if (drainPacketBatch && client.pumpPackets === drainPacketBatch) client.pumpPackets = originalPacketPump;
            lockstep.restoreTickClock();
            queue.length = 0;
            indexes.clear();
            for (const release of [...holdWaits]) release();
            listeners.clear();
            listenerSnapshot = [];
            listenersDirty = false;
            if (recorder && taps) recorder.packets(tick, taps.take());
            taps?.restore();
            taps = null;
            recorder?.end(tick, reason);
            recorder = null;
            waitDone?.();
            s.connectionState = 'disconnected';
            s.ws = null;
            // Same as the SDK's own socket-close path (sdk/index.ts:315-319).
            for (const [, pending] of s.pendingActions as Map<string, { reject(e: Error): void; timeout?: ReturnType<typeof setTimeout> }>) {
                if (pending.timeout) clearTimeout(pending.timeout);
                pending.reject(Object.assign(new Error(`Session ended: ${reason}`), { reason: 'disconnected' }));
            }
            s.pendingActions.clear();
        },
        tick: () => tick,
        bankObservation: () => inventory.bankObservation(),
        onTick(cb) {
            // Identity belongs to the subscription, even when a callback is
            // removed and re-added during the same dispatch.
            const listener = () => cb();
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        async direct(action) {
            if (stopped) return { success: false, message: 'session stopped' };
            let ready = hold.readyAt(action, tick);
            while (ready > tick) {
                await untilTick(ready);
                if (stopped) return { success: false, message: 'session stopped' };
                ready = hold.readyAt(action, tick);
            }
            hold.sent(action, tick, npcTypeId(action), magicXp());
            const sentAt = tick;
            if (!recorder) { const result = await execute(action); if (!stopped) answered(sentAt, action, result); return result; }
            const index = commands++, own = recorder;
            own.action(tick, index, action, true);
            const result = await execute(action);
            own.result(tick, index, result);
            if (!stopped) answered(sentAt, action, result);
            return result;
        },
        onCommand(cb) {
            const listener = (sentAt: number, action: unknown, result: unknown) => cb(sentAt, action, result);
            commandListeners.add(listener);
            return () => commandListeners.delete(listener);
        },
        record(next) {
            if (recorder && recorder !== next) recorder.end(tick, 'record replaced');
            recorder = stopped ? null : next;
            if (recorder && !taps) taps = opcodeTap(client) ?? null;
            if (recorder) recorder.publish(tick, client.collectBotState(tick), 'p');
        },
    };
}

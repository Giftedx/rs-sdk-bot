import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { executionWait } from '../../../../vendor/rs-sdk/sdk/execution-context';
import { ClientProt } from '../../../../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import { onRouteWorkDone, pendingRouteWork } from '../route-plan';
import { tickWaits } from '../tick-stream';
import { fineTimers } from '../timer-resolution';
import { loginHoldLeft, stepHoldLeft } from '../login-hold';
import { transportParts } from './transport';
import type { ClientLike } from './types';
import { LIVE_TICK_MS } from '../websocket-proxy';

// The tick length at which the lockstep animation clock ages the lite client (SIM_TICK_MS overrides it). It is the
// bench default and is not the live tick (LIVE_TICK_MS): scored rehearsals pass SIM_TICK_MS=LIVE_TICK_MS
// (packages/practice/src/rehearse/env.ts).
export const LOCKSTEP_ANIM_TICK_MS = 300;

// The longest single hold of a lockstep tick for a route search, under the 60 s idle limit of the client session.
export const ROUTE_HOLD_MS = 45_000;
export const routeHold = (routeMs: number): number => Math.min(routeMs, ROUTE_HOLD_MS);

// The wait checks of every lockstep session of this process (selfWaiting in createLockstepClock).
const waitingSessions = new Set<() => boolean>();

// Pure synchronous BotSDK.prototype methods: leaving them unwrapped on the shared ack-trace prototype keeps
// hot read paths (sdk.getState(), sdk.getInventory(), sdk.findNearbyNpc(), ...) monomorphic and zero-overhead
// while still tracing every async action/wait method and any non-BotSDK or Promise-returning method.
const SYNC_BOTSDK_METHODS = new Set([
    'isConnected', 'isAuthenticated', 'getConnectionState', 'getReconnectAttempt',
    'onConnectionStateChange', 'getConnectionMode', 'shouldLaunchBrowser',
    'getGEState', 'getStatusUrl', 'buildClientUrl',
    'getState', 'getStateReceivedAt', 'getStateAge',
    'getChat', 'getNewChat', 'getChatFrom',
    'getSkill', 'getSkillXp', 'getSkills',
    'getInventoryItem', 'findInventoryItem', 'getInventory', 'countInventoryItems',
    'getEquipmentItem', 'findEquipmentItem', 'getEquipment',
    'getBankItem', 'findBankItem', 'getBankItems', 'isBankOpen',
    'getNearbyNpc', 'findNearbyNpc', 'getNearbyNpcs',
    'findNearbyPlayer', 'getNearbyPlayers',
    'getNearbyLoc', 'findNearbyLoc', 'getNearbyLocs',
    'findGroundItem', 'getGroundItems', 'getDialog',
    'onStateUpdate', 'describeInventoryBlocker', 'getTradeState',
    'getPrayerState', 'isPrayerActive', 'getActivePrayers',
    'findPath', 'blockDoorTemporarily', 'isDoorTemporarilyBlocked',
    'setConnectionState', 'send', 'handleMessage',
]);

// One shared trace prototype per SDK base prototype keeps JSC inline caches monomorphic across sessions;
// per-session in-flight counts live in `sdkInFlight`.
const traceProtoCache = new WeakMap<object, object>();
const sdkInFlight = new WeakMap<object, Map<string, number>>();

function getTraceProto(base: object): object {
    const cached = traceProtoCache.get(base);
    if (cached) return cached;
    const trace = Object.create(base);
    for (let proto: object | null = base; proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
        const isBotSdkProto = proto.constructor?.name === 'BotSDK';
        for (const name of Object.getOwnPropertyNames(proto)) {
            const fn = Object.getOwnPropertyDescriptor(proto, name)?.value;
            if (name === 'constructor' || typeof fn !== 'function' || Object.hasOwn(trace, name)) continue;
            const isAsync = fn.constructor?.name === 'AsyncFunction';
            if (isBotSdkProto && !isAsync && SYNC_BOTSDK_METHODS.has(name)) continue;
            trace[name] = isAsync
                ? function (this: object, ...args: unknown[]) {
                    const out = (fn as (...a: unknown[]) => Promise<unknown>).apply(this, args);
                    const map = sdkInFlight.get(this);
                    if (!map) return out;
                    map.set(name, (map.get(name) ?? 0) + 1);
                    return out.finally(() => {
                        const n = (map.get(name) ?? 1) - 1;
                        if (n) map.set(name, n); else map.delete(name);
                    });
                }
                : function (this: object, ...args: unknown[]) {
                    const out = (fn as (...a: unknown[]) => unknown).apply(this, args);
                    if (!out || typeof (out as { then?: unknown }).then !== 'function') return out;
                    const map = sdkInFlight.get(this);
                    if (!map) return out;
                    map.set(name, (map.get(name) ?? 0) + 1);
                    return Promise.resolve(out).finally(() => {
                        const n = (map.get(name) ?? 1) - 1;
                        if (n) map.set(name, n); else map.delete(name);
                    });
                };
        }
    }
    traceProtoCache.set(base, trace);
    return trace;
}

// The executors that wait for the server to open a count dialog (a withdraw or deposit of X): the dialog comes in
// the next tick, so a lockstep session in this wait waits for a tick, as a waitTicks does. Without this the running
// action held each such tick for SIM_BUSY_MS (ActionExecutor.ts waitForCountDialogAndSubmit polls the wall clock).
// On a fast lockstep engine, ActionExecutor's 5,000 ms wall-clock wait also burns 1,000–2,000+ game ticks whenever a
// count dialog never opens (run 50663502335 / 50665055672 s7/s8), so lockstep sessions bind a per-executor tick-clock
// waiter with the same 5,000 ms / SIM_WAIT_TICK_MS (9-tick) bound as waitForObservation.
const COUNT_DIALOG_TIMEOUT_MS = 5000;
const dialogWaits = new WeakSet<object>(), wrapped = new WeakSet<object>();
const dialogWaiters = new WeakMap<object, (amount: number, successMsg: string) => Promise<{ success: boolean; message: string }>>();
function wrapDialogProto(executor: object): void {
    const proto = Object.getPrototypeOf(executor) as { waitForCountDialogAndSubmit?: (this: object, ...args: unknown[]) => Promise<unknown> } | null;
    if (proto && !wrapped.has(proto) && typeof proto.waitForCountDialogAndSubmit === 'function') {
        wrapped.add(proto);
        const wait = proto.waitForCountDialogAndSubmit;
        proto.waitForCountDialogAndSubmit = async function (...args: unknown[]) {
            dialogWaits.add(this);
            try {
                const tickWait = dialogWaiters.get(this);
                if (tickWait) return await tickWait(args[0] as number, args[1] as string);
                return await wait.apply(this, args);
            } finally {
                dialogWaits.delete(this);
            }
        };
    }
}
function dialogWaiting(executor: object | undefined): boolean {
    if (!executor) return false;
    wrapDialogProto(executor);
    return dialogWaits.has(executor);
}

/**
 * Lockstep: the effect wait of a BotActions call (attack, equip, pickup) counts its timeout in game ticks of
 * SIM_WAIT_TICK_MS, as installSdkHooks does for the SDK waits. The SDK counts it in wall time (actions.ts
 * waitForActionCondition), and practice plays over 600 ticks a second: an attack that a window cancelled stood still
 * until the 1,200-tick stall stop. A live session keeps the SDK's wait.
 */
export function installTickActionWaits(bot: unknown, tick: () => number): void {
    const actions = bot as { waitForActionCondition?: (predicate: (state: unknown) => boolean, timeout: number) => Promise<unknown> };
    const wait = actions.waitForActionCondition;
    if (process.env.SIM_LOCKSTEP !== '1' || typeof wait !== 'function') return;
    const waitTickMs = Math.max(1, Number(process.env.SIM_WAIT_TICK_MS ?? LIVE_TICK_MS));
    actions.waitForActionCondition = (predicate, timeout) => {
        const end = tick() + Math.max(1, Math.ceil(timeout / waitTickMs));
        return wait.call(actions, state => {
            if (predicate(state)) return true;
            if (tick() >= end) throw new Error('waitForActionCondition timed out');
            return false;
        }, timeout);
    };
}

export interface LockstepClockState {
    getTick(): number;
    isStopped(): boolean;
    isRunning(): boolean;
    getWaitLeft(): number;
}

export function createLockstepClock(client: ClientLike, listeners: Set<() => void>, state: LockstepClockState) {
    // Lockstep practice engine (SIM_LOCKSTEP=1): the engine runs its next tick when every client has sent bytes after
    // this one, so any byte is an acknowledgement. Hold flush from the first tick and write the actions together,
    // using NO_TIMEOUT only on an empty tick. That write goes out on a macrotask once the script waits
    // for a tick again: a pending waitTicks or waitUntil, a pending wait action, or an SDK state waiter above the
    // lowest listener count seen. A script that works off the tick clock (a world load, a route search) has none of
    // these, so it holds the tick until it waits. SIM_BUSY_MS (default 2000) bounds the hold, for a script that ends
    // without a wait. SIM_ACK_FILE receives one line per held tick and a total at the end.
    const lockstep = process.env.SIM_LOCKSTEP === '1';
    // SIM_FINE_TIMERS=1: the acknowledgement below polls with 1 ms timers; on Windows they take 15 ms each without it.
    if (lockstep) fineTimers();
    const busyMs = Number(process.env.SIM_BUSY_MS ?? 2000);
    const scriptMs = Math.min(busyMs, Number(process.env.SIM_SCRIPT_MS ?? 500));
    // A route search off the game thread (route-plan.ts) holds the tick until it ends: no game tick passes in a search,
    // so a case gives the same ticks with empty and with full route caches. A tick that runs on a wall-clock bound
    // during a search makes the tick count of a case follow the wall time of its searches.
    // SIM_ROUTE_MS bounds the hold for a search that never answers: a search older than the bound holds no tick.
    const routeMs = Math.max(busyMs, Number(process.env.SIM_ROUTE_MS || 180_000));
    // One hold is ROUTE_HOLD_MS at most: the client ends a session as idle after 60 s with no packet (IDLE_CYCLES of
    // the lite session), and a held tick sends none. A longer search lets one tick pass each ROUTE_HOLD_MS and holds
    // the next one.
    const routeHoldMs = routeHold(routeMs);
    const ackFile = process.env.SIM_ACK_FILE;
    // A route-chain --set SIM_ACK_FILE names a path in a folder that no step makes.
    if (ackFile) mkdirSync(dirname(ackFile), { recursive: true });
    let ackBuf = '';
    const flushAck = () => {
        if (!ackFile || !ackBuf) return;
        const out = ackBuf;
        ackBuf = '';
        appendFileSync(ackFile, out);
    };
    const writeAck = (line: string, final = false) => {
        if (!ackFile) return;
        ackBuf += line;
        if (final || ackBuf.length >= 16384) flushAck();
    };
    if (lockstep && ackFile) process.once('exit', flushAck);
    // pumpMs: the packet reads of the client; stateMs: the state of a tick; scriptMs: the tick listeners (the script).
    const ackStat = { ticks: 0, held: 0, heldMs: 0, capped: 0, cappedMs: 0, pumpMs: 0, stateMs: 0, scriptMs: 0, scriptTicks: 0, listenersLow: 0 };
    const flush = client.flush, write = client.writeOpcode;
    const ownsFlush = Object.hasOwn(client, 'flush'), ownsWrite = Object.hasOwn(client, 'writeOpcode');
    const flushNow = flush?.bind(client);
    // The flush to a connection that was cut throws. Here it runs in a timer, where the throw would end the process
    // before the session loop reports the lost connection.
    const sendNow = flushNow && (() => { try { flushNow(); } catch { /* the session loop reports the end */ } });
    let flushHeld = false, ackGeneration = 0, stateWaiters = 0, stateWaitersLow = Infinity, listenersLow = Infinity, scriptTick = false;
    // An executor action whose result is a promise waits for the server (a count dialog: ActionExecutor
    // waitForCountDialogAndSubmit). Its bytes go out only with the tick's acknowledgement, so holding the tick for it
    // held the dialog back until SIM_BUSY_MS: each bank deposit or withdraw of a count other than 1, 5, 10 or all cost
    // 2 s of wall time and no tick (bench --profile, skiller:magic:splash and skiller:firemaking:order). Once the
    // dialog is open, the tick waits for the submit as before, so the tick count does not change.
    let actionPending = false;
    // SIM_ACK_FILE only: the SDK calls in flight, named on each held tick, to find a wait that the ack does not see.
    const inFlight = new Map<string, number>();
    let restoreTrace: (() => void) | undefined;
    // SDK waits in progress (waitForObservation and the waits that subscribe by themselves). The listener count above
    // its lowest value missed them: when a script's first wait was open at the first check, the lowest value was that
    // wait, and each later single wait held its tick to SIM_BUSY_MS. Bench --profile, extra:firemaking-stock-low: 18
    // held ticks, each with sdk=waitForObservation,waitForCondition and state=1/1.
    let sdkWaits = 0;
    const waitTickMs = Math.max(1, Number(process.env.SIM_WAIT_TICK_MS ?? LIVE_TICK_MS));
    const countDialogTicks = Math.max(1, Math.ceil(COUNT_DIALOG_TIMEOUT_MS / waitTickMs));
    const dialogStopWaiters = new Set<() => void>();
    let boundExecutor: object | null = null;
    const bindDialogExecutor = () => {
        if (!lockstep) return;
        const exec = (client as { executor?: object | null }).executor;
        if (!exec || exec === boundExecutor) return;
        wrapDialogProto(exec);
        const c = client as { isChatBackInputOpen?: () => boolean; submitCountDialog?: (v: number) => boolean };
        if (typeof c.isChatBackInputOpen !== 'function' || typeof c.submitCountDialog !== 'function') return;
        boundExecutor = exec;
        dialogWaiters.set(exec, (amount: number, successMsg: string) => {
            if (state.isStopped()) return Promise.resolve({ success: false, message: 'Timeout waiting for count dialog' });
            if (c.isChatBackInputOpen!()) {
                const ok = c.submitCountDialog!(amount);
                return Promise.resolve(ok
                    ? { success: true, message: successMsg }
                    : { success: false, message: 'Failed to submit count dialog' });
            }
            return new Promise<{ success: boolean; message: string }>(resolve => {
                let left = countDialogTicks;
                let done = false;
                const finish = (res: { success: boolean; message: string }) => {
                    if (done) return;
                    done = true;
                    listeners.delete(onTick);
                    dialogStopWaiters.delete(onStop);
                    resolve(res);
                };
                const onTick = () => {
                    if (state.isStopped()) { finish({ success: false, message: 'Timeout waiting for count dialog' }); return; }
                    if (c.isChatBackInputOpen!()) {
                        const ok = c.submitCountDialog!(amount);
                        finish(ok
                            ? { success: true, message: successMsg }
                            : { success: false, message: 'Failed to submit count dialog' });
                        return;
                    }
                    if (--left <= 0) finish({ success: false, message: 'Timeout waiting for count dialog' });
                };
                const onStop = () => finish({ success: false, message: 'Timeout waiting for count dialog' });
                listeners.add(onTick);
                dialogStopWaiters.add(onStop);
            });
        });
    };
    const serverWaiting = () => actionPending && !(client as { isChatBackInputOpen?(): boolean }).isChatBackInputOpen?.();
    // This session waits for a tick: a pending wait action, an SDK wait, an action that waits for the server, or an SDK
    // state waiter above the lowest listener count seen.
    const inDialogWait = () => { bindDialogExecutor(); return dialogWaiting((client as { executor?: object }).executor); };
    const selfWaiting = () => state.getWaitLeft() > 0 || sdkWaits > 0 || serverWaiting() || stateWaiters > stateWaitersLow || inDialogWait();
    const defer = () => {};
    // The lite session timer can fire even after the final write. Suppress its heartbeat before
    // encoding so the cipher and the outbound trace advance only for packets we actually send.
    const action = (opcode: number) => { if (opcode !== ClientProt.NO_TIMEOUT) write?.call(client, opcode); };
    const holdFlush = () => {
        if (flushHeld || !sendNow) return;
        flushHeld = true;
        client.flush = defer;
        if (write) client.writeOpcode = action;
    };
    const releaseFlush = () => {
        if (!flushHeld) return;
        flushHeld = false;
        if (client.flush === defer) {
            if (ownsFlush) client.flush = flush; else delete client.flush;
        }
        if (client.writeOpcode === action) {
            if (ownsWrite) client.writeOpcode = write; else delete client.writeOpcode;
        }
        sendNow?.();
    };

    const anySessionWaiting = () => {
        for (const f of waitingSessions) if (f()) return true;
        return false;
    };

    let cancelAckWait: (() => void) | null = null;
    const acknowledgeTick = () => {
        cancelAckWait?.();
        cancelAckWait = null;
        const generation = ++ackGeneration, since = performance.now(), cpu0 = process.cpuUsage(), faults0 = process.resourceUsage().majorPageFault;
        let turns = 0;
        const check = () => {
            cancelAckWait?.();
            cancelAckWait = null;
            if (state.isStopped() || generation !== ackGeneration) return;
            stateWaitersLow = Math.min(stateWaitersLow, stateWaiters);
            // Any session of the process that waits counts, as `tickWaits` counts for the whole process: a session
            // with no script of its own (a gang account between two fights, one whose part has ended) answers as soon
            // as another session waits, in place of holding each tick for SIM_BUSY_MS.
            // A session whose own script waited on its ticks when this tick came (a tick listener above the lowest
            // count seen) answers only once that script waits again: the actions of the tick then go out with this
            // acknowledgement and not, as the machine's speed decides, with the next.
            // A pending action waits for the server until its count dialog is open; then the executor submits within
            // its 50 ms poll and the tick waits for that, as before, so the submit stays in the same tick.
            const dialogWait = inDialogWait();
            const dialogOpen = (actionPending || state.isRunning() || dialogWait)
                ? !!(client as { isChatBackInputOpen?(): boolean }).isChatBackInputOpen?.()
                : false;
            const serverWait = actionPending && !dialogOpen;
            const waitLeft = state.getWaitLeft();
            const selfWait = waitLeft > 0 || sdkWaits > 0 || serverWait || stateWaiters > stateWaitersLow || dialogWait;
            const waiting = scriptTick ? listeners.size > listenersLow || selfWait
                : tickWaits.active > 0 || selfWait || anySessionWaiting();
            // The count-dialog wait counts as a wait only until the dialog is open; then the tick holds for the submit,
            // so the submit lands in the same tick on every run, whatever the executor's 50 ms poll meets.
            const routes = pendingRouteWork(routeMs);
            // Persistent state listeners do not make an off-tick route a game-input wait.
            // Actual tick/actions/dialog waits still advance; SIM_ROUTE_MS bounds this hold.
            const routeBusy = routes > 0 && waitLeft === 0 && !serverWait && !dialogWait;
            // An open dialog during the executor's count-dialog wait holds the tick whether or not the executor reports a
            // running action. bot.withdrawItem's amount-X wait runs with isRunning() false; without this term the tick goes
            // out at 0 ms and the submit lands one tick or the next as the 50 ms poll falls (route-chain ironman-strict
            // hetty: two end states in 6 runs at 406 ticks without it, one state in 8 runs at 396 ticks with it).
            const busy = routeBusy || (state.isRunning() && waitLeft === 0 && !serverWait && !(dialogWait && !dialogOpen)) || (dialogWait && dialogOpen) || !waiting;
            // A script that ended after its last tick wait leaves no wait: SIM_SCRIPT_MS (500) bounds that hold.
            const limitMs = routeBusy ? routeHoldMs : scriptTick ? scriptMs : busyMs;
            const elapsed = performance.now() - since;
            // A partner that logs in, or a row between two steps: no tick passes until it is ready (login-hold.ts).
            const loginBusy = loginHoldLeft() > 0 || stepHoldLeft(tickWaits.active > 0 || selfWait || anySessionWaiting()) > 0;
            if (loginBusy || (busy && elapsed < limitMs)) {
                if (turns++ < 20) {
                    setImmediate(check);
                } else if (routeBusy && !loginBusy) {
                    // Wake immediately when off-thread route work finishes instead of spinning 1 ms timers, with a
                    // bounded fallback timer so hung routes or non-route state changes still honor limitMs.
                    const wake = () => { cancelAckWait?.(); cancelAckWait = null; setImmediate(check); };
                    const off = onRouteWorkDone(wake);
                    const timer = setTimeout(wake, Math.max(1, Math.min(25, limitMs - elapsed)));
                    cancelAckWait = () => { off(); clearTimeout(timer); };
                } else {
                    setTimeout(check, 1);
                }
                return;
            }
            const held = performance.now() - since;
            ackStat.ticks++; if (scriptTick) ackStat.scriptTicks++;
            if (busy) { ackStat.capped++; ackStat.cappedMs += held; }
            if (held > 2) { ackStat.held++; ackStat.heldMs += held; }
            // A hold over 400 ms fails a scored rehearsal. CPU near the hold is work or a garbage collection, much less is a wait.
            if (held > 400) {
                const cpu = process.cpuUsage(cpu0), memory = process.memoryUsage();
                console.log('SLOW_TICK ' + JSON.stringify({ tick: state.getTick(), ms: Math.round(held), userMs: Math.round(cpu.user / 1000), systemMs: Math.round(cpu.system / 1000), faults: process.resourceUsage().majorPageFault - faults0, rssMb: Math.round(memory.rss / 2 ** 20), heapMb: Math.round(memory.heapUsed / 2 ** 20), routes }));
            }
            if (ackFile && held > 2) {
                let sdkLabel = '-';
                if (inFlight.size > 0) {
                    sdkLabel = '';
                    for (const [k, n] of inFlight) sdkLabel += (sdkLabel ? ',' : '') + (n > 1 ? `${k}x${n}` : k);
                }
                writeAck(`ACK tick=${state.getTick()} bot=${(client as { loginUser?: string }).loginUser ?? "?"} waits=${tickWaits.active} state=${stateWaiters}/${stateWaitersLow} running=${state.isRunning()} pending=${actionPending} serverWait=${serverWait} routes=${routes} sdk=${sdkLabel} held=${held.toFixed(0)}ms${busy ? ' CAPPED' : ''}\n`);
            }
            const pos = (client as { conn?: { out?: { pos?: unknown } } }).conn?.out?.pos;
            if (!(typeof pos === 'number' && pos > 0)) write?.call(client, ClientProt.NO_TIMEOUT);
            sendNow?.();
        };
        setImmediate(check);
    };

    // Lockstep: the lite client ages animations once for each 20 ms pass of its session loop (LiteClient.tickCycle), at
    // a speed taken from the measured tick length (notifyGameTick). Both run on the wall clock, so on a lockstep engine an
    // animation lasted a number of ticks that changed with the machine's load, and a spar batch did not repeat on one
    // seed. With the tick clock each game tick gives SIM_TICK_MS / 20 cycles at the speed of a SIM_TICK_MS server
    // (default LOCKSTEP_ANIM_TICK_MS), aged just before the packets of the next tick are read: the engine sends
    // a tick's packets in one message (simBatchAll), so bytes waiting mean a new tick. SIM_ANIM_CLOCK=wall keeps the
    // wall clock.
    const animTick = lockstep && process.env.SIM_ANIM_CLOCK !== 'wall';
    const animTickMs = Number(process.env.SIM_TICK_MS ?? LOCKSTEP_ANIM_TICK_MS);
    const cyclesPerTick = Math.max(1, Math.round(animTickMs / 20));
    const liteCycle = (client as { tickCycle?: () => void }).tickCycle?.bind(client);
    const liteCycleN = (client as { tickCycles?: (n: number) => void }).tickCycles?.bind(client);
    let owedCycles = 0, wallSpeed: number | undefined;
    const ageOwed = () => {
        if (!owedCycles) return;
        const stream = (client as { conn?: { stream?: { available?: number } } }).conn?.stream;
        if (!(Number(stream?.available) > 0)) return;
        if (liteCycleN) liteCycleN(owedCycles);
        else if (liteCycle) {
            for (let i = 0; i < owedCycles; i++) liteCycle();
        }
        owedCycles = 0;
    };

    // Lockstep: the session loop reads the socket every 20 ms, so with 16 clients each tick waits about 60 ms for the
    // slowest read. A read as soon as bytes arrive takes that wait out. SIM_EAGER_READ=0 turns it off.
    const eagerRead = () => { if (!state.isStopped()) void client.pumpPackets?.().catch(() => {}); };
    let eagerSocket: { removeEventListener?(type: string, l: () => void): void } | undefined;

    return {
        installSdkHooks(s: any) {
            // Lockstep: an SDK wait (waitForCondition, waitForStateChange, the waits of every BotActions call) times out
            // after its timeout in game ticks of SIM_WAIT_TICK_MS (default LIVE_TICK_MS), not in wall time. On
            // wall time a wait that never comes true held the engine for its whole timeout (a bank call of a gang
            // account: 40 s), and the ticks it cost hung on the speed of the machine.
            if (lockstep && typeof s.waitForObservation === 'function') {
                s.waitForObservation = (predicate: (state: unknown) => boolean, timeout: number, message: string) => executionWait<unknown>((resolve, reject) => {
                    let left = Math.max(1, Math.ceil(timeout / waitTickMs));
                    const countdown = () => { if (--left <= 0) reject(new Error(message)); };
                    listeners.add(countdown);
                    const off = s.onStateUpdate((st: unknown) => { try { if (predicate(st)) resolve(st); } catch (error) { reject(error); } });
                    return () => { listeners.delete(countdown); off(); };
                });
            }
            if (lockstep) for (const name of ['waitForObservation', 'waitForStateUpdate', 'waitForChat', 'waitForTradeRequest', 'waitForReady'] as const) {
                const sdk = s as unknown as Record<string, unknown>, wait = sdk[name];
                if (typeof wait !== 'function') continue;
                sdk[name] = function (this: unknown, ...args: unknown[]) {
                    sdkWaits++;
                    let out: unknown;
                    try { out = (wait as (...a: unknown[]) => unknown).apply(this, args); } catch (e) { sdkWaits--; throw e; }
                    return Promise.resolve(out).finally(() => { sdkWaits--; });
                };
            }
            if (lockstep && ackFile) {
                const sdk = s as unknown as object;
                // Workers distinguish custom action overrides from inherited SDK methods. Preserve that
                // distinction while tracing promises, without changing the prototype of other clients.
                const base = Object.getPrototypeOf(sdk) as object | null;
                if (base) {
                    const trace = getTraceProto(base);
                    sdkInFlight.set(sdk, inFlight);
                    Object.setPrototypeOf(sdk, trace);
                    restoreTrace = () => {
                        sdkInFlight.delete(sdk);
                        if (Object.getPrototypeOf(sdk) === trace) Object.setPrototypeOf(sdk, base);
                    };
                }
            }
            if (lockstep && typeof s.onStateUpdate === 'function') {
                const subscribe = s.onStateUpdate.bind(s);
                s.onStateUpdate = (listener: unknown) => { stateWaiters++; const off = subscribe(listener); let live = true; return () => { if (live) { live = false; stateWaiters--; } return off(); }; };
            }
            if (lockstep) waitingSessions.add(selfWaiting);
        },
        installTickClock() {
            bindDialogExecutor();
            if (animTick && liteCycle) {
                // The session loop's pass no longer ages; the speed is the one of a SIM_TICK_MS server (LiteClient ageEntityAnim).
                (client as { tickCycle?: () => void }).tickCycle = () => {};
                (client as { _fixedTickSpeed?: boolean })._fixedTickSpeed = true;
                wallSpeed = (client as { tickSpeedMultiplier?: number }).tickSpeedMultiplier;
                Object.defineProperty(client, 'tickSpeedMultiplier', { configurable: true, get: () => Math.max(1, 420 / animTickMs), set: () => {} });
            }
        },
        installEagerRead(hasPump: boolean) {
            if (lockstep && hasPump && process.env.SIM_EAGER_READ !== '0') {
                const socket = transportParts(client).socket as { addEventListener?(type: string, l: () => void): void; removeEventListener?(type: string, l: () => void): void } | undefined;
                if (typeof socket?.addEventListener === 'function') { socket.addEventListener('message', eagerRead); eagerSocket = socket; }
            }
        },
        stop() {
            cancelAckWait?.();
            cancelAckWait = null;
            waitingSessions.delete(selfWaiting);
            for (const fn of [...dialogStopWaiters]) fn();
            if (boundExecutor) { dialogWaiters.delete(boundExecutor); boundExecutor = null; }
            if (lockstep && ackFile) {
                process.off('exit', flushAck);
                writeAck(`ACK_STAT ${JSON.stringify({ ...ackStat, listenersLow, bot: (client as { loginUser?: string }).loginUser ?? '?' })}\n`, true);
            }
            releaseFlush();
        },
        stopEagerRead() {
            eagerSocket?.removeEventListener?.('message', eagerRead);
        },
        restoreTickClock() {
            restoreTrace?.();
            restoreTrace = undefined;
            if (boundExecutor) { dialogWaiters.delete(boundExecutor); boundExecutor = null; }
            if (animTick && liteCycle) {
                delete (client as { tickCycle?: unknown }).tickCycle;
                delete (client as { _fixedTickSpeed?: unknown })._fixedTickSpeed;
                Object.defineProperty(client, 'tickSpeedMultiplier', { configurable: true, writable: true, value: wallSpeed ?? 1 });
            }
        },
        beforePacketPump() {
            if (animTick) ageOwed();
        },
        recordPumpMs(ms: number) {
            ackStat.pumpMs += ms;
        },
        onTickPublishStart() {
            if (animTick) owedCycles += cyclesPerTick;
        },
        onTickDispatched(listenersBefore: number, stateMs: number, scriptElapsedMs: number) {
            bindDialogExecutor();
            listenersLow = Math.min(listenersLow, listeners.size);
            scriptTick = lockstep && listenersBefore > listenersLow;
            ackStat.stateMs += stateMs; ackStat.scriptMs += scriptElapsedMs;
        },
        afterTickPublish() {
            if (lockstep && !state.isStopped()) { holdFlush(); acknowledgeTick(); }
        },
        setActionPending(pending: boolean) {
            actionPending = pending;
        },
    };
}

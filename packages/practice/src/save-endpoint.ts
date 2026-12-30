// Practice-only save & warm-reset endpoint. Loaded with `bun --preload` into a local practice engine only when
// stack.ts receives enginePreload with PRACTICE_SAVE_PORT set. It changes no pinned source: it reads World and calls
// Player.save(false), which serializes without the market checkpoint, the same bytes a logout writes, and supports
// POST /reset when idle to reset ticks, queues, NPCs, shared inventories/vars, map state, and deterministic RNG.
// World.cycle() is synchronous, so a request runs between two ticks and the snapshot is a whole tick boundary. It binds 127.0.0.1 only.
// Idea source: UberMouse/rs-sdk conductor `GET /save/<name>` (9df2d4c9, MIT). No code is copied.
import { armAttacks, attackRuns, inWilderness, killerAt, type Attack, type AttackEnd } from './live-attack';
import { clearSite, type SiteTiles } from './live-tapes';
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
import {isMainThread} from 'node:worker_threads';
import {appendFileSync} from 'node:fs';

export const SAVE_PORT_ENV = 'PRACTICE_SAVE_PORT';

// Count synchronous engine time separately from time waiting for the client's
// acknowledgement. Emit complete windows only, never combine two warm cases.
const PHASES = ['simTrace', 'processNpcs', 'processInfo', 'processCleanup', 'cycle'] as const;
export function observeWorldPhases(world: object, emit: (line: string) => void, now = () => performance.now()) {
    const target = world as Record<string, () => void>;
    if (PHASES.some(k => typeof target[k] !== 'function')) return;
    const elapsed = new Float64Array(PHASES.length);
    let ticks = 0;
    const reset = () => { ticks = 0; elapsed.fill(0); };
    for (const [i, key] of PHASES.entries()) {
        const run = target[key]!;
        target[key] = function(this: unknown) {
            const start = now();
            try { return run.call(this); }
            finally {
                elapsed[i] = elapsed[i]! + (now() - start);
                if (key === 'cycle' && ++ticks === 100) {
                    const line = 'SIM_PHASE_US ' + Array.from(elapsed, ms => Math.round(ms * 1000)).join(' ') + '\n';
                    reset();
                    try { emit(line); } catch { /* Profiling must never interrupt a world tick. */ }
                }
            }
        };
    }
    return reset;
}

interface FrameReader {
    username: string;
    client: object;
    delayed: boolean;
    read(): boolean;
}
interface FrameRepository {
    getDecoder(prot: { id: number }): unknown;
    decoders: Map<number, { decode(packet: unknown, size: number): object }>;
    handlers: Map<number, { handle(message: object, player: FrameReader): boolean }>;
}

export const frameReceiptsEnabled = (env: Readonly<Record<string, string | undefined>>) =>
    env.SIM_LOCKSTEP === '1' && env.BENCH_PACKET_COUNTS === '1' && !!env.SIM_ACTION_FILE;

// NetworkPlayer.read is synchronous. It resolves a decoder only after a complete body arrives,
// then clears the opcode before returning. Preserve the original handler and the engine's "in" rows.
export function observePracticeFrames(proto: FrameReader, repo: FrameRepository, noTimeout: number,
        now: () => number, write: (line: string) => void) {
    const counts = new Map<string, number>();
    // A reconnect can swap the client on the same player object.
    let sessions = new WeakMap<object, { session: number; ordinal: number }>();
    let active: { opcode: number; kind: string; ok: boolean } | undefined;
    const getDecoder = repo.getDecoder;
    repo.getDecoder = function (prot) {
        if (active) {
            active.opcode = prot.id;
            if (prot.id === noTimeout) active.kind = 'NoTimeout';
        }
        return getDecoder.call(this, prot);
    };
    for (const decoder of new Set(repo.decoders.values())) {
        const decode = decoder.decode;
        decoder.decode = function (packet, size) {
            const message = decode.call(this, packet, size);
            if (active) active.kind = message.constructor.name;
            return message;
        };
    }
    for (const handler of new Set(repo.handlers.values())) {
        const handle = handler.handle;
        handler.handle = function (message, player) {
            const ok = handle.call(this, message, player);
            if (active) active.ok = ok;
            return ok;
        };
    }
    const read = proto.read;
    proto.read = function () {
        // Reserve the session even for an empty first read, so an idle connection never
        // shifts the following connection's frames onto an earlier client session.
        let cursor = sessions.get(this.client);
        if (!cursor) {
            const session = (counts.get(this.username) ?? 0) + 1;
            counts.set(this.username, session);
            cursor = { session, ordinal: 0 };
            sessions.set(this.client, cursor);
        }
        const previous = active;
        const frame = { opcode: -1, kind: 'Undecoded', ok: false };
        active = frame;
        try {
            const complete = read.call(this);
            if (!complete || frame.opcode < 0) return complete;
            write(`t=${now()} ${this.username} frame session=${cursor.session} ordinal=${++cursor.ordinal} opcode=${frame.opcode} kind=${frame.kind} ok=${frame.ok} delayed=${this.delayed}`);
            return complete;
        } finally {
            active = previous;
        }
    };
    return () => { counts.clear(); sessions = new WeakMap(); };
}

export interface QuestPointChange { before: number; qp: number; playtime: number; playtimeMs: number; relogs?: number }
/** The last change of the quest points in a login, with the changes before it in their order, also those of earlier logins. */
export interface QuestClock extends QuestPointChange { earlier?: QuestPointChange[] }
interface QuestPlayer {
    username?: string;
    vars: Int32Array;
    playtime: number;
    playtimeMs: number;
    relogs?: number;
    setVar(id: number, value: number | string): void;
}

// Player.save has level clocks but no quest clock. Observe the actual QP write, independent
// of client delivery or a later hiscore save. New logins and warm resets get new players.
const questClocks = new WeakMap<object, QuestClock>();
// A relog makes a new player, and a warm reset takes the same name back to an older save. So the history of a name
// goes on only where the next change starts at the points of the last one and not before its clock.
const questHistory = new Map<string, QuestClock>();
export function observeQuestPoints(proto: QuestPlayer, resolveId: () => number, changed?: (player: QuestPlayer, stamp: QuestPointChange) => void) {
    const setVar = proto.setVar;
    let qpId = -1; // Config names load after the engine preload.
    proto.setVar = function (id, value) {
        if (qpId < 0) qpId = resolveId();
        if (id !== qpId || qpId < 0) return setVar.call(this, id, value);
        const before = this.vars[id]!;
        setVar.call(this, id, value);
        const qp = this.vars[id]!;
        if (qp !== before) {
            const stamp = {
                before,
                qp,
                playtime: this.playtime,
                playtimeMs: this.playtimeMs,
                ...(typeof this.relogs === 'number' ? { relogs: this.relogs } : {}),
            };
            const known = this.username === undefined ? questClocks.get(this) : questHistory.get(this.username);
            const last = known && known.qp === before && known.playtime <= stamp.playtime ? known : undefined;
            const { earlier = [], ...previous } = last ?? stamp as QuestClock;
            const clock = last ? { ...stamp, earlier: [...earlier, previous] } : stamp;
            questClocks.set(this, clock);
            if (this.username !== undefined) questHistory.set(this.username, clock);
            changed?.(this, stamp);
        }
    };
}

export interface SaveWorld {
    currentTick: number;
    simAnchorTick?: number;
    simLate?: number;
    simTickSentAt?: number;
    simGen?: number;
    simStat?: { ticks: number; waitMs: number; ackTicks: number; ioTicks: number; idleTicks: number; cycleMs: number };
    simTraceDraws?: number;
    simTraceLines?: string[];
    shutdownTick?: number;
    pmCount?: number;
    tickHistoryCount?: number;
    lastCycleStart?: number;
    sessionLogs?: unknown[];
    pendingTelemetry?: unknown[];
    wealthTransactionGroup?: { clear(): void };
    wealthTransactions?: unknown[];
    vars?: Int32Array;
    varsString?: (string | undefined)[];
    invs?: Set<unknown>;
    players?: (unknown | undefined)[];
    playersByUid?: {size: number};
    nextPlayerUid?: number;
    loginRequests?: {size: number};
    logoutRequests?: Map<string, unknown>;
    newPlayers?: {size: number};
    queue?: {clear(): void};
    npcEventQueue?: {clear(): void};
    objDelayedQueue?: {clear(): void};
    locObjTracker?: {clear(): void};
    zonesTracking?: {clear(): void};
    npcs?: Iterable<{nid: number; isActive: boolean; cleanup(): void}> & {
        remove(nid: number): void;
        lastUsedIndex?: number;
        ids?: Int32Array;
        free?: Set<number>;
        activeVersion?: number;
    };
    removeNpc?(npc: {nid: number; isActive: boolean; unlink2?(): void}, duration: number): void;
    reload?(clearInvs?: boolean): void;
    gameMap?: {init(): void; fastReset?(): boolean};
    nextTick?: number;
    tickRate?: number;
    cycle?(): void;
    getPlayerByUsername(name: string): {save(checkpoint?: boolean): Uint8Array} | undefined;
}
export interface ResetPracticeWorldExtras {
    recreateMap?: () => {init(): void};
    fastResetMap?: (world: SaveWorld) => boolean;
    reseed?: () => void;
    resetCollision?: () => void;
    resetSharedState?: (world: SaveWorld) => void;
    removeRsbufNpc?: (nid: number) => void;
    cleanupRsbuf?: () => void;
    resetMarket?: () => void;
    currentRandDraws?: () => number;
    runBootTick?: (world: SaveWorld) => void;
}
const NAME = /^[a-z0-9_ ]{1,12}$/i;
const json = (body: unknown, status = 200) => Response.json(body, {status});

export function isWorldIdle(world: SaveWorld): boolean {
    if (world.players?.some(Boolean)) return false;
    if (world.playersByUid?.size) return false;
    if ((world.loginRequests?.size ?? 0) > 0) return false;
    if ((world.logoutRequests?.size ?? 0) > 0) return false;
    if ((world.newPlayers?.size ?? 0) > 0) return false;
    return true;
}

function resetEntityListState(list: {
    lastUsedIndex?: number;
    ids?: Int32Array;
    free?: Set<number>;
    activeVersion?: number;
}): void {
    if (typeof list.lastUsedIndex === 'number') list.lastUsedIndex = 0;
    if (list.ids instanceof Int32Array) {
        list.ids.fill(-1);
        if (list.free instanceof Set) {
            list.free.clear();
            for (let i = 0; i < list.ids.length; i++) list.free.add(i);
        }
    }
    if (typeof list.activeVersion === 'number') list.activeVersion++;
}

export function resetPracticeWorld(world: SaveWorld, extras?: ResetPracticeWorldExtras): void {
    if (!isWorldIdle(world)) throw new Error('world is not idle');
    if (typeof world.nextPlayerUid === 'number') world.nextPlayerUid = 0;
    world.queue?.clear();
    world.npcEventQueue?.clear();
    world.objDelayedQueue?.clear();
    world.locObjTracker?.clear();
    if (world.zonesTracking) {
        if (Symbol.iterator in world.zonesTracking) {
            for (const z of world.zonesTracking as Iterable<{ reset?(): void }>) z?.reset?.();
        }
        world.zonesTracking.clear();
    }
    if (world.npcs) {
        for (const npc of [...world.npcs]) {
            if (npc.isActive) world.removeNpc?.(npc, -1);
            (npc as { unlink2?(): void }).unlink2?.();
            extras?.removeRsbufNpc?.(npc.nid);
            world.npcs.remove(npc.nid);
            npc.cleanup();
        }
        resetEntityListState(world.npcs);
    }
    extras?.cleanupRsbuf?.();
    world.currentTick = 0;
    if ('simAnchorTick' in world) world.simAnchorTick = 0;
    if ('simLate' in world) world.simLate = 0;
    if ('simStat' in world) world.simStat = { ticks: 0, waitMs: 0, ackTicks: 0, ioTicks: 0, idleTicks: 0, cycleMs: 0 };
    if ('simTraceDraws' in world) world.simTraceDraws = extras?.currentRandDraws?.() ?? 0;
    if (Array.isArray(world.simTraceLines)) world.simTraceLines.length = 0;
    if ('shutdownTick' in world) world.shutdownTick = -1;
    if ('pmCount' in world) world.pmCount = 1;
    if ('tickHistoryCount' in world) world.tickHistoryCount = 0;
    if ('lastCycleStart' in world) world.lastCycleStart = 0;
    if (Array.isArray(world.sessionLogs)) world.sessionLogs.length = 0;
    if (Array.isArray(world.pendingTelemetry)) world.pendingTelemetry.length = 0;
    world.wealthTransactionGroup?.clear();
    if (Array.isArray(world.wealthTransactions)) world.wealthTransactions.length = 0;
    if (extras?.resetSharedState) {
        extras.resetSharedState(world);
    } else {
        if (world.vars instanceof Int32Array) world.vars.fill(0);
        if (Array.isArray(world.varsString)) world.varsString.fill(undefined);
        world.reload?.(true);
    }
    const usedFastReset = extras?.fastResetMap?.(world) === true;
    if (!usedFastReset) {
        extras?.resetCollision?.();
        if (extras?.recreateMap) {
            world.gameMap = extras.recreateMap();
            world.gameMap.init();
        } else {
            world.gameMap?.init();
        }
    }
    extras?.resetMarket?.();
    extras?.reseed?.();
    if ('simTraceDraws' in world && extras?.currentRandDraws) {
        world.simTraceDraws = extras.currentRandDraws();
    }
    extras?.runBootTick?.(world);
}

/** RESTOCK_WAIT_MAX_TICKS of packages/core/src/wait-offline.ts, which the engine process does not load. */
const OFFLINE_MAX_TICKS = 36_000;

// Deterministic lockstep parks the world when nobody is connected. A real
// logged-out wait advances shops, NPCs and ground spawns without player time.
export function advanceWhileOffline(world: SaveWorld, ticks: number, lockstep: boolean): Response {
    if (!lockstep || !world.cycle) return json({error: 'requires parked lockstep'}, 409);
    if (!Number.isInteger(ticks) || ticks < 1 || ticks > OFFLINE_MAX_TICKS) return json({error: 'invalid wait'}, 400);
    const start = world.currentTick;
    for (let i = 0; i < ticks; i++) {
        if (!isWorldIdle(world)) return json({error: 'world busy'}, 409);
        world.cycle();
        if (world.currentTick !== start + i + 1) return json({error: 'cycle did not advance'}, 500);
    }
    return json({start, tick: world.currentTick});
}

interface StandingPlayer { username: string; levels: ArrayLike<number>; client?: { state?: number } }
const standing = (world: SaveWorld) => (world.players ?? []).filter(Boolean) as StandingPlayer[];
/** ClientSocket.state is 1 from the login to the close. A dead client leaves a NullClientSocket with state 0. */
const hasClient = (world: SaveWorld) => standing(world).some(p => p.client?.state === 1);
const HITPOINTS = 3;
/** More than the Hitpoints of any account, also after a meal in the same tick: the engine cuts a hit at the Hitpoints left. */
const LETHAL = 255;

// A crashed client leaves its character in the world, and a lockstep world parks with no client. This runs the ticks
// that the character stands there alone: up to `ticks`, or until the engine takes the last player out. `low` is the
// lowest Hitpoints of each player: 0 is a death.
export function advanceWhileAlone(world: SaveWorld, ticks: number, lockstep: boolean): Response {
    if (!lockstep || !world.cycle) return json({error: 'requires parked lockstep'}, 409);
    if (!Number.isInteger(ticks) || ticks < 1 || ticks > 1000) return json({error: 'invalid wait'}, 400);
    if (hasClient(world) || (world.loginRequests?.size ?? 0) > 0) return json({error: 'a client is connected'}, 409);
    const start = world.currentTick, low: Record<string, number> = {};
    for (let i = 0; i < ticks && standing(world).length; i++) {
        world.cycle();
        if (world.currentTick !== start + i + 1) return json({error: 'cycle did not advance'}, 500);
        for (const p of standing(world)) low[p.username] = Math.min(low[p.username] ?? Infinity, p.levels[HITPOINTS]!);
    }
    return json({start, tick: world.currentTick, standing: standing(world).map(p => p.username), low});
}

interface MortalPlayer { username: string; playtime: number; x: number; z: number; level: number; levels: ArrayLike<number>; save(checkpoint?: boolean): Uint8Array }
/** `save` is the account in the tick before the lethal hit. */
export interface PracticeDeath { clock: number; at: number; tile: [x: number, z: number, level: number]; save: Uint8Array;
    /** The second death of `again`, when it came. */
    second?: { at: number; tile: [x: number, z: number, level: number] } }
export interface DeathOptions {
    /** A second death, this many ticks after the first one. */
    readonly again?: number;
    /** Another player kills the account, at its first tick in the Wilderness from `clock` on. */
    readonly player?: boolean;
    /** The goods that the death script drops are gone at once, as after a death whose pile nobody can reach in time. */
    readonly gone?: boolean;
    /** No death: the hit leaves the account this many Hitpoints. */
    readonly leave?: number;
}
/** The death script drops the goods some ticks after the hit. */
const GONE_TICKS = 40;
/** `coming`: the account while a killer attacks it. It is a death only when the attack kills. */
const deaths = new Map<string, DeathOptions & { clock: number; asked?: PracticeDeath; coming?: PracticeDeath; escapes: number }>();
/** An account that escaped its killer meets him again this many logged-in ticks later, up to KILLER_TRIES times in all. */
export const KILLER_BACK_TICKS = 50, KILLER_TRIES = 4;
/** Kills the account at the first tick with this played time (cut-row.ts --cut-die). A new time replaces the old one. */
export function armDeath(account: string, clock: number, { again, player, gone, leave }: DeathOptions = {}): void {
    if (!NAME.test(account) || !Number.isSafeInteger(clock) || clock < 0 || (again !== undefined && (!Number.isSafeInteger(again) || again < 1)) || (leave !== undefined && (!Number.isSafeInteger(leave) || leave < 1 || leave > 99))) throw Error('invalid death');
    deaths.set(account.toLowerCase(), { clock, escapes: 0, ...(again ? { again } : {}), ...(player ? { player } : {}), ...(gone ? { gone } : {}), ...(leave ? { leave } : {}) });
}
/** The death of the account that was armed and came. */
export const practiceDeath = (account: string): PracticeDeath | undefined => deaths.get(account.toLowerCase())?.asked;
/** How often the armed account escaped its killer. */
export const killerEscapes = (account: string): number => deaths.get(account.toLowerCase())?.escapes ?? 0;
/** One call before each world tick. `strike` is one hit of the server's own damage script, so its death script takes the goods. The
 *  hit is lethal, or takes the Hitpoints above `leave` of the armed account: that one comes at its first tick with more.
 *  `attack` lets another player do it, and `ended` is the end of that attack. Only an attack that kills is a death.
 *  `clear` takes the dropped goods of the account off the tile of its death. */
export function deathTick(players: readonly MortalPlayer[], strike: (p: MortalPlayer, damage: number) => void, attack: (p: MortalPlayer) => void = p => strike(p, LETHAL), ended: (p: MortalPlayer) => AttackEnd | null = () => null,
    clear: (p: MortalPlayer, tile: PracticeDeath['tile']) => void = () => {}): void {
    for (const p of players) {
        const armed = deaths.get(p.username.toLowerCase());
        if (!armed) continue;
        if (armed.gone && armed.asked && p.playtime <= armed.asked.at + GONE_TICKS) clear(p, armed.asked.tile);
        if (armed.coming) {
            const end = ended(p);
            if (end === 'killed' || (!end && p.levels[HITPOINTS]! <= 0)) { armed.asked = armed.coming; armed.coming = undefined; }
            else if (end) { armed.coming = undefined; armed.escapes++; armed.clock = p.playtime + KILLER_BACK_TICKS; }
            else armed.coming = { ...armed.coming, at: p.playtime, tile: [p.x, p.z, p.level], save: p.save(false).slice() };
            continue;
        }
        if (p.levels[HITPOINTS]! <= 0) continue;
        const tile: PracticeDeath['tile'] = [p.x, p.z, p.level], first = armed.asked;
        if (first) {
            if (!armed.again || first.second || p.playtime < first.at + armed.again) continue;
            first.second = { at: p.playtime, tile };
            strike(p, LETHAL);
        } else if (p.playtime >= armed.clock && p.levels[HITPOINTS]! > (armed.leave ?? 0) && armed.escapes < KILLER_TRIES && (!armed.player || (p.level === 0 && inWilderness(p.z)))) {
            armed[armed.player ? 'coming' : 'asked'] = { clock: armed.clock, at: p.playtime, tile, save: p.save(false).slice() };
            if (armed.player) attack(p);
            else strike(p, armed.leave ? p.levels[HITPOINTS]! - armed.leave : LETHAL);
        }
    }
}

const parkedLockstep = () => process.env.SIM_LOCKSTEP === '1' && process.env.SIM_DET === '1';

export function handleSaveRequest(world: SaveWorld, req: Request, resetWorld?: (world: SaveWorld) => void): Response {
    const parts = new URL(req.url).pathname.split('/').filter(Boolean);
    if (req.method === 'POST' && parts.length === 2 && parts[0] === 'offline') return advanceWhileOffline(world, Number(parts[1]), parkedLockstep());
    if (req.method === 'POST' && parts.length === 2 && parts[0] === 'alone') return advanceWhileAlone(world, Number(parts[1]), parkedLockstep());
    if (req.method === 'POST' && parts.length === 1 && parts[0] === 'reset') {
        if (!isWorldIdle(world)) return json({error: 'world busy', tick: world.currentTick}, 409);
        if (!resetWorld) return json({error: 'reset unsupported'}, 501);
        const t0 = performance.now();
        resetWorld(world);
        return json({ok: true, tick: world.currentTick, resetMs: Math.round(performance.now() - t0)});
    }
    if (req.method !== 'GET') return json({error: 'method'}, 405);
    // The attacks of a live stage that began in this world (live-attack.ts).
    if (parts.length === 2 && parts[0] === 'attack') return json(attackRuns(decodeURIComponent(parts[1]!)));
    if (parts.length === 2 && parts[0] === 'die') {
        const death = practiceDeath(decodeURIComponent(parts[1]!));
        return death ? json({ ...death, save: Buffer.from(death.save).toString('base64') }) : json({ escapes: killerEscapes(decodeURIComponent(parts[1]!)) });
    }
    if (parts.length === 1 && parts[0] === 'tick') return json({tick: world.currentTick});
    const [route, raw] = parts;
    if (parts.length !== 2 || (route !== 'online' && route !== 'save')) return json({error: 'not found'}, 404);
    const name = decodeURIComponent(raw!).toLowerCase();
    if (!NAME.test(name)) return json({error: 'invalid name'}, 400);
    const player = world.getPlayerByUsername(name);
    const pendingLogout = world.logoutRequests?.has(name) ?? false;
    if (route === 'online') return json({tick: world.currentTick, online: !!player, pendingLogout});
    if (!player) return json({error: 'not online', tick: world.currentTick, pendingLogout}, 404);
    const bytes = player.save(false);
    const headers = new Headers({'content-type': 'application/octet-stream', 'x-tick': String(world.currentTick)});
    const questClock = questClocks.get(player);
    if (questClock) headers.set('x-quest-clock', JSON.stringify(questClock));
    return new Response(bytes.slice(), {headers});
}

// The logout packet can precede the engine's removal of a player and completion of the pending save, and a killed
// process is gone before the engine sees its socket close.
// Wait before the first cycle only. Replaying a partially advanced request would duplicate world ticks.
export async function serveSaveRequest(world: SaveWorld, req: Request, resetWorld?: (world: SaveWorld) => void): Promise<Response> {
    const path = new URL(req.url).pathname;
    if (req.method === 'POST' && path.startsWith('/attack/')) {
        if (!parkedLockstep()) return json({error: 'requires parked lockstep'}, 409);
        const { clock, attacks } = await req.json() as { clock: number; attacks: Attack[] };
        try { armAttacks(decodeURIComponent(path.slice('/attack/'.length)), clock, attacks); } catch (e) { return json({error: String(e)}, 400); }
        return json({armed: attacks.length});
    }
    if (req.method === 'POST' && path.startsWith('/die/')) {
        if (!parkedLockstep()) return json({error: 'requires parked lockstep'}, 409);
        const { clock, ...options } = await req.json() as { clock: number } & DeathOptions;
        if (options.player && process.env.SIM_LIVE_CROWD !== '1') return json({error: 'a killer needs SIM_LIVE_CROWD=1'}, 409);
        try { armDeath(decodeURIComponent(path.slice('/die/'.length)), clock, options); } catch (e) { return json({error: String(e)}, 400); }
        return json({armed: clock});
    }
    const ready = req.method !== 'POST' ? null : path.startsWith('/offline/') ? () => isWorldIdle(world) : path.startsWith('/alone/') ? () => !hasClient(world) : null;
    if (ready) {
        const deadline = performance.now() + 3000;
        while (!ready() && performance.now() < deadline) await Bun.sleep(20);
    }
    const answer = await handleSaveRequest(world, req, resetWorld);
    const site = new URL(req.url).searchParams.get('clear')?.split(',').map(Number);
    if (answer.ok && path.startsWith('/offline/') && site?.length === 4 && site.every(Number.isFinite)) clearSite(site as unknown as SiteTiles);
    return answer;
}

export function serveSaves(world: SaveWorld, port: number, resetWorld?: (world: SaveWorld) => void) {
    return Bun.serve({hostname: '127.0.0.1', port, fetch: req => serveSaveRequest(world, req, resetWorld)});
}

export function resetMarketDatabase(db: { exec(sql: string): void }): void {
    db.exec('BEGIN IMMEDIATE; DELETE FROM trades; DELETE FROM offers; DELETE FROM accounts; DELETE FROM sqlite_sequence; COMMIT;');
}

type SimDrawSource = {simRandDraws: number} | {getSimRandDraws(): number};

export function simDrawCounter(source: SimDrawSource): () => number {
    if ('getSimRandDraws' in source) return () => source.getSimRandDraws();
    return () => source.simRandDraws;
}

async function installFromEngine(engineRoot: string, port: number) {
    const load = (p: string) => import(pathToFileURL(join(engineRoot, p)).href);
    // The pack tools first, then World.
    await load('tools/pack/PackAll.ts');
    const World = (await load('src/engine/World.ts')).default as SaveWorld;
    let resetFrames: (() => void) | undefined;
    let resetPhases: (() => void) | undefined;
    if (process.env.SIM_LOCKSTEP === '1') {
        const stat = process.env.SIM_STAT_FILE;
        if (stat && process.env.SIM_ACTION_FILE) {
            resetPhases = observeWorldPhases(World, line => appendFileSync(stat, line));
        }
        const Player = (await load('src/engine/entity/Player.ts')).default;
        const VarPlayerType = (await load('src/cache/config/VarPlayerType.ts')).default;
        const runner = process.env.SIM_QUEST_PLAYER;
        const scripts = (await load('src/engine/script/ScriptProvider.ts')).default as { getByName(name: string): unknown };
        const { PlayerQueueType } = await load('src/engine/entity/PlayerQueueRequest.ts') as { PlayerQueueType: { STRONG: number } };
        const cycle = World.cycle!;
        World.cycle = function () {
            if (deaths.size) deathTick(standing(World) as unknown as MortalPlayer[], (p, damage) => {
                const hit = scripts.getByName('[queue,damage_player]');
                if (!hit) throw Error('the engine has no queue script damage_player');
                (p as unknown as { enqueueScript(script: unknown, type: number, delay: number, args: number[]): void }).enqueueScript(hit, PlayerQueueType.STRONG, 0, [damage]);
            }, p => armAttacks(p.username, p.playtime, [killerAt(p)]), p => attackRuns(p.username).at(-1)?.end ?? null, (p, [x, z, level]) => {
                const ground = World as unknown as { gameMap: { getZone(x: number, z: number, level: number): { getAllObjsUnsafe(): Iterable<{ x: number; z: number; receiver64: bigint; isActive: boolean }> } }; removeObj(obj: unknown, duration: number): void };
                const own = (p as unknown as { hash64: bigint }).hash64;
                for (const obj of [...ground.gameMap.getZone(x, z, level).getAllObjsUnsafe()]) if (obj.isActive && obj.x === x && obj.z === z && obj.receiver64 === own) ground.removeObj(obj, 0);
            });
            cycle.call(this);
        };
        observeQuestPoints(Player.prototype, () => VarPlayerType.getId('qp'), runner && stat ? (p, stamp) => {
            if (p.username === runner) appendFileSync(stat, 'qp ' + runner + ' ' + JSON.stringify(stamp) + '\n');
        } : undefined);
        if (frameReceiptsEnabled(process.env)) {
            const { NetworkPlayer } = await load('src/engine/entity/NetworkPlayer.ts');
            const repo = (await load('src/network/game/client/ClientGameProtRepository.ts')).default;
            const prot = (await load('src/network/game/client/ClientGameProt.ts')).default;
            const { simAction } = await load('src/simseed.ts');
            resetFrames = observePracticeFrames(NetworkPlayer.prototype, repo, prot.NO_TIMEOUT.id, () => World.currentTick, simAction);
        }
    }
    const GameMap = (await load('src/engine/GameMap.ts')).default as new (members: boolean) => {init(): void};
    const Environment = (await load('src/util/Environment.ts')).default as {node: {members: boolean}};
    const simseedMod = (await load('src/simseed.ts')) as SimDrawSource & {simSeed: number | null; simReseed(n: number): void};
    const currentRandDraws = simDrawCounter(simseedMod);
    const routefinderMod = (await load('src/engine/routefinder/index.ts')) as { default: { collisionFlags: unknown } };
    const CollisionEngine = (await load('src/engine/routefinder/CollisionEngine.ts')).default as new () => unknown;
    const rsbuf = (await load('src/network/rsbuf/index.ts')) as { removeNpc(nid: number): void; cleanup(): void };
    const { Inventory } = (await load('src/engine/Inventory.ts')) as { Inventory: { fromType(id: number): unknown } };
    const InvType = (await load('src/cache/config/InvType.ts')).default as { count: number; SCOPE_SHARED: number; get(id: number): { scope: number } };
    const VarSharedType = (await load('src/cache/config/VarSharedType.ts')).default as { count: number; get(id: number): { type: number } };
    const ScriptVarType = (await load('src/cache/config/ScriptVarType.ts')).default as { STRING: number; INT: number };
    const marketMod = (await load('src/engine/market/MarketStore.ts')) as { playerSaveStore(): { db: { exec(sql: string): void } } | undefined };

    const resetWorld = (w: SaveWorld) => resetPracticeWorld(w, {
        resetCollision: () => {
            routefinderMod.default.collisionFlags = new CollisionEngine();
        },
        resetSharedState: target => {
            deaths.clear();
            resetFrames?.();
            resetPhases?.();
            if (target.invs) {
                target.invs.clear();
                for (let id = 0; id < InvType.count; id++) {
                    if (InvType.get(id).scope === InvType.SCOPE_SHARED) {
                        target.invs.add(Inventory.fromType(id));
                    }
                }
            }
            const varCount = VarSharedType.count;
            const vars = target.vars && target.vars.length === varCount ? target.vars : new Int32Array(varCount);
            const varsString = new Array<string | undefined>(varCount);
            for (let i = 0; i < varCount; i++) {
                const varsh = VarSharedType.get(i);
                if (varsh.type === ScriptVarType.STRING) {
                    vars[i] = 0;
                } else {
                    vars[i] = varsh.type === ScriptVarType.INT ? 0 : -1;
                }
            }
            target.vars = vars;
            target.varsString = varsString;
        },
        removeRsbufNpc: nid => rsbuf.removeNpc(nid),
        cleanupRsbuf: () => rsbuf.cleanup(),
        fastResetMap: target => target.gameMap?.fastReset?.() === true,
        recreateMap: () => new GameMap(Environment.node.members),
        resetMarket: () => {
            const store = marketMod.playerSaveStore();
            if (store) resetMarketDatabase(store.db);
        },
        reseed: () => { if (simseedMod.simSeed !== null) simseedMod.simReseed(0); },
        currentRandDraws,
        // Match World.start(): lockstep boots by executing tick 0 before parking simAwaitAcks at tick 1.
        // Wall-clock engines keep their existing setTimeout cycle loop so we do not start a second timer.
        runBootTick: target => {
            if (process.env.SIM_LOCKSTEP === '1' && typeof target.cycle === 'function') {
                target.nextTick = Date.now() + (target.tickRate ?? 600);
                target.cycle();
            }
        },
    });
    serveSaves(World, port, resetWorld);
}

// Main engine thread only: the login/friend/logger worker threads must never load a second World.
if (!import.meta.main && isMainThread && process.env[SAVE_PORT_ENV])
    await installFromEngine(process.cwd(), Number(process.env[SAVE_PORT_ENV]));

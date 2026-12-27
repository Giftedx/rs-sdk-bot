// A session stand: game ticks keep arriving and the bot keeps sending commands that the client accepts, but nothing
// in the game answers. The player does not move, animate or change its pack or XP, no game message, hit or combat target
// comes, the server unsets no map flag (UNSET_MAP_FLAG, the server's answer to a walk or an op that it drops), and no
// dialog or interface opens. Live tick records show such stands end in a disconnect after 28-48 ticks (HaggisIron
// tbwt-agility-potion t468-512, regicide-prep t15269-15317, morytania-prep t37-65; IronKilt aio-skiller
// t20670-20711). The tick-stall watch (tick-stall.ts) does not see them: the ticks do not stop.
//
// STAND_TICKS is priced from the 118 live tick records of MoreHaggis, HaggisIron and IronKilt (117,720 logged-in
// ticks): the longest still stretch that a sign of life ended, with STAND_COMMANDS or more accepted commands in it,
// is 23 ticks (walks to the ladder tile 2562,3356 in the Ardougne druid tower, which never move the player); each
// stand that ended in a disconnect lasted 28 ticks or more. Each tick of a stand costs every open board 1 tick, and the end of the session costs a relog (6 ticks on
// every open board, Playtime.ts RELOG_PENALTY_TICKS), so the watch ends a stand at the first tick count that no
// legit stretch reached, with a margin of 2 ticks.
import { isAnyWindowOpen } from './windows';
import { unwrapGuarded } from './worker-execution';

const planned = new WeakMap<object, () => void>();
/** A worker that waits on purpose after its commands (a thief whose stall the owner watches) starts a new stretch with this. */
export const plannedWait = (session: object): void => planned.get(unwrapGuarded(session))?.();

export const STAND_TICKS = 25;
/** The accepted commands a stand needs: one command and a wait is a planned wait, not a stand. */
export const STAND_COMMANDS = 2;
/** Commands that neither move the player nor act on the world (ironman-row-measure.ts NO_ACT), and the shim's own
 * queue actions that send no packet (shim.ts pump). */
const FREE = new Set(['togglePrayer', 'wait', 'none', 'scanNearbyLocs', 'scanGroundItems']);

/** The ticks of a stand before the watch ends it: STAND_TICKS env (0 turns the watch off), else STAND_TICKS. */
export function standTicksNow(env: Record<string, string | undefined> = process.env): number {
    const n = Number(env.STAND_TICKS ?? STAND_TICKS);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : STAND_TICKS;
}

/** The parts of a bot state that show a sign of life. */
export interface StandView {
    tile: string;
    x: number;
    z: number;
    level: number;
    moving: boolean;
    pack: string;
    xp: number;
    messages: readonly string[];
    /** Hits on or by the player (StateCollector combatEvents) and its combat target: server data. */
    hits: readonly string[];
    target: number;
    /** UNSET_MAP_FLAG packets so far (opFeedback): the server answered a walk or an op. */
    unsets: number;
    open: boolean;
}

export function standView(st: any): StandView | null {
    const p = st?.player;
    if (!p) return null;
    return {
        tile: `${p.worldX},${p.worldZ},${p.level}`,
        x: p.worldX,
        z: p.worldZ,
        level: p.level,
        moving: (p.animId ?? -1) > 0 || (p.spotanimId ?? -1) > 0 || !!p.isDead,
        pack: JSON.stringify(((st.inventory ?? []) as any[]).map(i => i && [i.id, i.count])),
        xp: ((st.skills ?? []) as any[]).reduce((s, k) => s + (k?.experience ?? 0), 0),
        messages: ((st.gameMessages ?? []) as any[]).map(m => `${m?.tick}:${m?.text}`),
        hits: ((st.combatEvents ?? []) as any[]).map(e => `${e?.tick}:${e?.type}:${e?.damage}`),
        target: p.combat?.targetIndex ?? -1,
        unsets: st.opFeedback?.mapFlagUnsetCount ?? 0,
        open: isAnyWindowOpen(st),
    };
}

export interface Stand {
    /** The tick of the first accepted command after the last sign of life. */
    since: number;
    ticks: number;
    commands: number;
    tile: string;
    first: string;
}

function sameCoord(a: unknown, b: unknown): boolean {
    if (a === b) return true;
    return a !== a && b !== b;
}

function normPackVal(v: unknown): unknown {
    if (typeof v === 'number') return Number.isFinite(v) ? (v === 0 ? 0 : v) : null;
    if (v === undefined) return null;
    return v;
}

function isSimplePackVal(v: unknown): boolean {
    return v === null || v === undefined || typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean';
}

function serializePack(inv: readonly any[] | undefined): string {
    return JSON.stringify(((inv ?? []) as any[]).map(i => i && [i.id, i.count]));
}

/**
 * Watches one session for a stand. Call `tick` with each published state, and `command` for each command that the
 * client answered (a command sent after the state of tick t belongs to tick t). `tick` returns the stand once, on the
 * state that makes it `limit` ticks long; a sign of life starts a new stretch.
 */
export function createStandWatch(o: { limit?: number; commands?: number } = {}) {
    const limit = o.limit ?? STAND_TICKS, need = o.commands ?? STAND_COMMANDS;
    let hasPrev = false;
    let prevX: unknown = undefined, prevZ: unknown = undefined, prevLevel: unknown = undefined;
    let prevXp = 0, prevTarget: unknown = -1, prevUnsets: unknown = 0, prevOpen = false;

    // Reusable flat pack snapshot matching JSON.stringify(inv.map(i => i && [i.id, i.count])) without per-tick allocs.
    let prevInvLen = 0;
    const prevInvKind: number[] = [];
    const prevInvId: unknown[] = [];
    const prevInvCount: unknown[] = [];
    let prevPackJson: string | null = null;

    // Reusable flat message/hit snapshots; fall back to reused Sets only on same-tick/out-of-order/non-numeric changes.
    let prevMsgLen = 0, prevMsgMaxTick = -Infinity, prevMsgAllNum = true;
    const prevMsgTick: unknown[] = [];
    const prevMsgText: unknown[] = [];
    const prevMsgSet = new Set<string>();

    let prevHitLen = 0, prevHitMaxTick = -Infinity, prevHitAllNum = true;
    const prevHitTick: unknown[] = [];
    const prevHitType: unknown[] = [];
    const prevHitDmg: unknown[] = [];
    const prevHitSet = new Set<string>();

    let since = -1, count = 0, first = '', fired = false;
    const pending: { t: number; type: string; x?: number; z?: number }[] = [];
    const reset = () => { since = -1; count = 0; first = ''; fired = false; pending.length = 0; };

    const updatePack = (inv: readonly any[] | undefined): boolean => {
        const len = inv?.length ?? 0;
        let simple = true;
        for (let i = 0; i < len; i++) {
            const item = inv![i];
            if (item) {
                if (!isSimplePackVal(item.id) || !isSimplePackVal(item.count)) { simple = false; break; }
            } else if (!isSimplePackVal(item)) {
                simple = false;
                break;
            }
        }
        if (!simple || prevPackJson !== null) {
            const curJson = serializePack(inv);
            let prevJson = prevPackJson;
            if (prevJson === null && hasPrev) {
                const arr: unknown[] = new Array(prevInvLen);
                for (let i = 0; i < prevInvLen; i++) {
                    arr[i] = prevInvKind[i] === 1 ? [prevInvId[i], prevInvCount[i]] : prevInvId[i];
                }
                prevJson = JSON.stringify(arr);
            }
            const changed = !hasPrev || curJson !== prevJson;
            if (simple) {
                prevPackJson = null;
                prevInvLen = len;
                prevInvKind.length = len;
                prevInvId.length = len;
                prevInvCount.length = len;
                for (let i = 0; i < len; i++) {
                    const item = inv![i];
                    if (item) {
                        prevInvKind[i] = 1;
                        prevInvId[i] = normPackVal(item.id);
                        prevInvCount[i] = normPackVal(item.count);
                    } else {
                        prevInvKind[i] = 0;
                        prevInvId[i] = normPackVal(item);
                        prevInvCount[i] = null;
                    }
                }
            } else {
                prevPackJson = curJson;
                prevInvLen = 0;
                prevInvKind.length = 0;
                prevInvId.length = 0;
                prevInvCount.length = 0;
            }
            return changed;
        }
        let changed = !hasPrev || len !== prevInvLen;
        if (!changed) {
            for (let i = 0; i < len; i++) {
                const item = inv![i];
                if (item) {
                    if (prevInvKind[i] !== 1 || prevInvId[i] !== normPackVal(item.id) || prevInvCount[i] !== normPackVal(item.count)) {
                        changed = true;
                        break;
                    }
                } else if (prevInvKind[i] !== 0 || prevInvId[i] !== normPackVal(item)) {
                    changed = true;
                    break;
                }
            }
        }
        if (changed) {
            prevInvLen = len;
            prevInvKind.length = len;
            prevInvId.length = len;
            prevInvCount.length = len;
            for (let i = 0; i < len; i++) {
                const item = inv![i];
                if (item) {
                    prevInvKind[i] = 1;
                    prevInvId[i] = normPackVal(item.id);
                    prevInvCount[i] = normPackVal(item.count);
                } else {
                    prevInvKind[i] = 0;
                    prevInvId[i] = normPackVal(item);
                    prevInvCount[i] = null;
                }
            }
        }
        return changed;
    };

    const updateMessages = (msgs: readonly any[] | undefined): boolean => {
        const len = msgs?.length ?? 0;
        if (len === 0) {
            if (prevMsgLen !== 0) {
                prevMsgLen = 0;
                prevMsgTick.length = 0;
                prevMsgText.length = 0;
                prevMsgMaxTick = -Infinity;
                prevMsgAllNum = true;
            }
            return false;
        }
        if (hasPrev && len === prevMsgLen) {
            let same = true;
            for (let i = 0; i < len; i++) {
                const m = msgs![i];
                if (m?.tick !== prevMsgTick[i] || m?.text !== prevMsgText[i]) { same = false; break; }
            }
            if (same) return false;
        }
        const lastT = msgs![len - 1]?.tick;
        if (prevMsgAllNum && typeof lastT === 'number' && Number.isFinite(lastT) && lastT > prevMsgMaxTick) {
            let maxT = -Infinity;
            let allNum = true;
            prevMsgTick.length = len;
            prevMsgText.length = len;
            for (let i = 0; i < len; i++) {
                const m = msgs![i];
                const mt = m?.tick;
                prevMsgTick[i] = mt;
                prevMsgText[i] = m?.text;
                if (typeof mt === 'number' && Number.isFinite(mt)) {
                    if (mt > maxT) maxT = mt;
                } else {
                    allNum = false;
                }
            }
            prevMsgLen = len;
            prevMsgMaxTick = maxT;
            prevMsgAllNum = allNum;
            return true;
        }
        prevMsgSet.clear();
        for (let i = 0; i < prevMsgLen; i++) prevMsgSet.add(`${prevMsgTick[i]}:${prevMsgText[i]}`);
        let fresh = false;
        let maxT = -Infinity;
        let allNum = true;
        prevMsgTick.length = len;
        prevMsgText.length = len;
        for (let i = 0; i < len; i++) {
            const m = msgs![i];
            const mt = m?.tick;
            const txt = m?.text;
            if (!fresh && !prevMsgSet.has(`${mt}:${txt}`)) fresh = true;
            prevMsgTick[i] = mt;
            prevMsgText[i] = txt;
            if (typeof mt === 'number' && Number.isFinite(mt)) {
                if (mt > maxT) maxT = mt;
            } else {
                allNum = false;
            }
        }
        prevMsgLen = len;
        prevMsgMaxTick = maxT;
        prevMsgAllNum = allNum;
        return fresh;
    };

    const updateHits = (events: readonly any[] | undefined): boolean => {
        const len = events?.length ?? 0;
        if (len === 0) {
            if (prevHitLen !== 0) {
                prevHitLen = 0;
                prevHitTick.length = 0;
                prevHitType.length = 0;
                prevHitDmg.length = 0;
                prevHitMaxTick = -Infinity;
                prevHitAllNum = true;
            }
            return false;
        }
        if (hasPrev && len === prevHitLen) {
            let same = true;
            for (let i = 0; i < len; i++) {
                const e = events![i];
                if (e?.tick !== prevHitTick[i] || e?.type !== prevHitType[i] || e?.damage !== prevHitDmg[i]) { same = false; break; }
            }
            if (same) return false;
        }
        const lastT = events![len - 1]?.tick;
        if (prevHitAllNum && typeof lastT === 'number' && Number.isFinite(lastT) && lastT > prevHitMaxTick) {
            let maxT = -Infinity;
            let allNum = true;
            prevHitTick.length = len;
            prevHitType.length = len;
            prevHitDmg.length = len;
            for (let i = 0; i < len; i++) {
                const e = events![i];
                const et = e?.tick;
                prevHitTick[i] = et;
                prevHitType[i] = e?.type;
                prevHitDmg[i] = e?.damage;
                if (typeof et === 'number' && Number.isFinite(et)) {
                    if (et > maxT) maxT = et;
                } else {
                    allNum = false;
                }
            }
            prevHitLen = len;
            prevHitMaxTick = maxT;
            prevHitAllNum = allNum;
            return true;
        }
        prevHitSet.clear();
        for (let i = 0; i < prevHitLen; i++) prevHitSet.add(`${prevHitTick[i]}:${prevHitType[i]}:${prevHitDmg[i]}`);
        let hit = false;
        let maxT = -Infinity;
        let allNum = true;
        prevHitTick.length = len;
        prevHitType.length = len;
        prevHitDmg.length = len;
        for (let i = 0; i < len; i++) {
            const e = events![i];
            const et = e?.tick;
            const ty = e?.type;
            const dmg = e?.damage;
            if (!hit && !prevHitSet.has(`${et}:${ty}:${dmg}`)) hit = true;
            prevHitTick[i] = et;
            prevHitType[i] = ty;
            prevHitDmg[i] = dmg;
            if (typeof et === 'number' && Number.isFinite(et)) {
                if (et > maxT) maxT = et;
            } else {
                allNum = false;
            }
        }
        prevHitLen = len;
        prevHitMaxTick = maxT;
        prevHitAllNum = allNum;
        return hit;
    };

    return {
        reset,
        command(t: number, action: { type?: unknown; x?: unknown; z?: unknown }, ok: boolean): void {
            const type = String(action?.type ?? '');
            if (!ok || !type || FREE.has(type)) return;
            pending.push({ t, type, ...(typeof action.x === 'number' && typeof action.z === 'number' ? { x: action.x, z: action.z } : {}) });
        },
        tick(t: number, st: unknown): Stand | null {
            const s = st as any;
            const p = s?.player;
            if (!p) return null;
            const x = p.worldX, z = p.worldZ, level = p.level;
            const moving = (p.animId ?? -1) > 0 || (p.spotanimId ?? -1) > 0 || !!p.isDead;
            const target = p.combat?.targetIndex ?? -1;
            const unsets = s.opFeedback?.mapFlagUnsetCount ?? 0;
            const open = isAnyWindowOpen(s);
            let xp = 0;
            const skills = s.skills as any[] | undefined;
            if (skills) for (let i = 0; i < skills.length; i++) xp += skills[i]?.experience ?? 0;

            const packChanged = updatePack(s.inventory);
            const fresh = updateMessages(s.gameMessages);
            const hit = updateHits(s.combatEvents);
            const tileChanged = !hasPrev || !sameCoord(x, prevX) || !sameCoord(z, prevZ) || !sameCoord(level, prevLevel);
            const sign = !hasPrev || tileChanged || moving || packChanged || xp !== prevXp || fresh || open
                || open !== prevOpen || hit || target !== prevTarget || unsets !== prevUnsets;

            hasPrev = true;
            prevX = x;
            prevZ = z;
            prevLevel = level;
            prevXp = xp;
            prevTarget = target;
            prevUnsets = unsets;
            prevOpen = open;

            if (sign) { reset(); return null; }
            for (let i = 0; i < pending.length; i++) {
                const c = pending[i]!;
                // A walk to the player's own tile asks for nothing.
                if (c.type === 'walkTo' && c.x === x && c.z === z) continue;
                if (since < 0) { since = c.t; first = `${c.type}${c.x !== undefined ? `(${c.x},${c.z})` : ''}`; }
                count++;
            }
            pending.length = 0;
            if (fired || since < 0 || count < need || t - since < limit) return null;
            fired = true;
            return { since, ticks: t - since, commands: count, tile: `${x},${z},${level}`, first };
        },
        /** The open stretch: its first command tick and accepted commands, or null after a sign of life. */
        current(): { since: number; commands: number; first: string } | null {
            return since < 0 ? null : { since, commands: count, first };
        },
    };
}

/** One line for the session log. */
export const standLine = (s: Stand): string =>
    `stand: ${s.ticks} ticks at ${s.tile} with ${s.commands} accepted commands and no move, animation, pack, XP, message, hit, server answer or dialog (first ${s.first} at t${s.since})`;

/**
 * Runs a stand watch on a session: each published state and each answered command go to createStandWatch, and
 * `onStand` gets the log line once, on the first stand. A session with no command hook (a test double) gets no watch.
 */
export function startStandWatch(
    s: { onTick(cb: () => void): () => void; onCommand?(cb: (sentAt: number, action: unknown, result: unknown) => void): () => void; sdk: { getState(): unknown }; tick(): number },
    onStand: (detail: string) => void,
    opts: { limit?: number } = {},
): { stop(): void } {
    const limit = opts.limit ?? standTicksNow();
    if (limit <= 0 || typeof s.onCommand !== 'function') return { stop() {} };
    const w = createStandWatch({ limit });
    const owner = unwrapGuarded(s);
    planned.set(owner, w.reset);
    let stopped = false;
    const offCommand = s.onCommand((sentAt, action, result) => {
        w.command(sentAt, (action ?? {}) as { type?: unknown }, (result as { success?: unknown } | null)?.success !== false);
    });
    const offTick = s.onTick(() => {
        if (stopped) return;
        const hit = w.tick(s.tick(), s.sdk.getState());
        if (!hit) return;
        stop();
        onStand(standLine(hit));
    });
    function stop() {
        if (stopped) return;
        stopped = true;
        if (planned.get(owner) === w.reset) planned.delete(owner);
        offTick();
        offCommand();
    }
    return { stop };
}

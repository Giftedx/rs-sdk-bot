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

/**
 * Watches one session for a stand. Call `tick` with each published state, and `command` for each command that the
 * client answered (a command sent after the state of tick t belongs to tick t). `tick` returns the stand once, on the
 * state that makes it `limit` ticks long; a sign of life starts a new stretch.
 */
export function createStandWatch(o: { limit?: number; commands?: number } = {}) {
    const limit = o.limit ?? STAND_TICKS, need = o.commands ?? STAND_COMMANDS;
    let prev: StandView | null = null, seen = new Set<string>(), seenHits = new Set<string>();
    let since = -1, count = 0, first = '', fired = false;
    let pending: { t: number; type: string; x?: number; z?: number }[] = [];
    const reset = () => { since = -1; count = 0; first = ''; fired = false; pending = []; };
    return {
        command(t: number, action: { type?: unknown; x?: unknown; z?: unknown }, ok: boolean): void {
            const type = String(action?.type ?? '');
            if (!ok || !type || FREE.has(type)) return;
            pending.push({ t, type, ...(typeof action.x === 'number' && typeof action.z === 'number' ? { x: action.x, z: action.z } : {}) });
        },
        tick(t: number, st: unknown): Stand | null {
            const v = standView(st);
            if (!v) return null;
            const fresh = v.messages.some(m => !seen.has(m)), hit = v.hits.some(h => !seenHits.has(h));
            seen = new Set(v.messages);
            seenHits = new Set(v.hits);
            const sign = !prev || v.tile !== prev.tile || v.moving || v.pack !== prev.pack || v.xp !== prev.xp || fresh || v.open
                || hit || v.target !== prev.target || v.unsets !== prev.unsets;
            prev = v;
            if (sign) { reset(); return null; }
            for (const c of pending) {
                // A walk to the player's own tile asks for nothing.
                if (c.type === 'walkTo' && c.x === v.x && c.z === v.z) continue;
                if (since < 0) { since = c.t; first = `${c.type}${c.x !== undefined ? `(${c.x},${c.z})` : ''}`; }
                count++;
            }
            pending = [];
            if (fired || since < 0 || count < need || t - since < limit) return null;
            fired = true;
            return { since, ticks: t - since, commands: count, tile: v.tile, first };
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
        offTick();
        offCommand();
    }
    return { stop };
}

// Pure bot session configuration, work normalization, death detection, and stop-reason rules.
import { resolve } from 'node:path';
import type { connectInProcess, Session } from '../inprocess';
import { isLocalServer } from '../localserver';
import { countWhere } from '../inventory-count';
import type { SessionAttempt } from '../session-lifecycle';
import { LEASE_LOST, STOP_FILE } from '../stop-hold';

// Ticks without xp, an item change, a new dialog (the same dialog words count for DIALOG_TICKS ticks) or a walk of
// FAR_WALK tiles (ledger.ts stalled) before a session counts as stalled and stops (STALL_TICKS=0: never).
// Read when a session opens, not at import: a runner that sets STALL_TICKS from its KEY=value arguments (pvp/modes.ts)
// does so after this module has loaded.
export const stallTicksNow = () => Number(process.env.STALL_TICKS ?? 900);
export const STALL_TICKS = stallTicksNow();
export const repoRoot = resolve(import.meta.dir, '..', '..', '..', '..');

export type LifeFields = { isDead?: boolean; respawnCount?: number; lifeId?: number } | undefined;

export interface BotRecord {
    script: string;
    argv: string[];
    workArgs?: string[];
    env?: Record<string, string | undefined>;
}

export interface OpenBotOptions {
    log?: (line: string) => void;
    onStop?: (s: Session, detail: string) => Promise<unknown>;
    // The caller handles a death itself (scripts/pk-hunt.ts re-kits): a death prints one DEATH line and starts a new baseline
    // instead of ending the session, and the stop file, the lease and the stall checks stay live.
    continueAfterDeath?: boolean;
    // True for the tile of a death that is part of the plan (a tank that loses its duel): it prints its DEATH line and
    // writes no alert. Each other death of a live account still writes one.
    plannedDeath?: (at: { x: number; z: number; level: number }) => boolean;
    onSessionEnd?: (s: Session, detail: string) => Promise<unknown>;
    /** False for a script with an own `onStop` that plays on after a stop: no forced logout follows (settle.ts stopGuard). */
    stopLimit?: boolean;
    record?: BotRecord;
    trade?: Parameters<typeof connectInProcess>[0]['trade'];
    allowTradePartners?: readonly string[];
    // The login claim waits for a slow Git authority although other bots share the process: for a caller that needs this
    // bot and can wait for it (packages/core/src/inprocess/connect.ts soloProcess).
    patientClaim?: boolean;
}

export type FinishDetail = string | ((ok: boolean) => string);
export type SettlementOptions = {
    log?: (line: string) => void;
    onReported?: (okNow: () => boolean) => void;
    logout?: (rawSession: Session) => Promise<string>;
};

// Opens an in-process session for a bot created by packages/practice (reads its bot.env),
// waits until it is in game, and prints `START x z level` for the proving harness.
// The bot's server from its bot.env SERVER line (bot-env-server.ts, a leaf module that session-admission.ts reads too).
export { serverFromEnv } from '../bot-env-server';

// rs-sdk's bot.env template defaults to the public demo server, so a practice bot whose --local rewrite failed
// would silently log in there. Anything but our local server needs DEMO_OK=1, set on purpose by the caller.
export function assertServerAllowed(server: string, env: Record<string, string | undefined> = process.env): void {
    if (isLocalServer(server)) return;
    if (env.DEMO_OK === '1') return;
    throw new Error(`refusing to connect to ${server}: not the local practice server; set DEMO_OK=1 to allow it on purpose`);
}

// `RELEASE <first 12 hex of the worker release>` (plus `script=<id>` when supplied), or `RELEASE unpinned`.
export const releaseLine = (release: string | undefined, script?: string | null) =>
    `RELEASE ${/^[0-9a-f]{12,}$/i.test(release ?? '') ? release!.slice(0, 12).toLowerCase() : 'unpinned'}${script ? ` script=${script}` : ''}`;

/** True when a text names a death. The readings `died=false`, `"died":false`, `died=null` and `died=0` name none. */
export const namesDeath = (text: string): boolean => /\bdied\b(?!"?[=:]\s*(?:false|null|0)\b)/i.test(text);
/** The same for an error text, which can also say "death" or "isDead". A Death rune, Death Plateau and its rocks name no death. */
export const errorNamesDeath = (text: string): boolean =>
    namesDeath(text) || /\bdeath\b(?!\s*(?:runes?|plateau|rocks)\b)|\bisdead\b(?!"?[=:]\s*(?:false|null)\b)/i.test(text);

export function sessionDied(initial: any, now: any): boolean {
    return !!now && (now.isDead === true || (now.respawnCount ?? 0) > (initial?.respawnCount ?? 0)
        || (initial?.lifeId !== undefined && now.lifeId !== undefined && now.lifeId !== initial.lifeId));
}

interface LifeTile { worldX: number; worldZ: number; level?: number; isDead?: boolean }
/** The tiles from `t` to the respawn tile of a death, or Infinity on another level. */
export const tilesFromRespawn = (t: { x: number; z: number; level: number }): number =>
    t.level === 0 ? Math.max(Math.abs(t.x - 3221), Math.abs(t.z - 3218)) : Infinity;
/** True when `now` is at the respawn tile of a death and `from` was not near it. A teleport to Lumbridge does this too. */
export function atRespawn(from: { x: number; z: number; level: number }, now: { x: number; z: number; level: number }): boolean {
    return tilesFromRespawn(now) <= 3 && tilesFromRespawn(from) > 10;
}
/**
 * True on the tick of a respawn whose death the Hitpoints never showed. The server gives 1 Hitpoint back on a clock of its own,
 * also between the lethal hit and the respawn. Then the client reads 1 in place of 0, and the state has no death and no new
 * life. The jump to the respawn tile and the death message of that tick remain. `messages` is read only after such a jump.
 */
export function unseenDeath(from: { x: number; z: number; level: number } | undefined, now: LifeTile | null | undefined, tick: number,
    messages: () => readonly { type: number; text: string; sender?: string; tick: number }[] | undefined): boolean {
    if (!from || !now || now.isDead) return false;
    if (!atRespawn(from, { x: now.worldX, z: now.worldZ, level: now.level ?? 0 })) return false;
    return !!messages()?.some(m => m.type === 0 && !m.sender && !(m.tick > tick) && tick - m.tick <= 1 && /^oh dear,? you are dead/i.test(m.text));
}

/** True when a death goes to .practice/alerts.jsonl: a live death that `planned` does not name. */
export const deathNeedsAlert = (localServer: boolean, at: { x: number; z: number; level: number } | null, planned: OpenBotOptions['plannedDeath']): boolean =>
    !localServer && !(at !== null && planned?.(at) === true);

// One tick of the death check of openBot. With `keep` (opts.continueAfterDeath) the caller handles its own death: the first tick of a
// death asks for one DEATH line, the new life becomes the baseline once the account is alive in it, and `died` is false, so
// every other stop reason stays live. Without it a death is a stop (the default).
// `unseen` is the sign of unseenDeath. It counts only when the life shows no death, so both signs give one death.
export function deathStep(born: LifeFields, now: LifeFields, keep: boolean, seen: boolean, unseen = false): { died: boolean; born: LifeFields; seen: boolean; announce: boolean } {
    const dead = sessionDied(born, now);
    if (!dead && unseen) return { died: !keep, born, seen: false, announce: keep };
    if (!dead || !keep) return { died: dead, born, seen: false, announce: false };
    const alive = !!now && now.isDead !== true;
    return { died: false, born: alive ? now : born, seen: !alive, announce: !seen };
}

// The reason that a tick ends the session, or null: a death, a lost fleet lease, a stop file or no progress. The checks of
// the lease and the stop file run every 25 ticks and the stall check every 50. A controller that loses its lease also
// writes a stop file for each account, so the lease goes first: its end is no owner stop.
export function stopReasonOf(o: { died: boolean; stopTicks: number; stopFile: () => boolean; leaseLost: () => boolean; stalled: () => boolean; stallTicks: number }): string | null {
    return o.died ? 'died' : o.stopTicks % 25 === 0 && o.leaseLost() ? LEASE_LOST
        : o.stopTicks % 25 === 0 && o.stopFile() ? STOP_FILE
        : o.stopTicks % 50 === 0 && o.stalled() ? `no progress: ${o.stallTicks} ticks without xp, items, a new dialog or a journey` : null;
}

/**
 * The stop check of one tick. While the script holds the stop (stop-hold.ts), the tick count stays on this check, so the
 * next tick reads the reason again. A death is no stop that a script can hold.
 */
export function stopStep(o: Parameters<typeof stopReasonOf>[0] & { held: (reason: string) => boolean }): { reason: string | null; stopTicks: number } {
    const reason = stopReasonOf(o);
    return reason && !o.died && o.held(reason) ? { reason: null, stopTicks: o.stopTicks - 1 } : { reason, stopTicks: o.stopTicks };
}

export function watchUnexpectedEnd(
    s: Pick<Session, 'ended'> & { lifecycle?: Pick<SessionAttempt, 'record'> },
    isSettling: () => boolean,
    stopRequested: () => boolean,
    onEnd: (detail: string) => Promise<unknown>,
): void {
    void s.ended.then(end => {
        if (isSettling() || stopRequested()) return;
        // The one record of a cut (session-lifecycle.ts cutReason). The status row and the specialist gate read it.
        if (end.reason !== 'logged-out') s.lifecycle?.record('cut', end.reason);
        void onEnd(`session ended: ${end.reason}`).catch(e => console.error('Session end cleanup failed', e));
    });
}

// Recorded argv is the complete CLI. A composed entry can supply its step arguments separately.
export function botWork(name: string, record?: BotRecord, argv: readonly string[] = process.argv, env: Record<string, string | undefined> = process.env) {
    const args = record?.argv ?? argv.slice(2);
    return {
        script: record?.script ?? argv[1] ?? '',
        args: [...(record?.workArgs ?? (args[0]?.toLowerCase() === name.toLowerCase() ? args.slice(1) : args))],
        env: record?.env ?? { ...env },
    };
}

export const countItems = (s: Session, re: RegExp): number =>
    countWhere((s.sdk.getState()?.inventory ?? []), (i: { name: string }) => re.test(i.name));

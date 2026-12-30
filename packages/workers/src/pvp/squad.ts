// The gang squad: several of our accounts hold a multi-way post and kill the named targets that come to it, again and
// again. Built for the dagger gang (Goondelf, Ligma, Sugma: research/pvp-fight-loop.md "The cost of a kill"): the gang
// walks to its target, so the squad waits in the multi-way zone 12 tiles west of the gang's single-way post (x
// 3064-3071, z 3624-3663, Wilderness 14-18) and every account hits the same gang account, the one with the lowest
// health bar (on the bench four kill 47 of 48 at 35 HP a kill, nine 24 of 24 at 14 HP). Each account fights with the
// fight loop (profile SQUAD_PROFILE, default gang-hunter, with SQUAD_OPTS), picks up the dearest drops after a kill
// (scripts/pk-gang.ts pickUp: a skulled gang account with no Protect Item drops its dragon dagger(p)), and when its
// fight loop leaves (low HP with no food) it banks at the nearer bank (bankNear: Edgeville, or Varrock West for a
// post east of x 3136; scripts/pk-gang.ts bankTrip: the pack it started with, the boosts drunk at the bank) and walks
// back to the post.
// Usage: bun scripts/pk-squad.ts <account> [<account> ...] [KEY=value ...]
//   TARGETS=<names> (default: the 49 gang accounts of pk-names.ts; no first hit on a gang or peace account)  POST=3067,3640  MAX_MINUTES=30  MAX_KILLS=0 (no limit)  SQUAD_PROFILE=gang-hunter
//   SQUAD_OPTS={"cureNow":true,"eatAt":60,"freeze":"flee","focusRunner":0.4,"chaseBelow":0.4,"freezeMagicCap":49,"dropForStrip":null,"specBelow":0.45}
//   PICKUP=1  TRIPS=10 (bank trips an account may make)  ALLOW_SINGLE=1 (a single-way post)
//   SQUAD_MAX_DEATHS=1 (the deaths of each account that it recovers from: it respawns at Lumbridge, walks to the bank, wears its starting kit,
//   eats up, restocks and walks back to the post; a death over the limit ends the account's part and the run ends as RESULT fail died)
//   FOLLOW=1 (march to the targets the world feed shows: MAX_WILD=20, FOLLOW_WAIT=30)  MARCH=1 STEP=12 (move together)
//   PULL=1 (attacked on a single-way tile with a multi-way post: walk on into multi-way)
//   RESCUE=1 (a dropped account logs in again at once and leaves the Wilderness while the others fight on)
//   ESCORT_HOLD=1 ESCORT_STATE=<file> (the escort hold, escort.ts: hold the post to MAX_MINUTES or the release file ESCORT_RELEASE,
//   default <file>.release, and write the escort state each ESCORT_EVERY=5 ticks; ESCORT_MIN_SQUAD=4 members hold for a clear signal)
//   SQUAD_DAGGER=1 (dagger mode, squad-dagger.ts: no first strike on an unskulled gang account, the hold until 0 prayer points,
//   the dagger pickups; off by default)
// Bench only: SQUAD_GANG=<n> drives the last n accounts as the gang (profile ganker-live against our accounts).
//   SQUAD_GANG_PRAYER=<points> drains each gang account to that many prayer points first; SQUAD_GANG_OUT_GRACE=<ticks>.
// Live: openBot refuses a non-local server without DEMO_OK=1 and an account of another fleet side. The main account
// is refused. Stop: touch .practice/stop-<account> for one account, or .practice/stop-pk-squad for all.
// First: it sets STALL_TICKS before packages/core/src/bot.ts loads (see the file).
import { isStopFilePresent } from '../stop';
import * as os from 'node:os';
import { FREE_FLOOR_GB, HOST_DEFERRED_EXIT } from '../../../core/src/memory';
import { isGameText, teleportRefused } from '../../../core/src/game-messages';
import { combatEventCursor } from '../../../core/src/combat-event-cursor';
import { isLocalServer } from '../../../core/src/localserver';
import type { Session } from '../../../core/src/inprocess';
import { closeWithin } from '../../../core/src/bot';
import { killReceiptProof, type KillHead, type KillItem } from '../../../core/src/kill-receipt';
import { RETALIATE_OFF } from '../../../core/src/combat-end';
import { holdSessionPrayer } from '../../../core/src/prayer-guard';
import { bindActionScope } from '../../../core/src/action-scope';
import { sessionWalker, walkPath } from '../../../core/src/walk';
import { assessZeroRiskKit, attackable, bestFood, carriedPoison, createNeverSkullGuard, defaultSpec, defaultStunSpec, emitKillReceipt, ENEMY_WEAPON_IDS, escapeCastable, extractKillVictim, fightPlayer, gloryChoiceOpen, getObjNames, isDying, isMulti, itemCostOf, ITEMS, localPlayerSlot, neverSkullOf, newVolley, nextTick, noteGround, noteHeads, observePlayer, observeProvocations, ownSkull, poisonSplat, postLootBankDue, PRAYER, recordKillGround, recordKillLoot, rewearStart, STUNNED_SHOVE_SPOTANIM, summarizeWeaponLoot, wildernessLevel, weaponStyle, type FightOptions, type VolleyState } from './fight';
import { bankTrip, MIN_TRIP_ARROWS, packOf, pickUp, PICKUP_ITEMS } from './pk-gang';
import { maxOverkillAttackers } from './pk-team';
import { killFeed, settleKillFeed } from './pk-kill-feed';
import { EDGEVILLE_BANK, eatUp, FOOD_START_FLOOR, maxDeathsOf, rekitAfterDeath } from './hunt-kits';
import { pvpDeathLimits, pvpDeathRefusal, recordPvpDeath } from '../../../core/src/pvp-deaths';
import { attackStyleOfAnim, holdProtect, KitSwapper, protectOf, retreatOf, ThreatWatch, threatOptions } from './pk-threat';
import { clearEscortRelease, createEscortTracker, ESCORT_EVERY_TICKS, ESCORT_MIN_SQUAD, escortHolding, escortReleased, escortReleasePath, writeEscortState } from './escort';
type CombatStyle = NonNullable<ReturnType<typeof protectOf>>;
import { accountServer, accountServerBeforeLogin, connectRadar, escapeStep, kitFrom, pickScoutTargetForSquad, Radar, readScoutIntel } from './wild-rules';
import { GOD_LOADOUTS } from '../../../core/src/pk-kits/god-specs';
import { kitOptions, kitSwitches } from '../../../core/src/pk-kits/kits';
import { sparOptions } from './pk-spar';
import { decodeHeadicons } from '../../../core/src/opponent';
import { createDaggerWatch, DAGGER_IDS, daggerOptionsOf, daggerPickup, type DaggerWatch } from './squad-dagger';
import { GANG_ACCOUNTS, noFirstHit, playerPolicy } from './pk-names';
import { countById } from '../../../core/src/inventory-count';
import { isOwnDamage } from '../../../core/src/combat-event-cursor';

export const GANG = ['goondelf', 'ligma', 'sugma'];
// The gang's post on the bench (the clones log in there), the return tile of a gang account with no first tile.
const GANG_HOME = { x: 3078, z: 3640 };
// The bank of a gang account's re-kit after a death: a PvP death respawns at 1 Hitpoint (death.rs2), and the walk from
// Lumbridge to Edgeville crosses ground that the walk refuses at 1 Hitpoint with no food; Draynor's route does not.
const GANG_REKIT_BANK = { x: 3092, z: 3243 };
// The prayers that a bench gang account holds to drain its points (SQUAD_GANG_PRAYER): drain effects 12 + 12 + 12 + 12 + 2
// (prayers.enum prayer_drain_effects), no two of them in conflict.
export const GANG_DRAIN_PRAYERS: readonly number[] = [PRAYER.steelSkin, PRAYER.ultimateStrength, PRAYER.incredibleReflexes, PRAYER.melee, PRAYER.item];
export const SQUAD_POST = { x: 3067, z: 3640 };
// A member starts the run with at least this share of the food of its pack (live: a member with 20 of 21 sharks is fit
// to fight; one with a few is not). Under it the member stays at the bank and its part of the run ends.
export const SQUAD_FOOD_FLOOR = FOOD_START_FLOOR;
// A member leaves the Wilderness for a bank trip when it stands outside it after it was in it, and once at the start of the
// run (no trip done yet). A member that is still on the first steps of the march, outside the Wilderness, is on its way in:
// a second trip there ran a restock before any fight (live run 2: `"trips":2,"fights":0` for each member; bench of the
// first start fix: `trips=8` in 24 seeds, master `trips=4`).
export const outTripDue = (z: number, enteredWilderness: boolean, tripsDone: number): boolean => wildernessLevel(z) === 0 && (enteredWilderness || tripsDone === 0);
export const squadStartFood = (held: number, packFood: number): { ok: boolean; floor: number } => { const floor = Math.ceil(packFood * SQUAD_FOOD_FLOOR); return { ok: held >= floor, floor }; };
const MAIN = new Set(['haggis']);
// dropForStrip off: the profile's champion base drops a shark before a freeze to free slots for its armour strip.
// specBelow 0.45: the special waits for a gang account at 45% or less (one-on-one in the pilot's kit with Bind: 13 kills
// of 16 at 89 HP a kill, against 12 at 107 with the profile's special at once; the squad case the same within the noise).
export const SQUAD_OPTS = { cureNow: true, eatAt: 60, freeze: 'flee', focusRunner: 0.4, chaseBelow: 0.4, freezeMagicCap: 49, dropForStrip: null, specBelow: 0.45 } as const;
// Proven Wave B-E defaults for maxed, supplied tribrids when SQUAD_OPTS does not pin those keys; preserves historical SQUAD_OPTS for low-Prayer Run-1 / un-potted chainbind replays.
export const ELITE_SQUAD_OPTS = { eatAt: 80, comboAt: 70, koComboAt: 54, freeze: 'low', freezeArmour: 'strip', freezeFloor: 0.35, freezeMagicCap: undefined, specBelow: 1, zeroDrainFlick: true, offensiveFlick: true, fakieSwitch: true, crowdPrayer: true } as const;

const PRAYER_RESTORE_IDS = new Set([2434, 139, 141, 143]);
const BOOST_POTION_IDS = new Set([2436, 145, 147, 149, 2440, 157, 159, 161, 2442, 163, 165, 167, 2444, 169, 171, 173]);

export function squadEliteDefaults(
    skills: readonly { name: string; baseLevel?: number; level?: number }[],
    inventory: readonly { id: number }[],
): Partial<typeof ELITE_SQUAD_OPTS> {
    const lvl = (name: string) => {
        const sk = skills.find(x => x.name === name);
        return sk?.baseLevel ?? sk?.level ?? 1;
    };
    if (lvl('Magic') < 79 || lvl('Prayer') < 43 || lvl('Hitpoints') < 90) return {};
    if (!inventory.some(i => PRAYER_RESTORE_IDS.has(i.id) || BOOST_POTION_IDS.has(i.id))) return {};
    return { ...ELITE_SQUAD_OPTS };
}

// FOLLOW=1: where the squad goes when the targets stay out of view. The nearest multi-way Wilderness tile, at
// Wilderness level `maxWild` or less, within `radius` tiles of the targets' middle (their own tile when it is multi-way),
// or null. The world feed (scripts/pk-roam.ts Radar) gives the targets' tiles.
export function meetTile(targets: readonly { x: number; z: number }[], maxWild: number, radius = 24, multi: (x: number, z: number) => boolean = isMulti): { x: number; z: number } | null {
    if (!targets.length) return null;
    const cx = Math.round(targets.reduce((n, t) => n + t.x, 0) / targets.length), cz = Math.round(targets.reduce((n, t) => n + t.z, 0) / targets.length);
    let best: { x: number; z: number } | null = null, bestD = Infinity;
    for (let dx = -radius; dx <= radius; dx++) for (let dz = -radius; dz <= radius; dz++) {
        // Nearest by steps, then straight across: a tie goes to the tile with the smaller sum of both gaps.
        const x = cx + dx, z = cz + dz, level = wildernessLevel(z), d = Math.max(Math.abs(dx), Math.abs(dz)) + (Math.abs(dx) + Math.abs(dz)) / 1000;
        if (level < 1 || level > maxWild || d >= bestD || !multi(x, z)) continue;
        best = { x, z }; bestD = d;
    }
    return best;
}

// Where a march into a multi-way post enters multi-way: the tile of the multi-way area that is connected to the post (the
// tiles of `multi` that a walk from `to` reaches without leaving them) and nearest `from`. Null when `from` is multi-way
// already or the area has no tile within `radius`. A tile of another multi-way area is no entry: the east zone at
// (3136, 3537) is nearer the Edgeville bank than the post's area (x 3008 to 3071, z 3600 to 3711), and a march that went
// there walked about 170 tiles over single-way ground past the gang's lane (live run 3: one member alone at (3107, 3574)).
export function multiEntry(from: { x: number; z: number }, to: { x: number; z: number }, radius = 150, multi: (x: number, z: number) => boolean = isMulti): { x: number; z: number } | null {
    const fx = Math.round(from.x), fz = Math.round(from.z), tx = Math.round(to.x), tz = Math.round(to.z);
    if (multi(fx, fz) || !multi(tx, tz)) return null;
    const side = 2 * radius + 1, seen = new Uint8Array(side * side), at = (x: number, z: number) => (x - tx + radius) * side + (z - tz + radius);
    const queue: number[] = [tx, tz];
    seen[at(tx, tz)] = 1;
    let best: { x: number; z: number } | null = null, bestD = Infinity;
    for (let i = 0; i < queue.length; i += 2) {
        const x = queue[i]!, z = queue[i + 1]!;
        // Nearest by steps, then the shorter walk across (a tie on steps alone ran along the area's edge).
        const d = Math.max(Math.abs(x - fx), Math.abs(z - fz)) + (Math.abs(x - fx) + Math.abs(z - fz)) / 1000;
        if (d < bestD && wildernessLevel(z) > 0) { best = { x, z }; bestD = d; }
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            const nx = x + dx, nz = z + dz;
            if (Math.abs(nx - tx) > radius || Math.abs(nz - tz) > radius || seen[at(nx, nz)] || !multi(nx, nz)) continue;
            seen[at(nx, nz)] = 1; queue.push(nx, nz);
        }
    }
    return best;
}

// The steps of a march from `from` to a multi-way `to`: from outside the Wilderness it goes along the edge to the x of the
// entry first (the last tile with Wilderness level 0), so the single-way ground north of it is crossed straight to the area
// and not on a diagonal past the gang's lane.
export function marchLegs(from: { x: number; z: number }, to: { x: number; z: number }, multi: (x: number, z: number) => boolean = isMulti): { x: number; z: number }[] {
    const entry = multi(Math.round(to.x), Math.round(to.z)) ? multiEntry(from, to, 150, multi) : null;
    if (!entry) return [{ ...to }];
    const edge = wildernessLevel(Math.round(from.z)) === 0 && wildernessLevel(entry.z) > 0 ? { x: entry.x, z: 3519 } : null;
    return [...(edge ? [edge] : []), entry, { ...to }];
}
export function marchPlan(from: { x: number; z: number }, to: { x: number; z: number }, step: number, multi: (x: number, z: number) => boolean = isMulti): { x: number; z: number }[] {
    const route: { x: number; z: number }[] = [];
    let at = from;
    for (const leg of marchLegs(from, to, multi)) {
        // Mainland legs to or below the Wilderness ditch use full RS pathfinding instead of straight-line stepping through obstacles.
        if (wildernessLevel(leg.z) === 0) route.push({ ...leg });
        else if (at.z < 3519 && Math.max(Math.abs(leg.x - at.x), Math.abs(leg.z - at.z)) > 40) {
            const edge = { x: Math.max(3040, Math.min(3260, leg.x)), z: 3519 };
            route.push(edge, ...marchRoute(edge, leg, step));
        } else {
            route.push(...marchRoute(at, leg, step));
        }
        at = leg;
    }
    return route;
}

/** Averages positions of active squad members (optionally preferring members already in the Wilderness). */
export function activeCentroid(
    members: readonly { name: string; at?: { x: number; z: number } }[],
    exempt: ReadonlySet<string>,
    preferWilderness = false,
): { x: number; z: number } | null {
    const active = members.filter(m => !exempt.has(m.name) && !!m.at);
    if (!active.length) return null;
    const wild = preferWilderness ? active.filter(m => wildernessLevel(m.at!.z) > 0) : [];
    const pool = wild.length ? wild : active;
    return {
        x: pool.reduce((sum, m) => sum + m.at!.x, 0) / pool.length,
        z: pool.reduce((sum, m) => sum + m.at!.z, 0) / pool.length,
    };
}

/** Prevents FOLLOW=1 from replanning before initial rally completes or thrashing mid-march on minor target shifts. */
export function shouldFollowReplan(o: {
    rallied: boolean;
    routePending: boolean;
    currentAim: { x: number; z: number };
    nextTile: { x: number; z: number };
    tick: number;
    lastReplanTick: number;
}): boolean {
    if (!o.rallied) return false;
    const shift = Math.max(Math.abs(o.currentAim.x - o.nextTile.x), Math.abs(o.currentAim.z - o.nextTile.z));
    const minShift = o.routePending ? 12 : 5;
    const cooldown = o.routePending ? 30 : 15;
    return shift >= minShift && (o.lastReplanTick < 0 || o.tick - o.lastReplanTick >= cooldown);
}

// Whether the march may take its next step: every member is within 4 tiles of the step, or is exempt: a dropped member, one on a
// later bank trip, and one whose hold has ended (it stays at the bank or in Lumbridge and the march would wait for it at every step).
export function marchClose(members: readonly { name: string; at?: { x: number; z: number } }[], post: { x: number; z: number }, exempt: ReadonlySet<string>): boolean {
    return members.every(m => !m.at || exempt.has(m.name) || Math.max(Math.abs(m.at.x - post.x), Math.abs(m.at.z - post.z)) <= 4);
}

// The steps of a march from `from` to `to`: a tile each `step` tiles on the straight line, `to` last.
export function marchRoute(from: { x: number; z: number }, to: { x: number; z: number }, step: number): { x: number; z: number }[] {
    const span = Math.max(Math.abs(to.x - from.x), Math.abs(to.z - from.z)), n = Math.max(1, Math.ceil(span / Math.max(1, step)));
    return Array.from({ length: n }, (_, i) => i === n - 1 ? { ...to } : { x: Math.round(from.x + (to.x - from.x) * (i + 1) / n), z: Math.round(from.z + (to.z - from.z) * (i + 1) / n) });
}

// The bank of a squad account at x: Varrock West east of x 3136, where the east multi-way zone runs from the ditch
// north of Varrock to x 3327, so the walk between it and the bank keeps to multi-way tiles; Edgeville west of it.
export const VARROCK_WEST_BANK = { x: 3185, z: 3436 };
export const bankNear = (x: number) => (x >= 3136 ? VARROCK_WEST_BANK : EDGEVILLE_BANK);

// Work can stop locally even when a broken transport never confirms its end. Logout keeps the raw session.
const workSessions = new WeakMap<Session, { session: Session; cancel(reason: string): void }>();
export function squadWorkSession(raw: Session): Session {
    let work = workSessions.get(raw);
    if (!work) {
        let cancel!: (end: { reason: string }) => void;
        const stopped = new Promise<{ reason: string }>(resolve => { cancel = resolve; });
        work = { session: { ...raw, ended: Promise.race([raw.ended, stopped]) }, cancel: reason => cancel({ reason }) };
        workSessions.set(raw, work);
    }
    return work.session;
}
const cancelSquadWork = (raw: Session, reason: string) => { squadWorkSession(raw); workSessions.get(raw)!.cancel(reason); };

export async function stopSquadSession(raw: Session, reason: string, halt: (reason: string) => void, closeMs = 1000, ended?: (raw: Session, reason: string) => unknown): Promise<void> {
    if (reason === 'died') return;
    // A member with no progress for the stall limit (no xp, items, dialog or journey: one whose bank trip failed stands
    // idle at the bank) ends its own session only. The others go on. The session is closed with a stop already asked
    // for, so openBot reports no session end (packages/core/src/bot.ts watchUnexpectedEnd): `ended` records the member
    // as dropped, and its rescue (at once, `startRescue`) takes it out of the Wilderness. Live: one idle member halted a squad of
    // four that was killing.
    if (/^no progress:/.test(reason)) {
        cancelSquadWork(raw, reason);
        await closeWithin([raw], closeMs);
        await ended?.(raw, reason);
        return;
    }
    halt(reason);
    if (/^tick stream stalled:/.test(reason)) {
        cancelSquadWork(raw, reason);
        await closeWithin([raw], closeMs);
    }
}
// The stop handlers of a squad: a member whose session ends with no logout of ours (a dropped connection, or a stall
// that ends its own session) goes into `dropped`, and its rescue (`onDrop`) takes it out of the Wilderness at once.
export function squadStopHandlers(halt: (detail: string) => void, dropped: Map<string, string>, log: (line: string) => void = line => console.log(line), onDrop: (name: string) => void = () => {}) {
    const onSessionEnd = async (s: Session, detail: string) => { if (!dropped.has(s.name)) { dropped.set(s.name, detail); log(`[${s.name}] SQUAD session ended: ${detail}`); onDrop(s.name); } };
    const onStop = (s: Session, reason: string) => stopSquadSession(s, reason, halt, 1000, onSessionEnd);
    return { onStop, onSessionEnd };
}
// A kill line of the fight loop, not its proof lines (`PK kill receipt ...`, `PK kill feed ...`).
export const isKillLine = (line: string) => /PK kill (?!receipt |feed )\S+ after \d+ ticks/.test(line);
export const killLineVictim = (line: string): string | null => /PK kill (?!receipt |feed )(\S+) after \d+ ticks/.exec(line)?.[1] ?? null;
export const squadPaused = (name: string, exists?: (path: string) => boolean) => isStopFilePresent(name, ['.practice/stop-pk-squad'], exists);

// Connected members share one monotonic coordination clock after a member disconnects.
export function watchSquadTicks(squad: readonly Session[], dropped: (name: string) => boolean, onTick: (tick: number) => void): () => void {
    let last = -1;
    const off = squad.map(s => s.onTick(() => {
        if (dropped(s.name)) return;
        const tick = s.tick();
        if (tick <= last) return;
        last = tick;
        onTick(tick);
    }));
    return () => { for (const stop of off) stop(); };
}
// Best teleport escape below Wilderness 20: Camelot Teleport (1174), else Varrock Teleport (1164), counting worn staves.
export function squadEscapeSpell(z: number, carried: readonly { id: number; count: number }[], wornIds: readonly number[], magic: number): number | null {
    if (wildernessLevel(z) > 20) return null;
    for (const spell of [1174, 1164]) if (escapeCastable(spell, carried, wornIds, magic)) return spell;
    return null;
}

// Whether an idle member keeps its prayers on: a target of the squad within 12 tiles, or Hitpoints lost in the last 10 ticks, and only while
// its Prayer points are above the start floor of scripts/squad-ready.ts (70 percent of the base level): under it the prayers go off so that
// a gang member that stands near and cannot be attacked does not drain them to nothing (a live run: the points ran out at about tick 730).
export const KEEP_PRAYER_RANGE = 12, KEEP_PRAYER_TICKS = 10, KEEP_PRAYER_FLOOR = 0.7;
export function keepPrayer(o: { view: readonly { name: string; distance: number }[]; targets: ReadonlySet<string>; now: number; damagedAt: number; points?: number; base?: number }): boolean {
    if (o.points !== undefined && o.base !== undefined && o.points <= Math.ceil(o.base * KEEP_PRAYER_FLOOR)) return false;
    return o.now - o.damagedAt <= KEEP_PRAYER_TICKS || o.view.some(q => o.targets.has(q.name.toLowerCase()) && q.distance <= KEEP_PRAYER_RANGE);
}

// The prayers that an idle member turns off: each active prayer, but not Protect Item while the survival helper keeps it on
// (`keepItem`: skulled and `protectItem` not off). Without that exception the two senders toggle it in turn, and Protect Item is
// off in about 3 ticks of 10 between fights (research/pvp-fight-loop.md finding 86). Its drain is 2, an overhead prayer's 12 (prayers.enum).
export function idlePrayersOff(active: readonly boolean[], keepItem: boolean): number[] {
    return active.flatMap((on, i) => (on && !(keepItem && i === PRAYER.item) ? [i] : []));
}

// The memory gate of a live squad start: the fleet's floor, one GiB for the squad process and a tenth of a GiB for each squad bot.
// All squad bots share one process: the team process of extra:team-10v12-gang-stack-rune-x1 held 22 bots at a peak of 682 MB
// private and 414 MB working set (a one-bot worker holds 523 MB private), about 30 MB a bot past the first.
export const SQUAD_PROCESS_GB = 1;
export const SQUAD_BOT_GB = 0.1;
export function squadMemoryGate(freeGB: number, bots: number, floorGB: number = FREE_FLOOR_GB): { ok: boolean; needGB: number } {
    const needGB = Math.round((floorGB + SQUAD_PROCESS_GB + SQUAD_BOT_GB * bots) * 10) / 10;
    return { ok: freeGB >= needGB, needGB };
}

// The pull (hold): the distance to the march's goal within which an attacked account on single-way ground walks on into multi-way,
// and the ticks that a stretch of it may take.
export const PULL_RANGE = 100, PULL_MAX_TICKS = 60;
export const pullDistance = (p: { worldX: number; worldZ: number }, aim: { x: number; z: number }) => Math.max(Math.abs(p.worldX - aim.x), Math.abs(p.worldZ - aim.z));
export const pullTicks = (distance: number) => Math.min(PULL_MAX_TICKS, 20 + Math.ceil(distance / 2));

// Keeps a squad member alive in Wilderness outside `fightPlayer` (retreat, bank return, pickup, pulling, idle walks)
// by keeping protect overhead prayers and food/karambwan healing active every tick.
export function createWildSurvival(
    s: Session,
    opts: {
        protect?: () => CombatStyle | null;
        eatBelow?: number;
        comboBelow?: number;
        useDirect?: boolean;
        protectItem?: () => boolean;
        canEat?: () => boolean;
    } = {},
): { step: (now: number) => boolean; prayStep: (now: number) => boolean; protectNow: (style: CombatStyle, now: number) => boolean; tryEat: (now: number) => boolean; foodWait: (now: number) => number; didEat: (now: number) => boolean; holdGuard: () => void; release: () => void } {
    // One publication can hold several hits (combat-event-cursor.ts).
    const seenEvents = combatEventCursor();
    let foodReady = -10, karamReady = -10, prayAt = -10, itemAt = -10, hitStyle: CombatStyle | null = null, hitAt = -100, ateAt = -10;
    // The helper and the session's prayer guard both send prayer inputs. A flick of the guard with three prayers on
    // turns the last ones on in its second tick; the helper sees one of them off in that tick and turns it on too, and
    // the two toggles leave it off (packages/workers/test/pvp-survival-prayer.test.ts). From the helper's first prayer
    // input (`holdGuard`, also for the caller's own prayer inputs) the guard sends none (prayer-guard/hold.ts). Before
    // it, the guard keeps its own protection. The caller ends the hold with `release`.
    let guardHold: { release(): void } | null = null;
    const holdGuard = () => { guardHold ??= holdSessionPrayer(s.sdk); };
    const wildMe = () => {
        const st = s.sdk.getState(), me = st?.player;
        return st && me && !me.isDead && me.hp > 0 && wildernessLevel(me.worldZ) > 0 ? { st, me } : null;
    };
    const sendEat = (slot: number, opIndex: number) => {
        if (opts.useDirect && typeof s.direct === 'function') void s.direct({ type: 'useInventoryItem', slot, optionIndex: opIndex, reason: 'SDK' });
        else if (typeof s.sdk.sendUseItem === 'function') void s.sdk.sendUseItem(slot, opIndex);
    };
    const comboThreshold = (maxHp: number) => opts.comboBelow ?? Math.min(55, maxHp);
    const tryEat = (now: number): boolean => {
        const cur = wildMe();
        if (!cur || now < foodReady) return false;
        const { me } = cur;
        const inv = s.sdk.getInventory?.() ?? [];
        const food = bestFood(inv);
        const op = food?.optionsWithIndex?.find(x => /^eat$/i.test(x.text));
        if (!food || !op) return false;
        sendEat(food.slot, op.opIndex);
        ateAt = now;
        foodReady = now + 3;
        if (food.id === ITEMS.karambwan) karamReady = now + 3;
        else if (me.hp <= comboThreshold(me.maxHp) && now >= karamReady) {
            const karam = inv.find(i => i.id === ITEMS.karambwan && i.optionsWithIndex?.some(x => /^eat$/i.test(x.text)));
            const kOp = karam?.optionsWithIndex?.find(x => /^eat$/i.test(x.text));
            if (karam && kOp) {
                sendEat(karam.slot, kOp.opIndex);
                karamReady = now + 3;
            }
        }
        return true;
    };
    // The protect prayer input of the helper and of its caller (the squad's hold loop). The two run in the same tick and
    // read the same prayers, so if each turned the prayer on, the second toggle would turn it off again. One input at
    // most each 3 ticks, from either of them.
    const protectNow = (style: CombatStyle, now: number): boolean => {
        if (now - prayAt < 3) return false;
        holdGuard();
        holdProtect(s, style, 0);
        prayAt = now;
        return true;
    };
    const prayStep = (now: number): boolean => {
        const cur = wildMe();
        if (!cur) return false;
        const { st } = cur;
        let acted = false;
        for (const e of seenEvents.next(st.combatEvents)) {
            if (isOwnDamage(e) && e.sourceType === 'other_player') {
                hitAt = now;
                const players = (s.client as { players?: ({ primaryAnim?: number } | null)[] } | undefined)?.players;
                const inferred = e.sourceIndex >= 0 ? attackStyleOfAnim(players?.[e.sourceIndex]?.primaryAnim ?? -1) : null;
                if (inferred) hitStyle = inferred;
            }
        }
        const prayers = st.prayers;
        if (prayers && prayers.prayerPoints > 0 && !gloryChoiceOpen(st)) {
            const style = opts.protect?.() ?? (now - hitAt <= 8 ? hitStyle : null);
            if (style && protectNow(style, now)) acted = true;
            const active = prayers.activePrayers ?? [];
            if (opts.protectItem?.() && (s.sdk.getSkill?.('Prayer')?.baseLevel ?? 1) >= 25 && !active[PRAYER.item] && now - itemAt >= 3 && typeof s.sdk.sendTogglePrayer === 'function') {
                holdGuard();
                void s.sdk.sendTogglePrayer(PRAYER.item);
                itemAt = now;
                acted = true;
            }
        }
        return acted;
    };
    return {
        tryEat,
        prayStep,
        protectNow,
        holdGuard,
        release: () => { guardHold?.release(); guardHold = null; },
        foodWait: (now: number) => Math.max(0, foodReady - now),
        didEat: (now: number) => ateAt === now,
        step: (now: number) => {
            const cur = wildMe();
            if (!cur) return false;
            let acted = prayStep(now);
            if (opts.canEat && !opts.canEat()) return acted;
            const eatAt = opts.eatBelow ?? Math.max(65, cur.me.maxHp - 24);
            if (cur.me.hp <= eatAt && tryEat(now)) acted = true;
            return acted;
        },
    };
}

// A teleport windup keeps every hit that lands in it. The engine runs no queued script of a delayed player (Player.ts
// processQueue, canAccess), and on the arrival tick the script jumps before the queues run (World.ts processPlayers). So the
// hits of the windup all land together on the arrival tile, and a hit still in flight lands on the next ticks
// (research/gang-clones.md, "The windup keeps its hits").
//
// A pile of 4 or more can put a full volley in the windup. In 64 seeds of extra:attack-team5-pile-six-x1, no escape with 4 or
// more enemies that began at 55 HP or more died, and 7 of the 35 that began under 55 HP died. An eat before the cast moved
// the cast into the next volley and lost (4 deaths of ours against 1 and 2 on master). So the member leaves while one
// more volley of the size it just took leaves it at WINDUP_SAFE of its maximum or more.
export const WINDUP_SAFE = 0.55;
// The ticks of HP history for the size of a volley: the largest loss of HP from one tick to the next in them.
export const VOLLEY_TICKS = 8;
export function volleyOf(drops: readonly { tick: number; hp: number }[], now: number): number {
    return drops.reduce((n, d) => (now - d.tick <= VOLLEY_TICKS ? Math.max(n, d.hp) : n), 0);
}
// Under this floor an escaped account eats as it arrives, before anything else: 10 HP for each attacker in reach when the
// escape began, at most half the maximum.
export const WINDUP_HP_PER_ATTACKER = 10;
export function windupFloor(attackers: number, maxHp: number): number {
    return Math.min(Math.floor(maxHp / 2), WINDUP_HP_PER_ATTACKER * Math.max(1, attackers));
}

// The walk back of a bank trip meets a pile: on a multi-way tile, 3 or more enemies in reach and at least WALK_BACK_PILE times
// as many as this member and its allies in reach. The member then leaves at once, at the HP it walked in with. With the fight
// rule alone (squadFallbackPlan) a member with 1 ally in reach stays until 77 HP, and one volley of the pile took it from 80 to
// 64, under the safe HP for the windup (research/gang-clones.md, "The walk back").
export const WALK_BACK_PILE = 2;
export function walkBackPile(o: { inMulti: boolean; enemyCount: number; allyCount: number }): boolean {
    return o.inMulti && o.enemyCount >= 3 && o.enemyCount >= WALK_BACK_PILE * (o.allyCount + 1);
}

// A death of a squad member: hitpoints at zero (`isDead`, before the respawn), a new life, or the tile of the Lumbridge respawn.
// Without `isDead` a death in a teleport windup shows only after the respawn, and the member starts a bank trip while it is dead.
export function squadDied(q: { isDead?: boolean; lifeId?: number; worldX: number; worldZ: number }, life0: number | undefined): boolean {
    return q.isDead === true || (life0 !== undefined && q.lifeId !== life0) || Math.max(Math.abs(q.worldX - 3222), Math.abs(q.worldZ - 3218)) <= 40;
}

// Cures lingering poison and eats above fatal poison ticks once safe out of the Wilderness.
export async function curePoisonAndEat(s: Session, stop: () => boolean = () => false, always = false): Promise<void> {
    const me = () => s.sdk.getState()?.player;
    const p0 = me();
    if (!p0 || wildernessLevel(p0.worldZ) > 0) return;
    const poisoned = carriedPoison(s.client, s.tick()) || poisonSplat(s.client) > 0;
    const hpLow = p0.hp <= Math.min(20, p0.maxHp - 30);
    if (!always && !poisoned && !hpLow) return;
    const inv0 = s.sdk.getInventory?.() ?? [];
    const anti = inv0.find(i => (ITEMS.antipoison as readonly number[]).includes(i.id));
    const antiOp = anti?.optionsWithIndex?.find(x => /^drink$/i.test(x.text));
    if (anti && antiOp && (poisoned || always) && !stop()) {
        if (typeof s.direct === 'function') await s.direct({ type: 'useInventoryItem', slot: anti.slot, optionIndex: antiOp.opIndex, reason: 'SDK' });
        else if (typeof s.sdk.sendUseItem === 'function') await s.sdk.sendUseItem(anti.slot, antiOp.opIndex);
        await nextTick(s);
    }
    const eatUntil = always ? p0.maxHp - 15 : Math.min(p0.maxHp - 15, 72);
    for (let i = 0; i < 6 && !stop(); i++) {
        const q = me();
        if (!q || q.hp >= eatUntil) break;
        const invBefore = s.sdk.getInventory?.() ?? [];
        const food = bestFood(invBefore);
        const op = food?.optionsWithIndex?.find(x => /^eat$/i.test(x.text));
        if (!food || !op) break;
        if (typeof s.direct === 'function') await s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: op.opIndex, reason: 'SDK' });
        else if (typeof s.sdk.sendUseItem === 'function') await s.sdk.sendUseItem(food.slot, op.opIndex);
        for (let t = 0; t < 3 && !stop(); t++) if (!await nextTick(s)) break;
        const qAfter = me();
        const invAfter = s.sdk.getInventory?.() ?? [];
        if (qAfter && qAfter.hp <= q.hp && invAfter.length >= invBefore.length && invAfter.find(x => x.slot === food.slot)?.id === food.id) break;
    }
}

// Turning auto-retaliate off stops server-side [queue,pvp_retaliate] from walking an escaped or finished
// member back out of Edgeville bank into the Wilderness when hit during teleport windup.
export async function disableAutoRetaliate(s: Session): Promise<void> {
    const state = s.sdk.getState?.() as { autoRetaliateEnabled?: boolean } | undefined;
    if (!state || state.autoRetaliateEnabled !== true || typeof s.direct !== 'function') return;
    await s.direct({ type: 'clickComponent', componentId: RETALIATE_OFF, reason: 'squad auto-retaliate off' });
    for (let t = 0; t < 3 && (s.sdk.getState?.() as { autoRetaliateEnabled?: boolean } | undefined)?.autoRetaliateEnabled === true; t++) {
        if (!await nextTick(s)) break;
    }
}

async function clickEdgevilleOption(s: Session): Promise<boolean> {
    const dlg = s.sdk.getState()?.dialog as { isOpen?: boolean; isWaiting?: boolean; pageId?: string; options?: { text: string; index?: number; componentId?: number }[] } | undefined;
    if (!dlg?.isOpen || dlg.isWaiting) return false;
    const edgeOpt = Array.isArray(dlg.options) ? dlg.options.find(op => /^Edgeville/i.test(op.text)) : undefined;
    if (Array.isArray(dlg.options) && !edgeOpt) return false;
    if (typeof s.direct === 'function' && edgeOpt?.index !== undefined && edgeOpt.componentId !== undefined && dlg.pageId) {
        const res = await s.direct({
            type: 'clickDialogOption',
            optionIndex: edgeOpt.index,
            guard: { pageId: dlg.pageId, componentId: edgeOpt.componentId },
            reason: 'SDK',
        }) as { success?: boolean } | undefined;
        return res?.success !== false;
    }
    if (typeof s.sdk.clickDialogByText !== 'function') return false;
    const res = await s.sdk.clickDialogByText(/^Edgeville/i) as { success?: boolean } | undefined;
    return res?.success !== false;
}

/** Teleports a safe-zone (Wilderness 0) member back to Edgeville when stranded far from Edgeville bank (e.g. post-Camelot) while preserving >=1 emergency charge. */
export async function safeGloryEdgeville(
    s: Session,
    targetBank: { x: number; z: number },
    stop: () => boolean = () => false,
    log: (line: string) => void = () => {},
): Promise<boolean> {
    const me = () => s.sdk.getState()?.player;
    const p0 = me();
    if (!p0 || wildernessLevel(p0.worldZ) > 0 || targetBank.x !== EDGEVILLE_BANK.x) return false;
    if (Math.max(Math.abs(p0.worldX - targetBank.x), Math.abs(p0.worldZ - targetBank.z)) <= 80) return false;
    const inv0 = s.sdk.getInventory?.() ?? [];
    const eq0 = (typeof s.sdk.getEquipment === 'function' ? s.sdk.getEquipment() : s.sdk.getState()?.equipment) ?? [];
    const allGloryCount = [...inv0, ...eq0].filter(i => (ITEMS.glory as readonly number[]).includes(i.id)).length;
    // Keep at least 1 emergency Wilderness-30 charge in hand unless multiple Glories are carried.
    const usable = allGloryCount > 1 ? ITEMS.glory : ITEMS.glory.slice(0, 3);
    const invGlory = inv0.find(i => (usable as readonly number[]).includes(i.id));
    const wornGlory = eq0.find(e => (usable as readonly number[]).includes(e.id));
    if (!invGlory && !wornGlory) return false;
    if (!invGlory && wornGlory && inv0.length >= 28) {
        const food = bestFood(inv0), eatOp = food?.optionsWithIndex?.find(x => /^eat$/i.test(x.text));
        if (!food || !eatOp) return false;
        await s.sdk.sendUseItem(food.slot, eatOp.opIndex);
        if (!await nextTick(s)) return false;
    }
    if (stop()) return false;
    const eqNow = (typeof s.sdk.getEquipment === 'function' ? s.sdk.getEquipment() : s.sdk.getState()?.equipment) ?? [];
    let rubItem = (s.sdk.getInventory?.() ?? []).find(i => (usable as readonly number[]).includes(i.id));
    if (!rubItem) {
        const neck = eqNow.find(e => (usable as readonly number[]).includes(e.id));
        if (!neck || (s.sdk.getInventory?.() ?? []).length >= 28) return false;
        if (typeof s.sdk.sendUseEquipmentItem === 'function') await s.sdk.sendUseEquipmentItem(neck.slot, 1);
        else return false;
        if (!await nextTick(s) || stop()) return false;
        rubItem = (s.sdk.getInventory?.() ?? []).find(i => (usable as readonly number[]).includes(i.id));
    }
    const rubOp = rubItem?.optionsWithIndex?.find(x => /^Rub$/i.test(x.text));
    if (!rubItem || !rubOp) return false;
    log('safe-zone Glory shortcut to Edgeville');
    await s.sdk.sendUseItem(rubItem.slot, rubOp.opIndex);
    for (let t = 0; t < 3 && !stop(); t++) {
        if (await clickEdgevilleOption(s)) {
            for (let w = 0; w < 5 && !stop(); w++) {
                if (!await nextTick(s)) return false;
                const cur = me();
                if (cur && Math.max(Math.abs(cur.worldX - targetBank.x), Math.abs(cur.worldZ - targetBank.z)) <= 80) return true;
            }
            return true;
        }
        if (!await nextTick(s)) break;
    }
    return false;
}

export const lastCombatEventTick = (events: readonly { type?: string; targetType?: string; tick?: number }[] | undefined): number => {
    let maxTick = -1;
    for (const e of events ?? []) {
        if ((isOwnDamage(e) || e.type === 'damage_dealt') && typeof e.tick === 'number' && e.tick > maxTick) maxTick = e.tick;
    }
    return maxTick;
};

// Clears residual Wilderness combat/Scorpion auto-retaliate and 16-tick logout lock on bench sessions after metrics settle.
export async function settleBenchLogout(sessions: readonly Session[]): Promise<void> {
    const tickOf = (s: Session) => typeof s.tick === 'function' ? s.tick() : 0;
    const active = sessions.filter(s => {
        const st = s.sdk?.getState?.();
        if (!st?.inGame || !st.player || st.player.isDead) return false;
        if (wildernessLevel(st.player.worldZ) > 0 || st.player.combat?.inCombat) return true;
        const hitAt = lastCombatEventTick(st.combatEvents);
        return hitAt >= 0 && tickOf(s) - hitAt < 17;
    });
    if (!active.length) return;
    await Promise.all(active.map(async s => {
        await disableAutoRetaliate(s);
        const hasClient = !!(s as { client?: unknown }).client;
        let castAt = -10, castAttempts = 0, walkedAt = -10, lastZ: number | undefined, stalled = 0;
        let usedPathWalk = false, combatSeenAt = -1, wildExitedAt = -1;
        const settled = (st: ReturnType<Session['sdk']['getState']>) => {
            const p = st?.player;
            if (!p || p.isDead) return true;
            const now = tickOf(s);
            if (p.combat?.inCombat) { combatSeenAt = Math.max(combatSeenAt, now); return false; }
            if (wildernessLevel(p.worldZ) > 0) return false;
            if (hasClient && wildExitedAt < 0) wildExitedAt = now;
            const hitAt = Math.max(lastCombatEventTick(st.combatEvents), combatSeenAt);
            if (hitAt >= 0 && now - hitAt < 17) return false;
            // On live engine sessions, 0-damage hits / retaliate can set preventLogoutUntil without a nonzero combatEvent; allow 17 ticks post-exit (~0.01s lockstep).
            if (hasClient && wildExitedAt >= 0 && now - wildExitedAt < 17) return false;
            return true;
        };
        for (let t = 0; t < 150; t++) {
            const st = s.sdk?.getState?.();
            if (settled(st)) break;
            const p = st!.player!;
            if (wildernessLevel(p.worldZ) > 0) {
                if (p.combat?.inCombat) combatSeenAt = Math.max(combatSeenAt, tickOf(s));
                const wornIds = (typeof s.sdk.getEquipment === 'function' ? s.sdk.getEquipment() : st?.equipment ?? []).map(e => e.id);
                const magic = st?.skills?.find(k => k.name === 'Magic')?.level ?? 1;
                const spell = castAttempts < 2 ? squadEscapeSpell(p.worldZ, st?.inventory ?? [], wornIds, magic) : null;
                if (spell !== null && typeof s.direct === 'function') {
                    if (t - castAt >= 6) {
                        castAt = t;
                        castAttempts++;
                        await s.direct({ type: 'clickComponent', componentId: spell, reason: 'bench settle' });
                    }
                } else if (!usedPathWalk && hasClient && typeof s.bot?.walkTo === 'function') {
                    usedPathWalk = true;
                    const walker = await sessionWalker(s);
                    await walkPath(walker, [{ ...EDGEVILLE_BANK, tol: 4 }], { maxTicks: 140, idleMs: 9000, stop: () => {
                        const q = s.sdk?.getState?.()?.player;
                        return !q || q.isDead || wildernessLevel(q.worldZ) === 0;
                    } });
                    if (wildernessLevel(s.sdk?.getState?.()?.player?.worldZ ?? 0) === 0) wildExitedAt = tickOf(s);
                } else if (typeof s.sdk.sendWalk === 'function') {
                    stalled = lastZ === p.worldZ ? stalled + 1 : 0;
                    lastZ = p.worldZ;
                    if (t === 0 || stalled >= 3 || t - walkedAt >= 8) {
                        walkedAt = t;
                        const walkX = stalled >= 3 ? p.worldX + Math.sign(3085 - p.worldX) * 3 : p.worldX;
                        stalled = 0;
                        void s.sdk.sendWalk(walkX, 3519, true);
                    }
                }
            }
            if (settled(s.sdk?.getState?.())) break;
            if (!await nextTick(s)) break;
        }
    }));
}

// `attackers` is the number of players that can hit the account now, for the windup floor (windupFloor). Unset: 1.
export type RescueOptions = { protect?: () => CombatStyle | null; protectItem?: () => boolean; attackers?: () => number };

// A dropped account logged in again: settle on fresh login, cast an available escape teleport or rub a glory (wild <= 30)
// immediately, else eat and walk to the nearer bank (bankNear) while protecting prayer and healing every tick.
export async function rescue(
    s: Session,
    log: (l: string) => void,
    stopped: () => boolean = () => false,
    settleStart = true,
    opts: RescueOptions = {},
): Promise<Session | null> {
    // The survival helper's hold of the prayer guard ends with the rescue, on each of its returns.
    const helpers: { release(): void }[] = [];
    try { return await rescueRun(s, log, stopped, settleStart, opts, helpers); }
    finally { for (const h of helpers) h.release(); }
}

async function rescueRun(
    s: Session,
    log: (l: string) => void,
    stopped: () => boolean,
    settleStart: boolean,
    opts: RescueOptions,
    helpers: { release(): void }[],
): Promise<Session | null> {
    const me = () => s.sdk.getState()?.player;
    const tick = async () => !stopped() && await nextTick(s) && !stopped();
    for (let i = 0; i < 3 && (settleStart || !me()); i++) if (!await tick()) return null;
    const start = me();
    if (!start) return null;
    log(`[${s.name}] SQUAD rescue at ${start.worldX},${start.worldZ} wild ${wildernessLevel(start.worldZ)} hp ${start.hp}`);
    // The largest windup floor of the escape: under it the account eats as it arrives, before anything else.
    let arrivalFloor = 0;
    if (wildernessLevel(start.worldZ) > 0) {
        arrivalFloor = windupFloor(opts.attackers?.() ?? 1, start.maxHp);
        let suppressEat = false;
        const survival = createWildSurvival(s, {
            protect: opts.protect,
            protectItem: opts.protectItem,
            eatBelow: Math.max(90, start.maxHp - 7),
            comboBelow: Math.max(76, start.maxHp - 18),
            useDirect: true,
            canEat: () => !s.sdk.getState()?.dialog?.isOpen && (!suppressEat || (me()?.hp ?? start.maxHp) <= 52),
        });
        helpers.push(survival);
        const since = s.tick(), teleBlocked = () => teleportRefused(s.sdk.getState()?.gameMessages, since);
        const hasChargedGlory = () => {
            if (teleBlocked()) return false;
            const st = s.sdk.getState(), inv = s.sdk.getInventory?.() ?? [], eq = (typeof s.sdk.getEquipment === 'function' ? s.sdk.getEquipment() : st?.equipment) ?? [];
            return [...inv, ...eq].some(i => (ITEMS.glory as readonly number[]).includes(i.id));
        };
        const useItemAction = async (slot: number, opIndex: number) => {
            if (typeof s.direct === 'function') await s.direct({ type: 'useInventoryItem', slot, optionIndex: opIndex, reason: 'SDK' });
            else if (typeof s.sdk.sendUseItem === 'function') await s.sdk.sendUseItem(slot, opIndex);
        };
        const clickEdgeville = () => clickEdgevilleOption(s);
        const st = s.sdk.getState(), magic = st?.skills?.find(k => k.name === 'Magic')?.level ?? 1;
        const wornIds = ((typeof s.sdk.getEquipment === 'function' ? s.sdk.getEquipment() : st?.equipment) ?? []).map(e => e.id);
        const escapeSpell = st ? squadEscapeSpell(start.worldZ, st.inventory ?? [], wornIds, magic) : null;
        // Toggle survival prayers immediately, eat normal food (skipping Karambwan p_delay(2)) + cast escapeSpell together,
        // and retry every tick until teleport windup starts (anim 714 or law spent) so leftover p_delay never stalls rescue.
        if (escapeSpell !== null) {
            const countLaws = (invList: readonly { id: number; count: number }[]) =>
                countById(invList, ITEMS.lawRune);
            let nextNormalEat = -10, castWindupUntil = -10, prevLaws = countLaws(st?.inventory ?? []);
            let eatCheckPending = false, preEatInv = 0, preEatHp = 0;
            for (let t = 0; t < 10 && wildernessLevel(me()?.worldZ ?? 0) > 0 && !teleBlocked(); t++) {
                if (stopped()) return null;
                const now = s.tick();
                survival.prayStep(now);
                const stCur = s.sdk.getState(), cur = stCur?.player;
                const invNow = s.sdk.getInventory?.() ?? stCur?.inventory ?? [];
                const eqNow = ((typeof s.sdk.getEquipment === 'function' ? s.sdk.getEquipment() : stCur?.equipment) ?? []).map(e => e.id);
                const curMagic = stCur?.skills?.find(k => k.name === 'Magic')?.level ?? magic;
                const curLaws = countLaws(invNow);
                if (eatCheckPending) {
                    if (invNow.length < preEatInv || (cur?.hp ?? 0) > preEatHp) nextNormalEat = Math.max(nextNormalEat, now + 2);
                    eatCheckPending = false;
                }
                if (curLaws < prevLaws || cur?.animId === 714) {
                    prevLaws = curLaws;
                    castWindupUntil = Math.max(castWindupUntil, now + 4);
                }
                if (now >= castWindupUntil) {
                    const curSpell = cur ? squadEscapeSpell(cur.worldZ, invNow, eqNow, curMagic) : escapeSpell;
                    if (curSpell === null) break;
                    const normalInv = invNow.filter(f => f.id !== ITEMS.karambwan);
                    const food = cur && cur.hp <= cur.maxHp - 8 && now >= nextNormalEat ? bestFood(normalInv) : undefined;
                    const op = food?.optionsWithIndex?.find(x => /^eat$/i.test(x.text));
                    let eatCall: Promise<unknown> | null = null;
                    if (food && op) {
                        preEatInv = invNow.length;
                        preEatHp = cur?.hp ?? 0;
                        eatCheckPending = true;
                        eatCall = useItemAction(food.slot, op.opIndex);
                    }
                    const cast = s.direct({ type: 'clickComponent', componentId: curSpell, reason: 'SDK' });
                    if (eatCall) await Promise.all([eatCall, cast]);
                    else await cast;
                    if (wildernessLevel(me()?.worldZ ?? 0) === 0 || stopped()) break;
                }
                if (!await tick()) return null;
            }
        }
        const tryGloryEscape = async (): Promise<boolean> => {
            const waitTeleport = async () => {
                suppressEat = true;
                try {
                    for (let d = 0; d < 4 && wildernessLevel(me()?.worldZ ?? 0) > 0; d++) {
                        survival.step(s.tick());
                        if (!await tick()) return false;
                    }
                } finally {
                    suppressEat = false;
                }
                return true;
            };
            const unequipGlory = async (slot: number) => {
                const hasClientUnequip = typeof (s.client as { clickEquipmentSlot?: unknown } | undefined)?.clickEquipmentSlot === 'function';
                if (hasClientUnequip && typeof s.direct === 'function') {
                    await s.direct({ type: 'useEquipmentItem', slot, optionIndex: 1, reason: 'SDK' });
                    return;
                }
                if (typeof s.sdk.sendUseEquipmentItem === 'function') await s.sdk.sendUseEquipmentItem(slot, 1);
            };
            // Pre-heal before locking into p_delay(3); while the Glory chat modal is open, server runScript
            // sets player.protect=true so OpHeld food eats are ignored unless walking closes the modal first.
            const clickOrHeal = async (): Promise<'teleported' | 'healed' | 'stopped' | 'none'> => {
                const dlg = s.sdk.getState()?.dialog as { isOpen?: boolean; isWaiting?: boolean } | undefined;
                const cur = me();
                if (dlg?.isOpen && !dlg.isWaiting && (cur?.hp ?? start.maxHp) <= 68 && bestFood(s.sdk.getInventory?.() ?? [])) {
                    const now = s.tick();
                    if (typeof s.sdk.sendWalk === 'function' && cur) {
                        void s.sdk.sendWalk(cur.worldX, Math.max(3519, cur.worldZ - 6), true);
                        if (!await tick()) return 'stopped';
                        survival.step(s.tick());
                        if (survival.foodWait(s.tick()) > 0 && !await tick()) return 'stopped';
                        return 'healed';
                    }
                    if (survival.tryEat(now) || survival.foodWait(now) > 0) {
                        if (!await tick()) return 'stopped';
                        return 'healed';
                    }
                }
                if (await clickEdgeville()) return (await waitTeleport()) ? 'teleported' : 'stopped';
                return 'none';
            };
            let consecutiveInterrupts = 0;
            for (let attempt = 0; attempt < 60 && wildernessLevel(me()?.worldZ ?? 0) > 0 && wildernessLevel(me()?.worldZ ?? 0) <= 30 && hasChargedGlory(); attempt++) {
                if (stopped()) return false;
                const top = await clickOrHeal();
                if (top === 'stopped') return false;
                if (top !== 'none') { consecutiveInterrupts = 0; continue; }
                const stNow = s.sdk.getState(), inv = s.sdk.getInventory?.() ?? [];
                const eq = (typeof s.sdk.getEquipment === 'function' ? s.sdk.getEquipment() : stNow?.equipment) ?? [];
                const curHp = me()?.hp ?? start.maxHp;
                const invGlory = inv.find(i => (ITEMS.glory as readonly number[]).includes(i.id));
                const rubOp = invGlory?.optionsWithIndex?.find(x => /^Rub$/i.test(x.text));
                if (invGlory && rubOp) {
                    // Eating runs synchronously via %eat_delay with no player.protect lock, so heal and rub in the same tick.
                    if (curHp <= 92) survival.step(s.tick());
                    if (!stopped()) await useItemAction(invGlory.slot, rubOp.opIndex);
                    // Dialog opens 1 tick later unless an enemy hit (.if_close) closed it on the rub tick; retry immediately instead of idling.
                    let opened = false;
                    for (let t = 0; t < 2 && wildernessLevel(me()?.worldZ ?? 0) > 0; t++) {
                        const res = await clickOrHeal();
                        if (res === 'stopped') return false;
                        if (res !== 'none') { opened = true; consecutiveInterrupts = 0; break; }
                        if (t === 0 && !await tick()) return false;
                    }
                    if (!opened && wildernessLevel(me()?.worldZ ?? 0) > 0) {
                        consecutiveInterrupts++;
                        if ((me()?.hp ?? start.maxHp) <= 92) survival.step(s.tick());
                        // Repeated .if_close hits mean melee/multi attackers are swinging every tick; step south 2 ticks
                        // toward single-way / Wild 0 while healing instead of standing frozen on the pile.
                        const cur = me();
                        if (consecutiveInterrupts >= 2 && cur && typeof s.sdk.sendWalk === 'function') {
                            consecutiveInterrupts = 0;
                            void s.sdk.sendWalk(cur.worldX, Math.max(3519, cur.worldZ - 6), true);
                            for (let w = 0; w < 2 && wildernessLevel(me()?.worldZ ?? 0) > 0; w++) {
                                if (!await tick()) return false;
                                if (wildernessLevel(me()?.worldZ ?? 0) > 0) survival.step(s.tick());
                            }
                        }
                    }
                    continue;
                }
                const wornGlory = eq.find(e => (ITEMS.glory as readonly number[]).includes(e.id));
                if (wornGlory) {
                    const now = s.tick();
                    const acted = curHp <= 92 ? survival.step(now) : false;
                    const ate = survival.didEat(now);
                    if (inv.length < 28 && (typeof s.sdk.sendUseEquipmentItem === 'function' || typeof s.direct === 'function')) {
                        await unequipGlory(wornGlory.slot);
                        if (!await tick()) return false;
                        continue;
                    }
                    const vial = inv.find(i => i.id === 229);
                    const dropOp = vial?.optionsWithIndex?.find(x => /^Drop$/i.test(x.text));
                    if (vial && dropOp) {
                        await useItemAction(vial.slot, dropOp.opIndex);
                        if (!await tick()) return false;
                        continue;
                    }
                    // When inv.length === 28 and survival.step already ate a food this tick, inv stays at 28
                    // synchronously until the next tick packet arrives: wait 1 tick instead of dropping a carried item.
                    if (ate) {
                        if (!await tick()) return false;
                        continue;
                    }
                    const food = bestFood(inv);
                    const eatOp = food?.optionsWithIndex?.find(x => /^eat$/i.test(x.text));
                    const runeIds = new Set<number>([ITEMS.fireRune, ITEMS.airRune, ITEMS.waterRune, ITEMS.earthRune, ITEMS.natureRune, ITEMS.lawRune, ITEMS.deathRune, ITEMS.bloodRune, ITEMS.chaosRune, ITEMS.mindRune]);
                    const keepIds = new Set<number>([861, 859, 1231, 1215, 1249, 1434, 1305, 1377, 1187, 1201, 1401]);
                    const canDrop = (i: { id: number; optionsWithIndex?: readonly { text: string; opIndex: number }[] }) =>
                        !(ITEMS.glory as readonly number[]).includes(i.id) && i.optionsWithIndex?.some(x => /^Drop$/i.test(x.text));
                    const spareDrop = inv.find(i => canDrop(i) && !i.optionsWithIndex?.some(x => /^eat$/i.test(x.text)) && !runeIds.has(i.id) && !keepIds.has(i.id))
                        ?? inv.find(i => canDrop(i) && !keepIds.has(i.id))
                        ?? inv.find(canDrop);
                    const spareOp = spareDrop?.optionsWithIndex?.find(x => /^Drop$/i.test(x.text));
                    if (food && eatOp) {
                        if (survival.foodWait(now) === 0) await useItemAction(food.slot, eatOp.opIndex);
                        else { if (!await tick()) return false; continue; }
                    }
                    else if (spareDrop && spareOp) await useItemAction(spareDrop.slot, spareOp.opIndex);
                    else if (!acted) break;
                    if (!await tick()) return false;
                    continue;
                }
                break;
            }
            return true;
        };
        if (wildernessLevel(me()?.worldZ ?? 0) > 0 && wildernessLevel(me()?.worldZ ?? 0) <= 30 && hasChargedGlory()) {
            if (!await tryGloryEscape()) return null;
        }
        const unwatch = typeof s.onTick === 'function' ? s.onTick(() => survival.step(s.tick())) : () => {};
        try {
            if (wildernessLevel(me()?.worldZ ?? 0) > 30 && hasChargedGlory()) {
                const pos = me() ?? start;
                await walkPath(await sessionWalker(s), [{ ...bankNear(pos.worldX), tol: 2 }], { maxTicks: 160, idleMs: 9000, stop: () => stopped() || wildernessLevel(me()?.worldZ ?? 0) <= 30 });
                if (stopped()) return null;
                if (wildernessLevel(me()?.worldZ ?? 0) > 0 && wildernessLevel(me()?.worldZ ?? 0) <= 30) {
                    if (!await tryGloryEscape()) return null;
                }
            }
            if (wildernessLevel(me()?.worldZ ?? 0) > 0) {
                for (let i = 0; i < 6; i++) {
                    const q = me(), food = bestFood(s.sdk.getInventory?.() ?? []), op = food?.optionsWithIndex?.find(x => /^eat$/i.test(x.text));
                    if (stopped()) return null;
                    if (!q || !food || !op || q.hp >= q.maxHp - 18) break;
                    await useItemAction(food.slot, op.opIndex);
                    for (let t = 0; t < 3 && wildernessLevel(me()?.worldZ ?? 0) > 0; t++) {
                        survival.step(s.tick());
                        if (!await tick()) return null;
                    }
                }
            }
            if (stopped()) return null;
            if (wildernessLevel(me()?.worldZ ?? 0) > 0) await walkPath(await sessionWalker(s), [{ ...bankNear(me()?.worldX ?? start.worldX), tol: 2 }], { maxTicks: 500, idleMs: 9000, stop: stopped });
        } finally {
            unwatch();
        }
    }
    const end = me();
    if (!stopped() && end && wildernessLevel(end.worldZ) === 0) {
        // A hit that was still in flight at the jump lands on the next ticks, so under the floor the food goes in first.
        const arrivalFood = bestFood((s.sdk.getInventory?.() ?? []).filter(f => f.id !== ITEMS.karambwan));
        const arrivalOp = arrivalFood?.optionsWithIndex?.find(x => /^eat$/i.test(x.text));
        if (arrivalFood && arrivalOp && !end.isDead && end.hp > 0 && end.hp < arrivalFloor) {
            if (typeof s.direct === 'function') await s.direct({ type: 'useInventoryItem', slot: arrivalFood.slot, optionIndex: arrivalOp.opIndex, reason: 'SDK' });
            else if (typeof s.sdk.sendUseItem === 'function') await s.sdk.sendUseItem(arrivalFood.slot, arrivalOp.opIndex);
        }
        const retaliating = (s.sdk.getState?.() as { autoRetaliateEnabled?: boolean } | undefined)?.autoRetaliateEnabled === true;
        if (retaliating) {
            await disableAutoRetaliate(s);
            if (typeof s.sdk.sendWalk === 'function') void s.sdk.sendWalk(end.worldX, end.worldZ);
        }
        await curePoisonAndEat(s, stopped, false);
    }
    log(`[${s.name}] SQUAD rescue ends at ${end?.worldX},${end?.worldZ} wild ${wildernessLevel(end?.worldZ ?? 0)} hp ${end?.hp}${end?.isDead ? ' dead' : ''}`);
    return !stopped() && end && wildernessLevel(end.worldZ) === 0 ? s : null;
}

// The items of a dead member lie on its tile for 200 ticks (lootdrop.constant), and for the first 100 only its killer sees
// them (Obj.REVEAL). So the nearest member with no fight goes there for the second half. One member takes each death.
// The idea is `looterNext` of Rs-harness kq.ts (Apache-2.0); this code is ours.
export type MemberDrop = { name: string; x: number; z: number; tick: number; kit: readonly number[]; taken?: string };
// The items fall 4 ticks after the Hitpoints reach 0 (death.rs2 player_death), so the member waits past the 100.
export const DROP_PUBLIC_TICKS = 100, DROP_GONE_TICKS = 200, DROP_REACH = 20, DROP_WAIT_TICKS = 115;
export class MemberDrops {
    private drops: MemberDrop[] = [];
    private ready = new Map<string, { x: number; z: number; tick: number }>();
    constructor(readonly clock: () => number) {}
    died(name: string, at: { x: number; z: number } | null | undefined, kit: readonly number[] = []): void {
        this.ready.delete(name);
        if (at) this.drops.push({ name, x: at.x, z: at.z, tick: this.clock(), kit });
    }
    // Call on each tick with no fight. It returns a death to walk to, early enough to stand there when the items show.
    claim(name: string, me: { x: number; z: number }): MemberDrop | undefined {
        const now = this.clock();
        this.ready.set(name, { x: me.x, z: me.z, tick: now });
        this.drops = this.drops.filter(d => now - d.tick < DROP_GONE_TICKS - 10);
        const far = (p: { x: number; z: number }, d: MemberDrop) => Math.max(Math.abs(p.x - d.x), Math.abs(p.z - d.z));
        for (const d of this.drops) {
            const mine = far(me, d);
            if (d.taken || mine > DROP_REACH || now - d.tick < DROP_PUBLIC_TICKS - mine) continue;
            const nearer = [...this.ready].some(([n, r]) => n !== name && now - r.tick <= 2 && (far(r, d) < mine || (far(r, d) === mine && n < name)));
            if (nearer) continue;
            d.taken = name;
            return d;
        }
        return undefined;
    }
}

// A rescue login belongs to final logout even when its retreat fails or throws.
export async function rescueDropped(names: Iterable<string>, sessions: Session[], open: (name: string, onStop: (s: Session, reason: string) => Promise<void>) => Promise<Session>, log: (line: string) => void,
    retreat: typeof rescue = rescue, paused: (name: string) => boolean = squadPaused): Promise<string[]> {
    const stranded: string[] = [];
    for (const name of names) {
        if (paused(name)) { log(`[${name}] SQUAD rescue paused`); stranded.push(name); continue; }
        let interrupted = false, watch: ReturnType<typeof setInterval> | undefined;
        const stopped = () => interrupted || paused(name);
        try {
            const session = await open(name, async (s, reason) => {
                interrupted = true;
                cancelSquadWork(s, reason);
                await stopSquadSession(s, reason, () => {});
            });
            sessions.push(session);
            const work = squadWorkSession(session);
            watch = setInterval(() => { if (stopped()) cancelSquadWork(session, 'squad rescue stopped'); }, 25);
            const guarded: Session = { ...work, direct: action => {
                const check = () => { if (stopped()) throw Error('squad rescue stopped'); };
                check(); bindActionScope(action, check);
                return session.direct(action);
            } };
            if (stopped() || !await retreat(guarded, log, stopped)) stranded.push(name);
        } catch (error) { log(`[${name}] SQUAD rescue failed: ${String(error)}`); stranded.push(name); }
        finally { clearInterval(watch); }
    }
    return stranded;
}

// A later login refusal still settles every earlier login before the failed result.
export async function openSquad(names: readonly string[], open: (name: string) => Promise<Session>,
    fail: (sessions: Session[], detail: string) => Promise<never>): Promise<Session[]> {
    const sessions: Session[] = [];
    let opening = '';
    try {
        for (const name of names) { opening = name; sessions.push(await open(name)); }
    } catch (error) { return fail(sessions, `squad startup ${opening}: ${String(error)}`); }
    return sessions;
}

export type SquadStats = { name: string; fights: number; pulls: number; kills: number; trips: number; died: boolean; picked: Record<string, number>; taken: number; receipts: string[];
    // The kills of the account that were interlopers (players that the squad did not come for, the threat radar), counted when the watch is on.
    interlopers?: number;
    // The deaths of the account in the run, and the ones that it recovered from (re-kit, restock and the walk back to the post).
    // `died` is true for a death that it did not recover from.
    deaths: number; rekits: number;
    killTicks?: number; minHp?: number; sharksEaten?: number; karamEaten?: number; freezesCast?: number; freezesLanded?: number; escapes?: number;
    // Arrows (the ammo slot) and runes that went down in the Wilderness, a tick against the tick before (squadUse).
    ammoUsed?: number; runesUsed?: number;
    // Every eat, of any food (sharks, karambwans, lobsters).
    foodEaten?: number };

export type SquadMetrics = {
    accounts: number; kills: number; deaths: number; taken: number; trips: number;
    avgKillTicks: number | null; minHp: number | null; sharksEaten: number; karamEaten: number;
    freezesCast: number; freezesLanded: number; escapes: number; ammoUsed: number; runesUsed: number; foodEaten: number;
};

/** Aggregates per-member SquadStats into one structured run summary for SQUAD_METRICS logging. */
export function squadMetrics(results: readonly SquadStats[]): SquadMetrics {
    const sum = (f: (r: SquadStats) => number) => results.reduce((n, r) => n + f(r), 0);
    const kills = sum(r => r.kills), killTicks = sum(r => r.killTicks ?? 0);
    const hps = results.map(r => r.minHp).filter((v): v is number => v !== undefined);
    return {
        accounts: results.length,
        kills,
        deaths: results.filter(r => r.died).length,
        taken: sum(r => r.taken),
        trips: sum(r => r.trips),
        avgKillTicks: kills > 0 ? Math.round((killTicks / kills) * 10) / 10 : null,
        minHp: hps.length ? Math.min(...hps) : null,
        sharksEaten: sum(r => r.sharksEaten ?? 0),
        karamEaten: sum(r => r.karamEaten ?? 0),
        freezesCast: sum(r => r.freezesCast ?? 0),
        freezesLanded: sum(r => r.freezesLanded ?? 0),
        escapes: sum(r => r.escapes ?? 0),
        ammoUsed: sum(r => r.ammoUsed ?? 0),
        runesUsed: sum(r => r.runesUsed ?? 0),
        foodEaten: sum(r => r.foodEaten ?? 0),
    };
}

// The rune items (Fire 554 to Soul 566) and the ammo slot (13).
const RUNE_FIRST = 554, RUNE_LAST = 566, AMMO_SLOT = 13;

/** The ammo and the runes that an account carries: the count in the ammo slot, and the rune count of the pack. */
export function squadCarried(inv: readonly { id: number; count: number }[], equip: readonly { id: number; count?: number; slot: number }[]): { ammo: number; runes: number } {
    let ammo = 0, runes = 0;
    for (const e of equip) if (e.slot === AMMO_SLOT) ammo += e.count ?? 1;
    for (const i of inv) if (i.id >= RUNE_FIRST && i.id <= RUNE_LAST) runes += i.count;
    return { ammo, runes };
}

/** The ammo and the runes used between two ticks: what went down, counted only when both ticks are in the Wilderness
 * (a bank trip restocks out of it, and a death drops the pack after the account has left it). */
export function squadUse(prev: { ammo: number; runes: number; wild: boolean } | null, cur: { ammo: number; runes: number; wild: boolean }): { ammo: number; runes: number } {
    if (!prev || !prev.wild || !cur.wild) return { ammo: 0, runes: 0 };
    return { ammo: Math.max(0, prev.ammo - cur.ammo), runes: Math.max(0, prev.runes - cur.runes) };
}

export type BenchLocController = {
    withLocs: <T>(fn: () => Promise<T>) => Promise<T>;
    withoutLocs: <T>(fn: () => Promise<T>) => Promise<T>;
};

const PASSTHROUGH_LOCS: BenchLocController = { withLocs: fn => fn(), withoutLocs: fn => fn() };

/**
 * Applies lockstep-bench client optimizations (never used on live): disables reachability flood-fill,
 * stubs nearby-loc scans outside walk/bank windows, and stubs ground-item scans on gang or non-pickup sessions.
 */
// `locs`: a gang account that walks to a bank (SQUAD_GANG_REPEAT) gets the loc controller of a member of ours.
export function configureBenchSession(s: Session, opts: { isGang: boolean; pickup: boolean; locs?: boolean }): BenchLocController {
    (s.client as { setReachabilityEnabled?: (on: boolean) => void } | undefined)?.setReachabilityEnabled?.(false);
    const collector = (s.client as { collector?: Record<string, unknown> } | undefined)?.collector;
    if (!collector) return PASSTHROUGH_LOCS;
    if ((opts.isGang || !opts.pickup) && typeof collector.collectGroundItems === 'function') {
        collector.collectGroundItems = () => [];
    }
    if (typeof collector.collectNearbyLocs !== 'function') return PASSTHROUGH_LOCS;
    const origLocs = collector.collectNearbyLocs as () => unknown;
    const stubLocs = () => [];
    collector.collectNearbyLocs = stubLocs;
    if (opts.isGang && !opts.locs) return PASSTHROUGH_LOCS;
    let depth = 0, paused = 0;
    const sync = () => { collector.collectNearbyLocs = depth > 0 && paused === 0 ? origLocs : stubLocs; };
    return {
        withLocs: async fn => { depth++; sync(); try { return await fn(); } finally { depth--; sync(); } },
        withoutLocs: async fn => { paused++; sync(); try { return await fn(); } finally { paused--; sync(); } },
    };
}

// The target of the squad: the target account in view with the lowest health bar, the nearest on a tie; one the game
// refused ("I'm already under attack.", "Someone else is already fighting your opponent.") leaves the pick for 8 ticks.
// `me`: the squad account; a target is taken only where the game lets it attack (both in the Wilderness, the combat gap
// within the shallower level: pk.ts attackable). A target that walked out of the Wilderness held the squad at its edge.
const EMPTY_STR_SET: ReadonlySet<string> = new Set();

export function squadTarget<P extends { name: string; index: number; distance: number; z?: number; combatLevel?: number }>(view: readonly P[], targets: ReadonlySet<string>, health: (p: P) => number, skip: ReadonlySet<string> = EMPTY_STR_SET, me?: { z: number; combatLevel: number }): P | undefined {
    let best: P | undefined;
    let bestHealth = Infinity;
    let bestDist = Infinity;
    for (let i = 0; i < view.length; i++) {
        const p = view[i]!;
        const key = p.name.toLowerCase();
        if (!targets.has(key) || skip.has(key)) continue;
        if (me && p.z !== undefined && !attackable(me, { z: p.z, combatLevel: p.combatLevel ?? me.combatLevel })) continue;
        const hp = health(p);
        if (best === undefined || hp < bestHealth || (hp === bestHealth && p.distance < bestDist)) {
            best = p;
            bestHealth = hp;
            bestDist = p.distance;
        }
    }
    return best;
}

// Multi-way pile & anti-PJ target focus: prioritizes multi-way targets when preferMulti is set, then priority interlopers, stunned targets, lowest HP%, scouted target, and skips busy single-way fights.
export function pickSquadFocus<P extends { name: string; index: number; distance: number; x?: number; z?: number; combatLevel?: number; inCombat?: boolean; combatTargetType?: string; combatTargetIndex?: number }>(opts: {
    view: readonly P[];
    targets: ReadonlySet<string>;
    health: (p: P) => number;
    skip?: ReadonlySet<string>;
    me?: { x: number; z: number; combatLevel: number };
    inMulti?: boolean;
    preferMulti?: boolean;
    stunned?: ReadonlySet<string>;
    // Players that come first (the interlopers of the threat radar: they attack us or close in).
    priority?: ReadonlySet<string>;
    activeFocus?: string;
    scoutTarget?: string;
    selfIndex?: number;
    // A kill order by name (SQUAD_ORDER): a target earlier in it comes first, after the priority and stun ranks and
    // before the health bar. A target not in it comes after those in it.
    order?: readonly string[];
}): P | undefined {
    const { view, targets, health, skip = EMPTY_STR_SET, me, inMulti, preferMulti, stunned = EMPTY_STR_SET, priority = EMPTY_STR_SET, activeFocus, scoutTarget, selfIndex, order } = opts;
    const rankOf = (key: string) => { if (!order?.length) return 0; const i = order.indexOf(key); return i < 0 ? order.length : i; };
    const active = activeFocus?.toLowerCase();
    const scout = scoutTarget?.toLowerCase();
    const selfMulti = inMulti ?? true;
    const hasPriority = priority.size > 0;
    const hasStunned = stunned.size > 0;
    const hasSkip = skip.size > 0;
    let best: P | undefined;
    let bestMulti = false;
    let bestPrio = false;
    let bestStun = false;
    let bestHp = Infinity;
    let bestActive = false;
    let bestScout = false;
    let bestDist = Infinity;
    let bestRank = Infinity;
    for (let i = 0; i < view.length; i++) {
        const p = view[i]!;
        const key = p.name.toLowerCase();
        if (!targets.has(key) || (hasSkip && skip.has(key))) continue;
        if (me && p.z !== undefined && !attackable(me, { z: p.z, combatLevel: p.combatLevel ?? me.combatLevel })) continue;
        // Anti-PJ in single-way: avoid hopping onto someone already actively engaged by another attacker.
        // Shared activeFocus applies to multi-way piles, not single-way fights owned by another ally.
        const targetMulti = p.x !== undefined && p.z !== undefined ? isMulti(p.x, p.z) : selfMulti;
        const engagedByOther = p.inCombat && (
            selfIndex !== undefined && selfIndex >= 0 && p.combatTargetType === 'player' && p.combatTargetIndex !== undefined
                ? p.combatTargetIndex !== selfIndex
                : key !== active
        );
        if ((!selfMulti || !targetMulti) && engagedByOther) continue;
        const prio = hasPriority && priority.has(key);
        const stun = hasStunned && stunned.has(key);
        const hp = health(p);
        const isAct = key === active;
        const isSct = key === scout;
        const rank = rankOf(key);
        if (best === undefined) {
            best = p; bestMulti = targetMulti; bestPrio = prio; bestStun = stun; bestHp = hp; bestActive = isAct; bestScout = isSct; bestDist = p.distance; bestRank = rank;
            continue;
        }
        let better = false;
        if (preferMulti && targetMulti !== bestMulti) {
            better = targetMulti;
        } else if (prio !== bestPrio) {
            better = prio;
        } else if (stun !== bestStun) {
            better = stun;
        } else if (rank !== bestRank) {
            better = rank < bestRank;
        } else if (isAct !== bestActive && Math.abs(hp - bestHp) < 0.08) {
            better = isAct;
        } else if (hp !== bestHp) {
            better = hp < bestHp;
        } else if (isSct !== bestScout) {
            better = isSct;
        } else if (p.distance < bestDist) {
            better = true;
        }
        if (better) {
            best = p; bestMulti = targetMulti; bestPrio = prio; bestStun = stun; bestHp = hp; bestActive = isAct; bestScout = isSct; bestDist = p.distance; bestRank = rank;
        }
    }
    return best;
}

export interface SquadFocusEntry {
    readonly target: string;
    readonly hp: number;
    readonly inMulti: boolean;
    readonly priority: boolean;
    readonly stunned: boolean;
    readonly updatedAt: number;
}

/** Decides when a multi-way attacker should break off its current target to pile a higher-priority or dying focus. */
export function shouldSwitchFocus(o: {
    inMulti: boolean;
    currentName: string;
    currentHp: number;
    currentInMulti?: boolean;
    focusName: string | null | undefined;
    focusHp: number;
    focusInMulti?: boolean;
    focusStunned: boolean;
    elapsedTicks: number;
    minFightTicks?: number;
}): boolean {
    if (!o.focusName) return false;
    const cur = o.currentName.toLowerCase(), next = o.focusName.toLowerCase();
    if (cur === next) return false;
    if (o.currentInMulti === false && o.focusInMulti === true) return o.elapsedTicks >= (o.minFightTicks ?? 1);
    if (!o.inMulti) return false;
    if (o.elapsedTicks < (o.minFightTicks ?? 4)) return false;
    if (o.currentHp <= 0.30) return false;
    if (o.focusStunned) return true;
    return o.focusHp <= 0.50 && o.currentHp - o.focusHp >= 0.25;
}

/** Synchronizes target selection across all active squad members so full-HP targets are piled together while preventing overkill waste in large stacks. */
export function createSquadFocus(ttlTicks = 12) {
    let current: SquadFocusEntry | null = null;
    const memberTarget = new Map<string, string>();
    const targetCounts = new Map<string, number>();
    const stale = (now: number) => !current || now - current.updatedAt > ttlTicks;
    const ranksHigher = (cand: SquadFocusEntry, cur: SquadFocusEntry) =>
        (cand.inMulti !== cur.inMulti ? cand.inMulti : (
            (cand.priority && !cur.priority)
            || (cand.priority === cur.priority && cand.stunned && !cur.stunned)
            || (cand.priority === cur.priority && cand.stunned === cur.stunned && cand.hp <= cur.hp - 0.08)
        ));
    const unassign = (member: string): void => {
        const mKey = member.toLowerCase();
        const prev = memberTarget.get(mKey);
        if (!prev) return;
        memberTarget.delete(mKey);
        const next = (targetCounts.get(prev) ?? 1) - 1;
        if (next <= 0) targetCounts.delete(prev);
        else targetCounts.set(prev, next);
    };
    const assign = (member: string, target: string): void => {
        const mKey = member.toLowerCase();
        const tKey = target.toLowerCase();
        if (memberTarget.get(mKey) === tKey) return;
        unassign(mKey);
        memberTarget.set(mKey, tKey);
        targetCounts.set(tKey, (targetCounts.get(tKey) ?? 0) + 1);
    };
    const assignedCount = (target: string, excludeMember?: string): number => {
        const tKey = target.toLowerCase();
        const total = targetCounts.get(tKey) ?? 0;
        if (excludeMember && memberTarget.get(excludeMember.toLowerCase()) === tKey) return Math.max(0, total - 1);
        return total;
    };
    return {
        assign,
        unassign,
        assignedCount,
        active(now: number): string | undefined {
            return stale(now) ? undefined : current!.target;
        },
        snapshot(now: number): SquadFocusEntry | null {
            return stale(now) ? null : current;
        },
        pick<P extends { name: string; index: number; distance: number; x?: number; z?: number; combatLevel?: number; inCombat?: boolean; combatTargetType?: string; combatTargetIndex?: number }>(opts: {
            view: readonly P[];
            targets: ReadonlySet<string>;
            health: (p: P) => number;
            skip?: ReadonlySet<string>;
            me?: { x: number; z: number; combatLevel: number };
            inMulti?: boolean;
            preferMulti?: boolean;
            stunned?: ReadonlySet<string>;
            priority?: ReadonlySet<string>;
            scoutTarget?: string;
            selfIndex?: number;
            memberName?: string;
            now: number;
        }): P | undefined {
            const activeFocus = stale(opts.now) ? undefined : current!.target;
            let effectiveSkip = opts.skip;
            if (opts.memberName && targetCounts.size > 0) {
                const overkilled: string[] = [];
                for (let i = 0; i < opts.view.length; i++) {
                    const p = opts.view[i]!;
                    const key = p.name.toLowerCase();
                    if (!opts.targets.has(key) || opts.skip?.has(key)) continue;
                    const hp = opts.health(p);
                    const cap = maxOverkillAttackers(hp);
                    if (assignedCount(key, opts.memberName) >= cap) overkilled.push(key);
                }
                if (overkilled.length > 0) {
                    const nextSkip = new Set(opts.skip ?? []);
                    for (const k of overkilled) nextSkip.add(k);
                    const overflowPick = pickSquadFocus({ ...opts, skip: nextSkip, activeFocus });
                    if (overflowPick) effectiveSkip = nextSkip;
                }
            }
            const picked = pickSquadFocus({ ...opts, skip: effectiveSkip, activeFocus });
            if (!picked) return undefined;
            const targetMulti = picked.x !== undefined && picked.z !== undefined ? isMulti(picked.x, picked.z) : opts.inMulti !== false;
            if (opts.inMulti !== false || targetMulti) {
                const key = picked.name.toLowerCase();
                const cand: SquadFocusEntry = {
                    target: key,
                    hp: opts.health(picked),
                    inMulti: targetMulti,
                    priority: !!opts.priority?.has(key),
                    stunned: !!opts.stunned?.has(key),
                    updatedAt: opts.now,
                };
                const sameTarget = !stale(opts.now) && current!.target === key;
                const lostCurrent = !sameTarget && !stale(opts.now)
                    && opts.view.every(v => v.name.toLowerCase() !== current!.target || opts.skip?.has(v.name.toLowerCase()));
                if (stale(opts.now) || sameTarget || lostCurrent || ranksHigher(cand, current!)) {
                    current = cand;
                }
            }
            return picked;
        },
        clear(target?: string): void {
            if (!target || current?.target === target.toLowerCase()) current = null;
        },
    };
}

export const SINGLE_WAY_CHASE_LEASH = 16;

export interface SquadMemberState {
    readonly x: number;
    readonly z: number;
    readonly inMulti: boolean;
    readonly hasMultiTarget: boolean;
    readonly tick: number;
}

/** Tracks live multi-way positions and multi-target presence across active squad members. */
export function createSquadCohesion(staleTicks = 8) {
    const members = new Map<string, SquadMemberState>();
    return {
        update(name: string, state: SquadMemberState): void {
            members.set(name.toLowerCase(), state);
        },
        remove(name: string): void {
            members.delete(name.toLowerCase());
        },
        snapshot(now: number, exclude?: string) {
            const others: SquadMemberState[] = [];
            for (const [name, st] of members) {
                if (name === exclude || now - st.tick > staleTicks) continue;
                others.push(st);
            }
            const multiAllies = others.filter(m => m.inMulti);
            const multiAnchor = multiAllies.length
                ? {
                    x: Math.round(multiAllies.reduce((s, m) => s + m.x, 0) / multiAllies.length),
                    z: Math.round(multiAllies.reduce((s, m) => s + m.z, 0) / multiAllies.length),
                }
                : null;
            return {
                allyCount: others.length,
                multiAllyCount: multiAllies.length,
                anyMultiTarget: others.some(m => m.hasMultiTarget),
                multiAnchor,
            };
        },
    };
}

/** Breaks off or refuses a single-way chase when the squad belongs in multi-way combat. */
export function shouldBreakSingleWayChase(o: {
    now: number;
    singleUntil: number;
    aimInMulti: boolean;
    self: { x: number; z: number; inMulti: boolean };
    target: { x?: number; z?: number };
    targetHp?: number;
    hasMultiTargetInView: boolean;
    focusInMulti?: boolean;
    multiAllyCount: number;
    anyAllyHasMultiTarget: boolean;
    anchor?: { x: number; z: number } | null;
    leash?: number;
    isInterloper?: boolean;
}): boolean {
    if (!o.aimInMulti || o.now < o.singleUntil) return false;
    const targetMulti = o.target.x !== undefined && o.target.z !== undefined ? isMulti(o.target.x, o.target.z) : o.self.inMulti;
    if (targetMulti) return false;
    const selfCloseDist = o.target.x !== undefined && o.target.z !== undefined
        ? Math.max(Math.abs(o.self.x - o.target.x), Math.abs(o.self.z - o.target.z))
        : Infinity;
    const noMultiTargets = !o.hasMultiTargetInView && !o.focusInMulti && !o.anyAllyHasMultiTarget;
    // Standing in multi-way within bow/spell reach of a nearby single-way target (interloper or no multi-way target left)
    // lets `singleHold` return fire from multi-way without splitting or turning our back.
    if (o.self.inMulti && selfCloseDist <= 10 && (o.isInterloper || noMultiTargets)) return false;
    if (!noMultiTargets) return true;
    // Do not recall a lone chaser finishing a wounded single-way straggler when zero multi-way targets exist anywhere.
    if (o.targetHp !== undefined && o.targetHp <= 0.70 && selfCloseDist <= 10) return false;
    if (o.multiAllyCount > 0 && !o.self.inMulti) return true;
    if (!o.anchor || o.target.x === undefined || o.target.z === undefined) return false;
    const leash = o.leash ?? SINGLE_WAY_CHASE_LEASH;
    const targetDist = Math.max(Math.abs(o.target.x - o.anchor.x), Math.abs(o.target.z - o.anchor.z));
    const selfDist = Math.max(Math.abs(o.self.x - o.anchor.x), Math.abs(o.self.z - o.anchor.z));
    return targetDist > leash || (!o.self.inMulti && selfDist > leash);
}

// The focus HP fractions while the squad holds its numbers. With the plain fractions a gang that piles all its accounts on one
// member drives each member out at 68 to 84 HP, so the squad leaves one member after another (research/gang-clones.md,
// "The fallback cascade": on the pile replay 19 kills of 24 at 0.60/0.50 against 7 with the plain fractions, no death).
export const HELD_FOCUS = { pile: 0.60, heavy: 0.50 } as const;

/** SQUAD_HELD_FOCUS=<pile>,<heavy> (default HELD_FOCUS), or `off` for the plain fractions at all times (squadFallbackPlan heldFocus). */
export function heldFocusOf(raw: string | undefined): { pile: number; heavy: number } | undefined {
    if (raw === undefined || raw === '') return { ...HELD_FOCUS };
    if (raw === 'off') return undefined;
    const [pile, heavy, ...rest] = raw.split(',').map(Number);
    if (rest.length || ![pile, heavy].every(f => f !== undefined && Number.isFinite(f) && f > 0 && f <= 1)) {
        throw new Error(`SQUAD_HELD_FOCUS must be off or <pile>,<heavy> with each in (0, 1], got ${raw}`);
    }
    return { pile: pile!, heavy: heavy! };
}

// Coordinated squad escape fallback when outnumbered in multi-combat or out of food below threshold.
export function squadFallbackPlan(opts: {
    z: number;
    hp: number;
    maxHp: number;
    foodCount: number;
    enemyCount: number;
    allyCount: number;
    inMulti: boolean;
    hasGlory: boolean;
    hasTeleport: boolean;
    packFood?: number;
    targetingMe?: number;
    singleFoodFloor?: number;
    singleHpFloor?: number;
    // The HP fractions of the focus pile (3 or more on this member) and the heavy focus (2 or more) while the squad holds its
    // numbers: this member and its allies in view at least as many as the enemies in view. Unset: the fractions below.
    heldFocus?: { pile: number; heavy: number };
    // The largest loss of HP of this member from one tick to the next in the last VOLLEY_TICKS ticks (volleyOf). Unset: 0.
    volley?: number;
}): 'hold' | 'out' | 'glory' | 'teleport' | 'run' {
    const wild = wildernessLevel(opts.z);
    if (wild === 0) return 'out';
    const isolatedPile = opts.inMulti && opts.allyCount === 0 && opts.enemyCount >= 3
        && (opts.hp <= opts.maxHp * 0.85 || opts.foodCount <= 6 || (opts.enemyCount >= 5 && (opts.hp <= opts.maxHp * 0.88 || ((opts.targetingMe ?? 0) >= 2 && opts.hp <= opts.maxHp * 0.91))));
    const outnumbered = opts.inMulti && opts.enemyCount - opts.allyCount >= 2 && opts.hp <= opts.maxHp * 0.78;
    const held = opts.heldFocus && opts.allyCount + 1 >= opts.enemyCount ? opts.heldFocus : undefined;
    const focusPile = opts.inMulti && (opts.targetingMe ?? 0) >= 3 && opts.hp <= opts.maxHp * (held?.pile ?? 0.86);
    const instantEscape = !!opts.hasTeleport && wild <= 20;
    const outgunned = opts.enemyCount > opts.allyCount;
    const heavyFocus = opts.inMulti && (opts.targetingMe ?? 0) >= 2 && opts.hp <= opts.maxHp * (held?.heavy ?? ((instantEscape || outgunned) ? 0.76 : 0.72));
    const emergencyMulti = opts.inMulti && (((instantEscape || outgunned) && opts.enemyCount >= 6 && opts.hp <= opts.maxHp * 0.76) || (opts.enemyCount >= 4 && opts.hp <= opts.maxHp * (outgunned ? 0.72 : 0.62)));
    const lowSupplyPile = opts.inMulti && (opts.targetingMe ?? 0) >= 2 && opts.foodCount <= 3 && opts.hp <= opts.maxHp * 0.88;
    const lowSingleSupply = !opts.inMulti && opts.enemyCount >= 4 && (
        ((opts.singleFoodFloor ?? 0) > 0 && opts.foodCount <= opts.singleFoodFloor! && opts.hp <= opts.maxHp * 0.80)
        || ((opts.singleHpFloor ?? 0) > 0 && opts.hp <= opts.maxHp * opts.singleHpFloor!)
    );
    const dry = opts.foodCount <= 0 && ((opts.packFood ?? 0) >= 6 || opts.hp <= opts.maxHp * 0.75);
    const volleyPile = opts.inMulti && opts.enemyCount >= 4 && (opts.volley ?? 0) > 0 && opts.hp - opts.volley! < opts.maxHp * WINDUP_SAFE;
    if (!isolatedPile && !outnumbered && !focusPile && !heavyFocus && !emergencyMulti && !lowSupplyPile && !lowSingleSupply && !dry && !volleyPile) return 'hold';
    return escapeStep(wild, { glory: opts.hasGlory, teleport: opts.hasTeleport });
}

// Ends the attack click of a member: the server attacks the clicked player again on each turn until the account walks,
// and a fight loop that stops sends nothing (fight.ts `PK stopped`). A walk to the account's own tile ends the click, as
// the kill path of the fight loop does.
export function cancelAttack(s: { sdk: { getState: () => { player?: { worldX: number; worldZ: number } | null } | null | undefined; sendWalk?: (x: number, z: number) => unknown } }): boolean {
    const p = s.sdk.getState()?.player;
    if (!p || typeof s.sdk.sendWalk !== 'function') return false;
    void s.sdk.sendWalk(p.worldX, p.worldZ);
    return true;
}
// Dagger mode: the target that shows 0 prayer points (DaggerWatch drained) that this member would pick in place of
// `current`, by the same filters as the target choice (pickSquadFocus: the skip set, the combat-level gap, a busy
// single-way fight). Undefined: the member keeps its fight.
export function drainedSwitch<P extends { name: string; index: number; distance: number; x?: number; z?: number; combatLevel?: number; inCombat?: boolean; combatTargetType?: string; combatTargetIndex?: number }>(o: {
    current: string; watch: Pick<DaggerWatch, 'drained'>; targets: ReadonlySet<string>;
    focus: { view: readonly P[]; health: (p: P) => number; skip?: ReadonlySet<string>; me?: { x: number; z: number; combatLevel: number }; inMulti?: boolean; preferMulti?: boolean; stunned?: ReadonlySet<string>; priority?: ReadonlySet<string>; selfIndex?: number };
}): P | undefined {
    const cur = o.current.toLowerCase();
    if (o.watch.drained(cur)) return undefined;
    const drained = new Set(o.focus.view.map(q => q.name.toLowerCase()).filter(n => n !== cur && o.targets.has(n) && o.watch.drained(n)));
    if (!drained.size) return undefined;
    // The choice is the loop's own (preferMulti before priority, then health) among the drained targets and the
    // current one. A choice that keeps the current target is no switch: the loop would pick it again and restart the
    // fight that the switch stopped.
    const pick = pickSquadFocus({ ...o.focus, targets: new Set([...drained, cur]), priority: new Set([...(o.focus.priority ?? []), ...drained]) });
    return pick && pick.name.toLowerCase() !== cur ? pick : undefined;
}

/** Whether a member must still move to reach single-way safety for a radar action. */
export function needsSingleWayMove(pos: { worldX: number; worldZ: number }, to: { x: number; z: number }): boolean {
    if (pos.worldX === to.x && pos.worldZ === to.z) return false;
    if (!isMulti(pos.worldX, pos.worldZ)) return false;
    return true;
}

// SQUAD_FREEZE_ARMOUR=strip|torso|keep, SQUAD_PROTECT_ITEM=on|off|skulled, SQUAD_FREEZE_FLOOR=[0..1], SQUAD_NO_COMBO_EAT=(0..99], SQUAD_SAFE_STRIP=0|1.
export function squadFightOverrides(get: (name: string, fallback: string) => string): Partial<FightOptions> {
    const out: Partial<FightOptions> = {};
    const armour = get('SQUAD_FREEZE_ARMOUR', '');
    if (armour) { if (!['strip', 'torso', 'keep'].includes(armour)) throw new Error(`SQUAD_FREEZE_ARMOUR is strip, torso or keep, got ${armour}`); out.freezeArmour = armour as 'strip' | 'torso' | 'keep'; }
    const item = get('SQUAD_PROTECT_ITEM', '');
    if (item) { if (!['on', 'off', 'skulled'].includes(item)) throw new Error(`SQUAD_PROTECT_ITEM is on, off or skulled, got ${item}`); out.protectItem = item === 'skulled' ? 'skulled' : item === 'on'; }
    const floorRaw = get('SQUAD_FREEZE_FLOOR', '');
    if (floorRaw) {
        const floor = Number(floorRaw);
        if (!Number.isFinite(floor) || floor < 0 || floor > 1) throw new Error(`SQUAD_FREEZE_FLOOR must be in [0, 1], got ${floorRaw}`);
        out.freezeFloor = floor;
    }
    const noComboRaw = get('SQUAD_NO_COMBO_EAT', '');
    if (noComboRaw) {
        const eat = Number(noComboRaw);
        if (!Number.isFinite(eat) || eat <= 0 || eat > 99) throw new Error(`SQUAD_NO_COMBO_EAT must be in (0, 99], got ${noComboRaw}`);
        out.noComboEatAt = eat;
    }
    const safeStripRaw = get('SQUAD_SAFE_STRIP', '');
    if (safeStripRaw) {
        if (safeStripRaw !== '0' && safeStripRaw !== '1') throw new Error(`SQUAD_SAFE_STRIP must be 0 or 1, got ${safeStripRaw}`);
        out.safeStrip = safeStripRaw === '1';
    }
    const leashRaw = get('SQUAD_FREEZE_LEASH', '');
    if (leashRaw) {
        const leash = Number(leashRaw);
        if (!Number.isInteger(leash) || leash < 2 || leash > 10) throw new Error(`SQUAD_FREEZE_LEASH must be an integer 2..10, got ${leashRaw}`);
        out.freezeLeash = leash;
    }
    return out;
}

/** Disables leftover active prayers once safely out of the Wilderness so Edgeville banking incurs zero prayer-guard holds or drain. */
export async function clearSafeZonePrayers(s: Session, tick: () => Promise<boolean> = () => nextTick(s)): Promise<boolean> {
    const z = s.sdk.getState?.()?.player?.worldZ;
    if (z === undefined || wildernessLevel(z) > 0) return false;
    const readActive = () => {
        const rawPrayers = s.sdk.getState?.()?.prayers?.activePrayers;
        return Array.isArray(rawPrayers)
            ? rawPrayers.flatMap((on, idx) => (on ? [idx] : []))
            : Object.entries((rawPrayers ?? {}) as Record<string, boolean>).filter(([, on]) => Boolean(on)).map(([k]) => Number(k)).filter(Number.isFinite);
    };
    const activeIndices = readActive();
    if (!activeIndices.length || typeof s.sdk.sendTogglePrayer !== 'function') return false;
    for (const idx of activeIndices.slice(0, 4)) void s.sdk.sendTogglePrayer(idx);
    for (let w = 0; w < 3 && readActive().length > 0; w++) {
        if (!await tick()) break;
    }
    return true;
}

/** Derive safe per-member FightOptions defaults from carried/worn kit (comboFood, God spells + Charge, staff-only freezeWear). */
export function squadKitFightDefaults(
    equipment: readonly { id: number }[],
    inventory: readonly { id: number; count: number }[],
    base: FightOptions,
    names = getObjNames(),
    explicitRotation = false,
): Partial<FightOptions> {
    const out: Partial<FightOptions> = {};
    if (base.comboFood === undefined && inventory.some(i => i.id === ITEMS.karambwan)) out.comboFood = true;
    const all = [...equipment, ...inventory];
    const countOf = (id: number) => countById(inventory, id);
    const god = Object.values(GOD_LOADOUTS).find(g => all.some(i => i.id === g.staffId) && all.some(i => i.id === g.capeId));
    const canGod = !!god && countOf(ITEMS.fireRune) >= god.runes.fire && countOf(ITEMS.bloodRune) >= god.runes.blood && countOf(ITEMS.airRune) >= god.runes.air;
    if (canGod) {
        if (base.damageSpell === undefined) out.damageSpell = god.spell;
        if (base.charge === undefined && countOf(ITEMS.fireRune) >= 3 && countOf(ITEMS.bloodRune) >= 3 && countOf(ITEMS.airRune) >= 3) out.charge = true;
        if (!explicitRotation) out.rotation = ['magic', 'ranged', 'melee'];
        out.castArmour = 'strip';
        return out;
    }
    const staff = all.find(i => weaponStyle(i.id, names) === 'magic');
    const hasDamageRunes = countOf(ITEMS.bloodRune) > 0 || countOf(ITEMS.deathRune) > 0 || countOf(ITEMS.chaosRune) > 0;
    if (staff && !hasDamageRunes && base.damageSpell === undefined && !explicitRotation) {
        const filtered = (base.rotation ?? ['ranged', 'melee']).filter(s => s !== 'magic');
        if (filtered.length) out.rotation = filtered;
    }
    if (base.freezeWear === undefined) {
        const capes = Object.values(GOD_LOADOUTS).filter(g => inventory.some(i => i.id === g.capeId)).map(g => g.cape);
        const staffName = staff && inventory.some(i => i.id === staff.id) ? names.get(staff.id) : undefined;
        const wear = [...new Set([...(staffName ? [staffName] : []), ...capes])];
        if (wear.length) out.freezeWear = wear;
    }
    return out;
}

// The end of a squad run: its ok and the detail of its RESULT line. A squad with a death is not a finished squad: the supervisor reads
// `RESULT fail died` as a death and does not start the squad again with an account that holds no kit (packages/practice/src/supervise.ts and
// supervise-host.ts classify), and scripts/squad-watch.ts reads it as a death. `diedAccounts=A,B` names the accounts that died, early in the line
// (the supervisor logs 200 characters of it): scripts/swarm.ts gives the died end to those accounts only.
// `hold` (the escort hold, ESCORT_HOLD=1): a hold with no fight is a result too, since the gang need not come.
export function squadEnd(o: { accounts: number; kills: number; gangDied?: number; deaths: number; taken: number; trips: number; fights: number; picked: Record<string, number>; dropped: readonly string[]; stranded: readonly string[]; halted?: string; receiptProof?: string; rekits?: number; interlopers?: number; diedAccounts?: readonly string[]; hold?: boolean }): { ok: boolean; detail: string } {
    const ok = o.halted === undefined && o.stranded.length === 0 && (o.fights > 0 || o.hold === true) && o.deaths === 0;
    return { ok, detail: `${o.deaths > 0 ? 'died ' : ''}squad accounts=${o.accounts}${o.deaths > 0 && o.diedAccounts?.length ? ` diedAccounts=${o.diedAccounts.map(n => n.replace(/ /g, '_')).join(',')}` : ''} kills=${o.kills}${o.receiptProof ? ` ${o.receiptProof}` : ''}${o.gangDied !== undefined ? ` gangDied=${o.gangDied}` : ''} died=${o.deaths}${o.rekits ? ` rekits=${o.rekits}` : ''}${o.interlopers !== undefined ? ` attackerKills=${o.interlopers}` : ''} taken=${o.taken} trips=${o.trips} picked=${JSON.stringify(o.picked)}${o.dropped.length ? ` dropped=${o.dropped.join(',')}` : ''}${o.stranded.length ? ` stranded=${o.stranded.join(',')}` : ''}${o.hold ? ' hold=1' : ''}${o.halted ? ` halted=${o.halted}` : ''}` };
}
// One account of the squad: hold the post, fight the squad's target, pick up, bank and come back.
export async function hold(s: Session, o: { targets: ReadonlySet<string>; post: { x: number; z: number }; aim?: { x: number; z: number }; options: FightOptions; allies: readonly string[]; pickup: boolean; pull?: boolean; tripping?: Set<string>;
    // SQUAD_ORDER: the kill order by name (pickSquadFocus `order`).
    order?: readonly string[];
    stunShareFor?: (target: string) => FightOptions['stunShare'];
    // The freeze of each target is shared by the squad: the members stagger their casts (SQUAD_FREEZE_SHARE=1; pk.ts freezeShare).
    freezeShareFor?: (target: string) => FightOptions['freezeShare']; burstOnHold?: boolean; burstOnStun?: boolean; stunSpec?: FightOptions['stunSpec'];
    volley?: FightOptions['volley']; onClearTarget?: (target: string) => void;
    focus?: ReturnType<typeof createSquadFocus>;
    cohesion?: ReturnType<typeof createSquadCohesion>;
    useRally?: boolean; onRallyReady?: (name: string) => void; waitForRally?: (s: Session, stopped: () => boolean) => Promise<void>;
    trips: number; deadline: number; stopped: () => boolean; exitStopped?: () => boolean; killsLeft: () => boolean; log: (l: string) => void;
    // Deaths that the account recovers from in the run (default 0: a death ends the account's part).
    // `onDeath` is called for each death of the account, at its tile (the death ledger of packages/core/src/pvp-deaths.ts).
    // `run`: the deaths of all the members in the run. The death that brings `deaths` to `limit` is not recovered (PVP_DEATH_LIMITS.perRun).
    maxDeaths?: number; onDeath?: (near: { x: number; z: number } | null) => void; run?: { deaths: number; limit: number };
    // The deaths of the squad's members, shared, so that another member picks up what the dead one lost.
    drops?: MemberDrops;
    // The threat radar of the squad (scripts/pk-threat.ts): a protect prayer for the style of a threat, and a retreat when it outclasses the squad.
    threats?: ThreatWatch;
    // Dagger mode (SQUAD_DAGGER=1, squad-dagger.ts), shared by the squad. Unset: none of its rules.
    dagger?: DaggerWatch;
    // Hard retaliatory-only skull guard (NEVER_SKULL=1, default-on in runPkSquadCli).
    neverSkull?: boolean;
    locs?: BenchLocController }): Promise<SquadStats> {
    const stats: SquadStats = { name: s.name, fights: 0, pulls: 0, kills: 0, trips: 0, died: false, picked: {}, taken: 0, receipts: [], deaths: 0, rekits: 0 };
    const st = s.sdk.getState(), me = () => s.sdk.getState()?.player;
    const locs = o.locs ?? PASSTHROUGH_LOCS;
    let life0 = st?.player?.lifeId, lastTile: { x: number; z: number } | null = null, prevHp = 0, damagedAt = -100;
    let killTicks = 0, minHp: number | undefined = st?.player?.hp, sharksEaten = 0, karamEaten = 0, freezesCast = 0, freezesLanded = 0, escapes = 0;
    let foodEaten = 0, ammoUsed = 0, runesUsed = 0, carriedAt: { ammo: number; runes: number; wild: boolean } | null = null;
    const countEat = (slot: number, opIndex: number) => {
        const item = s.sdk.getInventory?.().find(i => i.slot === slot);
        if (!item) return;
        const op = item.optionsWithIndex?.find(x => x.opIndex === opIndex);
        if (!op || !/^eat$/i.test(op.text)) return;
        foodEaten++;
        if (item.id === ITEMS.shark) sharksEaten++;
        else if (item.id === ITEMS.karambwan) karamEaten++;
    };
    const origSendUseItem = typeof s.sdk?.sendUseItem === 'function' ? s.sdk.sendUseItem : null;
    const origDirect = typeof s.direct === 'function' ? s.direct : null;
    if (origSendUseItem) {
        s.sdk.sendUseItem = (slot: number, opIndex: number, ...rest: unknown[]) => {
            countEat(slot, opIndex);
            return (origSendUseItem as (...a: unknown[]) => Promise<unknown>).call(s.sdk, slot, opIndex, ...rest) as ReturnType<Session['sdk']['sendUseItem']>;
        };
    }
    if (origDirect) {
        s.direct = action => {
            if (action.type === 'useInventoryItem' && typeof action.slot === 'number' && typeof action.optionIndex === 'number') {
                countEat(action.slot, action.optionIndex);
            }
            return origDirect.call(s, action);
        };
    }
    const diedNow = (q: { isDead?: boolean; lifeId?: number; worldX: number; worldZ: number }) => squadDied(q, life0);
    // A retreat that ends with no session is a death only when the account died: a stop or a walk that did not get out leaves it alive.
    const retreatEnded = () => { const q = me(); if (q && diedNow(q)) stats.died = true; else o.log(`[${s.name}] SQUAD retreat ended with the account alive${q ? ` at ${q.worldX},${q.worldZ}` : ''}`); };
    const wornAtStart = (st?.equipment ?? []).map(e => ({ id: e.id, count: e.count ?? 1 }));
    const pack = packOf(st?.inventory ?? [], st?.equipment ?? [], { minArrows: MIN_TRIP_ARROWS, minRunes: true }), kit = kitFrom(st?.equipment ?? [], st?.inventory ?? []);
    const startInv = st?.inventory ?? [], startEq = st?.equipment ?? [];
    const startWornGlory = startEq.some(e => (ITEMS.glory as readonly number[]).includes(e.id));
    const startMagic = s.sdk.getSkill?.('Magic')?.level ?? st?.skills?.find(k => k.name === 'Magic')?.level ?? 1;
    const startHasEscape = [...startInv, ...startEq].some(i => (ITEMS.glory as readonly number[]).includes(i.id))
        || [1174, 1164].some(sp => escapeCastable(sp, startInv, startEq.map(e => e.id), startMagic));
    const ammo = (st?.equipment ?? []).find(e => /arrow|bolt/i.test(e.name))?.id;
    const wanted = new Set([...PICKUP_ITEMS, ...(ammo ? [ammo] : [])]);
    const going = () => !o.stopped() && s.tick() < o.deadline && o.killsLeft();
    const bankEaten = { eaten: 0 };
    // The pile that stopped the last walk back (walkBackPile): the hold loop escapes before anything else.
    const walkBack: { pile: { hp: number; enemies: number; allies: number } | null } = { pile: null };
    // Resolve bank and march-back legs from current aim on each trip, and synchronize initial mainland bank prep at the rally barrier.
    const trip = async (a: Session, fresh = false) => {
        walkBack.pile = null;
        if (!fresh) o.tripping?.add(s.name);
        try {
            return await locs.withLocs(async () => {
                const targetAim = { ...(o.aim ?? o.post) };
                const targetBank = bankNear(targetAim.x);
                if (!fresh) {
                    // Re-equip any stripped starting armour in safe zone before bankTrip counts free food slots (`27 - inv.length`).
                    await rewearStart(a, wornAtStart.map(w => w.id), l => o.log(`[${a.name}] ${l}`));
                    if (process.env.SQUAD_SAFE_GLORY !== '0') {
                        await safeGloryEdgeville(a, targetBank, () => !going(), l => o.log(`[${a.name}] SQUAD ${l}`));
                    }
                }
                const eqNow = typeof a.sdk.getEquipment === 'function' ? a.sdk.getEquipment() : a.sdk.getState()?.equipment ?? [];
                const invNow = a.sdk.getInventory();
                const needsReplacementGlory = !fresh && startWornGlory
                    && !pack.items.some(r => (ITEMS.glory as readonly number[]).includes(r.id))
                    && ![...eqNow, ...invNow].some(i => (ITEMS.glory as readonly number[]).includes(i.id));
                const tripPack = needsReplacementGlory
                    ? { ...pack, items: [...pack.items, { id: ITEMS.glory[0], count: 1, minCharges: 1, maxSlots: 1 }] }
                    : pack;
                const bankRun = bankTrip(targetBank, targetAim, tripPack, kit, () => !going(), bankEaten, {
                    altar: process.env.SQUAD_TRIP_ALTAR === '1',
                    prayerFloor: Number(process.env.SQUAD_TRIP_PRAYER_FLOOR ?? '0.7'),
                    minFood: squadStartFood(0, pack.food).floor,
                    requireEscape: startHasEscape,
                    log: l => o.log(`[${s.name}] SQUAD ${l}`),
                    route: from => marchLegs(from, targetAim),
                    beforeReturn: async isFresh => {
                        if (!isFresh) {
                            await rewearStart(a, wornAtStart.map(w => w.id), l => o.log(`[${a.name}] ${l}`));
                        }
                        if (!isFresh && startWornGlory && !(typeof a.sdk.getEquipment === 'function' ? a.sdk.getEquipment() : a.sdk.getState()?.equipment ?? []).some(e => (ITEMS.glory as readonly number[]).includes(e.id))) {
                            const invGlory = a.sdk.getInventory().find(i => (ITEMS.glory as readonly number[]).includes(i.id));
                            const wearOp = invGlory?.optionsWithIndex?.find(x => /^(Wield|Wear)$/i.test(x.text));
                            if (invGlory && wearOp) { await a.sdk.sendUseItem(invGlory.slot, wearOp.opIndex); await nextTick(a); }
                        }
                        if (isFresh && o.useRally) {
                            o.onRallyReady?.(a.name);
                            await locs.withoutLocs(() => o.waitForRally?.(a, () => !going()) ?? Promise.resolve());
                        }
                    },
                    skipReturn: isFresh => isFresh && !!o.useRally,
                    // The walk back stops where the escape rule of the hold loop fires (the walk to the post between fights stops on
                    // the same rule), or where it meets a pile (walkBackPile), and the hold loop does the escape. The trip ends there
                    // with no fault. A member that walked back alone into the pile took 8 to 14 hits in 40 to 132 ticks and died on
                    // the walk (research/gang-clones.md, "The walk back").
                    returnStop: () => {
                        const f = fallbackAction();
                        if ((f.plan !== 'hold' && f.plan !== 'out') || radarMove()) return true;
                        const pos = me();
                        if (!pos || !walkBackPile({ inMulti: isMulti(pos.worldX, pos.worldZ), enemyCount: f.enemyCount, allyCount: f.allyCount })) return false;
                        walkBack.pile = { hp: pos.hp, enemies: f.enemyCount, allies: f.allyCount };
                        return true;
                    },
                });
                return await bankRun(a, fresh);
            });
        } finally {
            o.tripping?.delete(s.name);
        }
    };
    const walker = await sessionWalker(s);
    // A death: with deaths left (SQUAD_MAX_DEATHS, `maxDeaths`) the account respawns, walks to the bank, wears its starting kit and eats up
    // (rekitAfterDeath), restocks its pack and walks back to the post. It returns false when it is over the limit or the re-kit stopped.
    const recover = async (): Promise<boolean> => {
        stats.deaths++;
        skullGuard.resetOnOwnDeath();
        o.drops?.died(s.name, lastTile, wornAtStart.map(w => w.id));
        try { o.onDeath?.(lastTile); } catch (error) { o.log(`[${s.name}] SQUAD death ledger write failed: ${String(error)}`); }
        if (o.run && ++o.run.deaths >= o.run.limit) { o.log(`[${s.name}] SQUAD death ${o.run.deaths} of the run reaches the run limit of ${o.run.limit}`); return false; }
        if (stats.deaths > (o.maxDeaths ?? 0)) { o.log(`[${s.name}] SQUAD death ${stats.deaths}: over the limit of ${o.maxDeaths ?? 0}`); return false; }
        const rec = await locs.withLocs(() => rekitAfterDeath(s, { lifeBefore: life0, diedNear: lastTile, wornAtStart, stop: () => !going(), log: l => o.log(`[${s.name}] ${l}`), bank: bankNear(o.post.x) }));
        if (rec.rekit !== 'ok') { o.log(`[${s.name}] SQUAD no re-kit: ${rec.rekit}`); return false; }
        life0 = rec.lifeAfter ?? life0;
        const fault = await trip(s);
        if (fault) { o.log(`[${s.name}] SQUAD re-kit trip: ${fault}`); return false; }
        stats.rekits++;
        o.log(`[${s.name}] SQUAD re-kitted after a death (${stats.rekits})`);
        return true;
    };
    let lastHp = me()?.hp ?? 0, seenMessage = 0, refusedAt = -100, pullSince = -1, holdPrayAt = -10;
    const holdStartTick = s.tick();
    const seenKillKeys = new Set<string>();
    const heads = new Map<string, KillHead>();
    // The ground of each kill goes in its receipt GROUND_TICKS after the kill message, read within 3 tiles of the victim's
    // tile (or of the killer's tile when the victim was out of view), with the stacks that its pickup read. The pickup
    // waits 6 ticks for a first stack (pk-gang.ts pickUp), and a read at the same delay sees each stack that it can see.
    // The end of the account's part writes each read that is still due.
    const GROUND_TICKS = 6;
    type GroundDue = { file: string; tick: number; center: { x: number; z: number }; stacks: Map<string, KillItem>; pickup: string };
    const groundDue: GroundDue[] = [];
    // Dagger mode: a kill whose message came outside this account's own fight with the victim gets a pickup when the account
    // is out of its fight (`runLootDue`), within LOOT_DUE_TICKS of the message (the drop stays ^lootdrop_duration 200
    // ticks). Its ground read waits for that pickup.
    const LOOT_PENDING = 'pending: a pickup after its fight', LOOT_DUE_TICKS = 100, LOOT_REACH = 8;
    const lootDue: { tick: number; center: { x: number; z: number }; file?: string; ground?: GroundDue }[] = [];
    const flushGround = (tickNow: number, all: boolean) => {
        for (let i = groundDue.length - 1; i >= 0; i--) {
            const due = groundDue[i]!;
            if (!all && (tickNow - due.tick < GROUND_TICKS || due.pickup === LOOT_PENDING)) continue;
            if (due.pickup === LOOT_PENDING) due.pickup = 'none: the hold ended before its pickup';
            noteGround(s.sdk.getState()?.groundItems ?? [], due.stacks, 3, due.center);
            recordKillGround(due.file, tickNow, due.stacks, due.pickup);
            groundDue.splice(i, 1);
        }
    };
    const targetFirstBegan = new Map<string, number>();
    const singleFoodFloor = Number(process.env.SQUAD_SINGLE_FOOD_FLOOR ?? '0');
    const singleHpFloor = Number(process.env.SQUAD_SINGLE_HP_FLOOR ?? '0');
    if (!Number.isFinite(singleFoodFloor) || singleFoodFloor < 0) throw new Error(`SQUAD_SINGLE_FOOD_FLOOR must be >= 0, got ${process.env.SQUAD_SINGLE_FOOD_FLOOR}`);
    if (!Number.isFinite(singleHpFloor) || singleHpFloor < 0 || singleHpFloor > 1) throw new Error(`SQUAD_SINGLE_HP_FLOOR must be in [0, 1], got ${process.env.SQUAD_SINGLE_HP_FLOOR}`);
    const heldFocus = heldFocusOf(process.env.SQUAD_HELD_FOCUS);
    const squadFeedWatch = s.lifecycle?.server ? killFeed(s.lifecycle.server) : undefined;
    const selfSlotIndex = () => {
        const clientView = s.client as { localPlayer?: unknown; players?: unknown[]; selfSlot?: number } | undefined;
        return typeof clientView?.selfSlot === 'number' && Number.isSafeInteger(clientView.selfSlot) && clientView.selfSlot >= 0
            ? clientView.selfSlot
            : (clientView?.players && clientView.localPlayer ? clientView.players.indexOf(clientView.localPlayer) : -1);
    };
    const creditSquadKill = (victimName: string, messageText: string, tick: number) => {
        const stNow = s.sdk.getState(), posNow = stNow?.player;
        const victimLower = victimName.toLowerCase();
        const victimPlayer = (stNow?.nearbyPlayers ?? []).find(q => q.name.toLowerCase() === victimLower);
        const displayVictim = victimPlayer?.name ?? victimName;
        const startTick = targetFirstBegan.get(victimLower) ?? tick;
        const ticks = Math.max(1, tick - startTick);
        targetFirstBegan.delete(victimLower);
        o.log(`[${s.name}] PK kill ${displayVictim} after ${ticks} ticks`);
        stats.kills++;
        killTicks += ticks;
        if (curInterlopers.has(victimLower)) stats.interlopers = (stats.interlopers ?? 0) + 1;
        o.focus?.clear(displayVictim);
        o.onClearTarget?.(displayVictim);
        o.dagger?.died(victimLower);
        skullGuard.recordDeath(victimLower);
        const pending = o.dagger && o.pickup && posNow ? { tick, center: victimPlayer ? { x: victimPlayer.x, z: victimPlayer.z } : { x: posNow.worldX, z: posNow.worldZ } } as (typeof lootDue)[number] : null;
        if (pending) lootDue.push(pending);
        if (posNow) {
            const receipt = emitKillReceipt({
                s, victimName: displayVictim, messageText, tick,
                at: { x: posNow.worldX, z: posNow.worldZ, level: posNow.level ?? 0 },
                victimCombat: victimPlayer?.combatLevel ?? null,
                victimTile: victimPlayer ? { x: victimPlayer.x, z: victimPlayer.z } : null,
                equipment: stNow?.equipment ?? [], kit: o.options.kit,
                fight: { ticks, dealt: 0, taken: 0, eaten: 0, specs: 0 },
                killReceiptRoot: o.options.killReceiptRoot, feedWatch: squadFeedWatch, victimHead: heads.get(victimLower) ?? null,
                log: l => o.log(`[${s.name}] ${l}`),
            });
            if (receipt) {
                stats.receipts.push(receipt);
                const center = victimPlayer ? { x: victimPlayer.x, z: victimPlayer.z } : { x: posNow.worldX, z: posNow.worldZ };
                const due: GroundDue = { file: receipt, tick, center, stacks: new Map(), pickup: pending ? LOOT_PENDING : 'none: kill message outside its fight' };
                groundDue.push(due);
                if (pending) { pending.file = receipt; pending.ground = due; }
            }
        }
    };
    const scanKillMessages = (tick: number) => {
        for (const m of s.sdk.getState()?.gameMessages ?? []) {
            if (m.type !== 0 || m.tick < holdStartTick) continue;
            const id = m.observationId ?? m.tick;
            const msgKey = `${id}:${m.text.trim().toLowerCase()}`;
            if (seenKillKeys.has(msgKey)) continue;
            const victim = extractKillVictim(m.text);
            if (!victim) continue;
            seenKillKeys.add(msgKey);
            creditSquadKill(victim, m.text, tick);
        }
    };
    // The threat radar's armour swap (the worn items that it took off, to wear again) and its single-way hold (no pull and no walk back to the
    // multi-way post until this tick).
    const swapper = new KitSwapper(), tickOf = () => nextTick(s);
    const alliesSet = new Set(o.allies.map(a => a.toLowerCase()));
    // The provocation record of this account: under NEVER_SKULL it bars every unprovoked first hit, else only those on a
    // gang or peace account (pk-names.ts).
    const skullGuard = createNeverSkullGuard({ selfName: s.name });
    const ownCoreIds = new Set(assessZeroRiskKit([...startEq, ...startInv], { cost: itemCostOf, requireProtectItem: false }).kept3);
    let postLootBankRequested = false;
    const checkPostLootBank = (pickedNow: Record<string, number>) => {
        if (!o.neverSkull || Object.keys(pickedNow).length === 0) return;
        const eqNow = typeof s.sdk.getEquipment === 'function' ? s.sdk.getEquipment() : s.sdk.getState()?.equipment ?? [];
        const invNow = s.sdk.getInventory();
        const decision = postLootBankDue([...eqNow, ...invNow], {
            cost: itemCostOf,
            nameOf: id => getObjNames().get(id),
            protectItem: o.options.protectItem !== false,
            ownCoreIds,
        });
        if (decision.bankNow) {
            postLootBankRequested = true;
            o.log(`[${s.name}] SQUAD post-loot bank guard: ${decision.reason}`);
        }
    };
    let skullSeenEvent = 0;
    const recentHitters = new Map<number, number>();
    // Each loss of HP from one tick to the next in the last VOLLEY_TICKS ticks (volleyOf).
    const hpDrops: { tick: number; hp: number }[] = [];
    const seenCombatEv = combatEventCursor();
    const fallbackAction = () => {
        const pos = me();
        if (!pos) return { plan: 'out' as const, enemyCount: 0, allyCount: 0, foodCount: 0, volley: 0 };
        const nowTick = s.tick();
        const volley = volleyOf(hpDrops, nowTick);
        for (const [idx, t] of recentHitters) if (nowTick - t > 8) recentHitters.delete(idx);
        const curView = s.sdk.getState()?.nearbyPlayers ?? [];
        const curSelf = { x: pos.worldX, z: pos.worldZ, combatLevel: pos.combatLevel };
        const selfIndex = selfSlotIndex();
        const enemies = curView.filter(q => !alliesSet.has(q.name.toLowerCase()) && q.distance <= 10 && attackable(curSelf, { z: q.z, combatLevel: q.combatLevel }));
        const enemyCount = enemies.length;
        const targetingMe = enemies.filter(q =>
            (selfIndex >= 0 && q.combatTargetType === 'player' && q.combatTargetIndex === selfIndex)
            || ((recentHitters.get(q.index) ?? -999) >= nowTick - 8)
        ).length;
        const allyCount = curView.filter(q => alliesSet.has(q.name.toLowerCase()) && q.distance <= 10).length;
        const invNow = s.sdk.getInventory();
        const foodCount = invNow.filter(f => f.optionsWithIndex.some(op => /^eat$/i.test(op.text))).length;
        const plan = squadFallbackPlan({
            z: pos.worldZ, hp: pos.hp, maxHp: pos.maxHp,
            foodCount,
            packFood: pack.food,
            enemyCount, allyCount, targetingMe, inMulti: isMulti(pos.worldX, pos.worldZ),
            hasGlory: [...invNow, ...s.sdk.getEquipment()].some(i => /^amulet of glory\([1-4]\)$/i.test(i.name)),
            hasTeleport: !!squadEscapeSpell(pos.worldZ, invNow, s.sdk.getEquipment().map(e => e.id), s.sdk.getSkill('Magic')?.level ?? 1),
            singleFoodFloor, singleHpFloor,
            ...(heldFocus ? { heldFocus } : {}),
            volley,
        });
        return { plan, enemyCount, allyCount, foodCount, volley };
    };
    const fallbackDue = () => {
        const { plan } = fallbackAction();
        return plan !== 'hold' && plan !== 'out';
    };
    const effectiveRetreat = (actions: ReturnType<ThreatWatch['step']>['actions'], pos: ReturnType<typeof me>) => {
        const reason = retreatOf(actions);
        if (!reason) return null;
        if (process.env.SQUAD_SINGLE_ANTI_ABANDON !== '0' && reason.startsWith('lost fight:') && pos && !isMulti(pos.worldX, pos.worldZ) && pos.hp >= pos.maxHp * 0.72) {
            const foodCount = s.sdk.getInventory().filter(f => f.optionsWithIndex.some(op => /^eat$/i.test(op.text))).length;
            const curView = s.sdk.getState()?.nearbyPlayers ?? [];
            const activeTargetsSet = curInterlopers.size ? new Set([...o.targets, ...curInterlopers]) : o.targets;
            const hasWeakTarget = curView.some(q => {
                if (!activeTargetsSet.has(q.name.toLowerCase())) return false;
                const seen = observePlayer(s.client, q.index);
                return !!seen && seen.totalHealth > 0 && seen.health > 0 && seen.health / seen.totalHealth <= 0.75;
            });
            if (foodCount >= 5 && hasWeakTarget) return null;
        }
        return reason;
    };
    // A fight stops when the radar decides a retreat or a single-way move: a member inside a fight does not read the decision, and against a team the squad's
    // fights are the whole run, so without this stop a decision would not reach a member that is fighting.
    const radarMove = () => {
        if (!o.threats?.act) return false;
        const pos = me();
        const actions = o.threats.step(s.tick()).actions;
        return !!effectiveRetreat(actions, pos)
            || actions.some(a => a.kind === 'single-way' && (!pos || needsSingleWayMove(pos, a.to)));
    };
    let singleUntil = -1;
    const skip = new Map<string, number>();
    let enteredWilderness = false;
    let curInterlopers = new Set<string>();
    let inFight = false, inRescue = false, heldOut = false;
    const rescueOpts = {
        protect: () => (o.threats?.act ? protectOf(o.threats.step(s.tick()).actions, s.name) : null),
        protectItem: () => o.options.protectItem !== false && ownSkull(s.client) === true,
        // On a multi-way tile each enemy in reach can hit, on a single-way tile one.
        attackers: () => {
            const pos = me();
            if (!pos) return 1;
            const { enemyCount } = fallbackAction();
            return isMulti(pos.worldX, pos.worldZ) ? enemyCount : Math.min(1, enemyCount);
        },
    } satisfies RescueOptions;
    const wildSurvival = createWildSurvival(s, {
        protect: rescueOpts.protect,
        protectItem: rescueOpts.protectItem,
        eatBelow: 76,
        comboBelow: 55,
    });
    // A rescue that starts outside the Wilderness returns on the tick it began; the wait keeps a caller that loops on it from spinning in one tick.
    const runRescue = async () => {
        inRescue = true;
        const began = s.tick();
        try {
            const out = await locs.withLocs(() => rescue(s, o.log, o.stopped, false, rescueOpts));
            if (s.tick() === began && !o.stopped()) await nextTick(s);
            return out;
        }
        finally { inRescue = false; }
    };
    const splitFor = (
        pos: { worldX: number; worldZ: number; combatLevel: number },
        curView: readonly { name: string; index?: number; x?: number; z?: number; combatLevel?: number }[],
        cand: { name?: string; index?: number; x?: number; z?: number },
        activeTargetsSet: ReadonlySet<string>,
    ): boolean => {
        const aimTile = o.aim ?? o.post;
        const curSelf = { x: pos.worldX, z: pos.worldZ, combatLevel: pos.combatLevel };
        const hasMultiTargetInView = curView.some(q =>
            activeTargetsSet.has(q.name.toLowerCase())
            && q.x !== undefined && q.z !== undefined && isMulti(q.x, q.z)
            && attackable(curSelf, { z: q.z, combatLevel: q.combatLevel ?? pos.combatLevel }),
        );
        const nowTick = s.tick();
        const coh = o.cohesion?.snapshot(nowTick, s.name.toLowerCase());
        const focusSnap = o.focus?.snapshot(nowTick);
        const candSeen = typeof cand.index === 'number' ? observePlayer(s.client, cand.index) : null;
        const targetHp = candSeen && candSeen.totalHealth > 0 ? candSeen.health / candSeen.totalHealth : undefined;
        return shouldBreakSingleWayChase({
            now: nowTick,
            singleUntil,
            aimInMulti: isMulti(aimTile.x, aimTile.z),
            self: { x: pos.worldX, z: pos.worldZ, inMulti: isMulti(pos.worldX, pos.worldZ) },
            target: cand,
            targetHp,
            hasMultiTargetInView,
            focusInMulti: focusSnap?.inMulti,
            multiAllyCount: coh?.multiAllyCount ?? 0,
            anyAllyHasMultiTarget: coh?.anyMultiTarget ?? false,
            anchor: coh?.multiAnchor ?? aimTile,
            isInterloper: !!cand.name && curInterlopers.has(cand.name.toLowerCase()),
        });
    };
    // Dagger mode: this member's view of each target in view goes to the squad's watch each tick: the skull and the overhead
    // (head icons), the combat state, the health bar, and an attack on this member (its combat target, or its hit).
    const noteDagger = (view: readonly { name: string; index: number; inCombat?: boolean; combatTargetType?: string; combatTargetIndex?: number }[], tickNow: number) => {
        const self = selfSlotIndex();
        for (const q of view) {
            const key = q.name.toLowerCase();
            if (!o.targets.has(key)) continue;
            const seen = observePlayer(s.client, q.index);
            if (!seen) continue;
            const fighting = q.combatTargetType === 'player';
            if ((fighting && self >= 0 && q.combatTargetIndex === self) || (recentHitters.get(q.index) ?? -100) >= tickNow - 1) o.dagger!.attacked(key, tickNow);
            const h = decodeHeadicons(seen.headicons);
            o.dagger!.read(key, tickNow, { skulled: h.skulled, overhead: h.protect.length > 0, inCombat: q.inCombat === true || fighting, hp: seen.totalHealth > 0 ? seen.health / seen.totalHealth : null, wornIds: seen.worn });
        }
    };
    // Dagger mode & Never-Skull: the targets in `view` to leave out of the target choice (rule a, hold, and unprovoked targets under NEVER_SKULL).
    const daggerSkip = (view: readonly { name: string }[], now: number): Set<string> => {
        const out = new Set(skip.keys());
        if (o.dagger) for (const n of o.dagger.skipped(view.filter(q => o.targets.has(q.name.toLowerCase())).map(q => q.name), now)) out.add(n);
        for (const n of skullGuard.blockedNames(view.map(q => q.name), now)) if (o.neverSkull || noFirstHit(n)) out.add(n);
        return out;
    };
    // Dagger mode: the targets in `view` that show 0 prayer points come first, with the interlopers.
    const daggerPriority = (view: readonly { name: string }[], interlopers: ReadonlySet<string>): ReadonlySet<string> => {
        if (!o.dagger) return interlopers;
        const drained = view.map(q => q.name.toLowerCase()).filter(n => o.targets.has(n) && o.dagger!.drained(n));
        return drained.length ? new Set([...interlopers, ...drained]) : interlopers;
    };
    // Dagger mode: the pickup of the kills that came outside this account's own fight (`lootDue`), once it is out of its
    // fight, with no escape due. A victim tile more than LOOT_REACH tiles away gets no pickup.
    const runLootDue = async (): Promise<void> => {
        if (!o.dagger || !lootDue.length) return;
        const pos = me(), due = lootDue.splice(0);
        if (!pos || radarMove() || fallbackDue()) { for (const d of due) if (d.ground) d.ground.pickup = 'none: an escape came first'; return; }
        const now = s.tick();
        const cheb = (c: { x: number; z: number }) => Math.max(Math.abs(c.x - pos.worldX), Math.abs(c.z - pos.worldZ));
        const live = due.filter(d => now - d.tick <= LOOT_DUE_TICKS && cheb(d.center) <= LOOT_REACH);
        for (const d of due) if (d.ground && !live.includes(d)) d.ground.pickup = now - d.tick > LOOT_DUE_TICKS ? `none: its fight outlasted ${LOOT_DUE_TICKS} ticks` : `none: the victim tile is ${cheb(d.center)} tiles away`;
        if (!live.length) return;
        let reads = 0;
        const newest = Math.max(...live.map(d => d.tick));
        const got = await pickUp(s, wanted, { radius: Math.min(LOOT_REACH, Math.max(3, ...live.map(d => cheb(d.center) + 3))), maxTicks: 30, wait: Math.max(0, 6 - (now - newest)),
            onScan: g => { reads++; for (const d of live) if (d.ground) noteGround(g, d.ground.stacks, 3, d.center); },
            stop: () => o.stopped() || fallbackDue() || radarMove() || (me()?.hp ?? 99) <= 65 });
        for (const d of live) if (d.ground) d.ground.pickup = reads ? `ran after its fight: ${reads} reads` : 'ran after its fight: stopped before its first read';
        const first = live.find(d => d.file);
        if (first) recordKillLoot({ receipt: first.file }, got);
        for (const [id, n] of Object.entries(got)) stats.picked[id] = (stats.picked[id] ?? 0) + n;
        checkPostLootBank(got);
        o.log(`[${s.name}] SQUAD dagger pickup after its fight: ${live.length} kill${live.length === 1 ? '' : 's'}, ${reads} reads, ${JSON.stringify(got)}`);
    };
    const unwatch = s.onTick(() => {
        const stTick = s.sdk.getState();
        const pos = stTick?.player;
        const tickNow = s.tick();
        const hp = pos?.hp; if (hp !== undefined) { if (hp < lastHp) { stats.taken += lastHp - hp; damagedAt = tickNow; hpDrops.push({ tick: tickNow, hp: lastHp - hp }); } lastHp = hp; minHp = minHp === undefined ? hp : Math.min(minHp, hp); }
        while (hpDrops.length && tickNow - hpDrops[0]!.tick > VOLLEY_TICKS) hpDrops.shift();
        if (pos) {
            const held = { ...squadCarried(stTick?.inventory ?? [], stTick?.equipment ?? []), wild: wildernessLevel(pos.worldZ) > 0 };
            const used = squadUse(carriedAt, held);
            ammoUsed += used.ammo; runesUsed += used.runes; carriedAt = held;
        }
        const combatEvents = stTick?.combatEvents;
        if (combatEvents?.length) {
            for (const e of seenCombatEv.next(combatEvents)) {
                if (isOwnDamage(e) && e.sourceType === 'other_player' && typeof e.sourceIndex === 'number' && e.sourceIndex >= 0) {
                    recentHitters.set(e.sourceIndex, tickNow);
                }
            }
        }
        const activeGoing = going();
        if (!inFight && !inRescue && activeGoing) wildSurvival.step(tickNow);
        if (pos && o.cohesion) {
            const curSelf = { x: pos.worldX, z: pos.worldZ, combatLevel: pos.combatLevel };
            const nearby = stTick?.nearbyPlayers;
            let hasMultiTarget = false;
            if (nearby?.length) {
                for (let i = 0; i < nearby.length; i++) {
                    const q = nearby[i]!;
                    const qLower = q.name.toLowerCase();
                    if (!(o.targets.has(qLower) || (curInterlopers.size > 0 && curInterlopers.has(qLower)))) continue;
                    if (q.x !== undefined && q.z !== undefined && isMulti(q.x, q.z) && attackable(curSelf, { z: q.z, combatLevel: q.combatLevel })) {
                        hasMultiTarget = true;
                        break;
                    }
                }
            }
            o.cohesion.update(s.name, { x: pos.worldX, z: pos.worldZ, inMulti: isMulti(pos.worldX, pos.worldZ), hasMultiTarget, tick: tickNow });
        }
        const msgs = stTick?.gameMessages;
        if (msgs?.length) {
            for (const m of msgs) { const id = m.observationId ?? m.tick; if (id <= seenMessage) continue; seenMessage = id; if (isGameText(m) && /already under attack|already fighting your opponent/i.test(m.text)) refusedAt = tickNow; }
        }
        if (!inFight && activeGoing) scanKillMessages(tickNow);
        // In a fight, fightPlayer notes the heads after its own message read.
        if (!inFight && stTick) noteHeads(s.client, stTick.nearbyPlayers ?? [], tickNow, heads);
        if (o.dagger && stTick) noteDagger(stTick.nearbyPlayers ?? [], tickNow);
        if (stTick) {
            const clientPlayers = (s.client as { players?: ({ faceEntity?: number; primaryAnim?: number; primaryAnimCycle?: number; primaryAnimFrame?: number } | null)[] } | undefined)?.players;
            skullSeenEvent = observeProvocations({
                guard: skullGuard,
                now: tickNow,
                selfSlot: localPlayerSlot(s.client),
                allies: alliesSet,
                nearbyPlayers: stTick.nearbyPlayers ?? [],
                combatEvents: stTick.combatEvents,
                seenEventId: skullSeenEvent,
                minTick: holdStartTick,
                clientPlayers,
                isAttackAnim: anim => attackStyleOfAnim(anim) !== null,
            });
        }
        flushGround(tickNow, false);
    });
    try {
        await disableAutoRetaliate(s);
        while (going()) {
            const p = me();
            if (!p) { if (!await nextTick(s)) break; continue; }
            if (diedNow(p)) {
                o.log(`[${s.name}] SQUAD died`);
                if (await recover()) continue;
                stats.died = true; break;
            }
            lastTile = { x: p.worldX, z: p.worldZ };
            if (p.hp < prevHp) damagedAt = s.tick();
            prevHp = p.hp;
            // Out of the Wilderness (a walk out, a teleport): to the bank and back to the post.
            if (wildernessLevel(p.worldZ) > 0) enteredWilderness = true;
            if (outTripDue(p.worldZ, enteredWilderness, stats.trips)) {
                enteredWilderness = false;
                await clearSafeZonePrayers(s);
                if (stats.trips >= o.trips) {
                    await disableAutoRetaliate(s);
                    await curePoisonAndEat(s, () => o.exitStopped?.() ?? false, true);
                    await clearSafeZonePrayers(s);
                    if (typeof s.sdk.sendWalk === 'function') void s.sdk.sendWalk(p.worldX, p.worldZ);
                    o.log(`[${s.name}] SQUAD no trips left`);
                    break;
                }
                stats.trips++;
                // The first visit, before any fight, is at the pack that the account logged in with: nothing is banked, so
                // no shark of the pack has to come back from the bank (`fresh`). A restock there asked for the whole pack
                // again after one meal of the eat-up. The member eats to full first (`eatUp`), and the fresh trip fills
                // the slots of the meals from the bank.
                const first = stats.fights === 0 && stats.trips === 1;
                if (first) await eatUp(s, () => o.stopped());
                // Eat up and cure lingering poison first before starting a post-escape return trip.
                else {
                    await curePoisonAndEat(s, () => o.stopped(), false);
                    for (let i = 0; i < 12 && !o.stopped(); i++) {
                        const q = me(), food = s.sdk.getInventory().find(f => f.optionsWithIndex.some(op => /^eat$/i.test(op.text)));
                        const op = food?.optionsWithIndex.find(x => /^eat$/i.test(x.text));
                        if (!q || !food || !op || q.hp >= q.maxHp - 20) break;
                        await s.sdk.sendUseItem(food.slot, op.opIndex);
                        for (let t = 0; t < 3; t++) if (!await nextTick(s)) break;
                    }
                }
                await clearSafeZonePrayers(s);
                const fault = await trip(s, first);
                const after = me();
                if (after && diedNow(after)) { o.log(`[${s.name}] SQUAD died on a bank trip`); if (await recover()) continue; stats.died = true; break; }
                if (fault) { o.log(`[${s.name}] SQUAD bank trip: ${fault}`); break; }
                if (first) {
                    // A member one meal short starts with what it holds; one under the floor stays out of the Wilderness.
                    const held = s.sdk.getInventory().filter(f => f.optionsWithIndex.some(op => /^eat$/i.test(op.text))).length, start = squadStartFood(held, pack.food);
                    if (!start.ok) { o.log(`[${s.name}] SQUAD start: ${held} food held, under the floor of ${start.floor} of ${pack.food}`); break; }
                }
                continue;
            }
            if (walkBack.pile) {
                const pile = walkBack.pile;
                walkBack.pile = null;
                o.log(`[${s.name}] SQUAD walk back met a pile: escape hp=${pile.hp} enemies=${pile.enemies} allies=${pile.allies}`);
                const retreated = await runRescue();
                if (!retreated) { retreatEnded(); break; }
                escapes++;
                continue;
            }
            const now = s.tick();
            for (const [k, until] of skip) if (until <= now) skip.delete(k);
            // The threat radar: each decision is logged with the record of the player that caused it (ThreatWatch). With `act` off it only logs.
            const threat = o.threats?.step(now);
            const protect = threat && o.threats!.act ? protectOf(threat.actions, s.name) : null;
            const threatRetreat = threat && o.threats!.act ? effectiveRetreat(threat.actions, p) : null;
            if (threatRetreat && wildernessLevel(p.worldZ) === 0) {
                // Out of the Wilderness there is nothing to retreat from: the member holds there until the radar clears.
                if (!heldOut) o.log(`[${s.name}] SQUAD threat hold out of the Wilderness: ${threatRetreat}`);
                heldOut = true;
                if (!await nextTick(s)) break;
                continue;
            }
            heldOut = false;
            if (threatRetreat) {
                o.threats!.acted(now);
                o.log(`[${s.name}] SQUAD threat retreat: ${threatRetreat}`);
                const retreated = await runRescue();
                if (!retreated) { retreatEnded(); break; }
                escapes++;
                continue;
            }
            if (threat && o.threats!.act) {
                // A team on a multi-way tile: to the nearest single-way tile (a walk that fails is the retreat), and stay there while it lasts.
                const single = threat.actions.find(a => a.kind === 'single-way') as Extract<typeof threat.actions[number], { kind: 'single-way' }> | undefined;
                if (single) {
                    singleUntil = now + 120;
                    if (needsSingleWayMove(p, single.to) && !fallbackDue()) {
                        o.threats!.acted(now);
                        if (protect && now - holdPrayAt >= 3) { wildSurvival.protectNow(protect, now); holdPrayAt = now; }
                        o.log(`[${s.name}] SQUAD threat single-way: ${single.reason}, to ${single.to.x},${single.to.z}`);
                        let stuckTicks = 0, lastX = p.worldX, lastZ = p.worldZ, checkedTick = s.tick();
                        const walkDist = Math.max(Math.abs(p.worldX - single.to.x), Math.abs(p.worldZ - single.to.z));
                        const walked = await locs.withLocs(() => walkPath(walker, [{ ...single.to, tol: 0 }], {
                            maxTicks: Math.min(20, Math.max(8, walkDist * 2 + 4)),
                            idleMs: 9000,
                            stop: () => {
                                if (!going()) return true;
                                const q = me();
                                if (!q || !isMulti(q.worldX, q.worldZ)) return true;
                                if (fallbackDue() || !!retreatOf(o.threats!.step(s.tick()).actions)) return true;
                                const tNow = s.tick();
                                if (tNow > checkedTick) {
                                    stuckTicks = q.worldX === lastX && q.worldZ === lastZ ? stuckTicks + (tNow - checkedTick) : 0;
                                    lastX = q.worldX; lastZ = q.worldZ; checkedTick = tNow;
                                }
                                return stuckTicks >= 3;
                            },
                        }));
                        const afterWalk = me();
                        if (!walked.ok && (!afterWalk || needsSingleWayMove(afterWalk, single.to))) {
                            o.log(`[${s.name}] SQUAD threat single-way walk failed, retreat`);
                            if (!await runRescue()) { retreatEnded(); break; }
                            escapes++;
                        }
                        continue;
                    }
                }
                // The armour that defends better against the threat's style, from the pack: worn before the next fight, and put back after the threat has been gone for 60 ticks.
            }
            const { plan: fallback, enemyCount, allyCount, volley } = fallbackAction();
            if (fallback !== 'hold' && fallback !== 'out') {
                o.log(`[${s.name}] SQUAD coordinated fallback (${fallback}) hp=${p.hp} enemies=${enemyCount} allies=${allyCount} volley=${volley}`);
                const retreated = await runRescue();
                if (!retreated) { retreatEnded(); break; }
                escapes++;
                continue;
            }
            if (threat && o.threats!.act) {
                if (await swapper.step(s, threat.actions, now, tickOf, o.log)) continue;
            }
            if (o.dagger && lootDue.length) { const bLoot = s.tick(); await runLootDue(); if (s.tick() === bLoot && !await nextTick(s)) break; continue; }
            const view = s.sdk.getState()?.nearbyPlayers ?? [];
            const health = (q: { index: number }) => { const seen = observePlayer(s.client, q.index); return seen && seen.totalHealth > 0 ? seen.health / seen.totalHealth : 1; };
            const stunned = new Set(view.filter(q => observePlayer(s.client, q.index)?.spotanim === STUNNED_SHOVE_SPOTANIM).map(q => q.name.toLowerCase()));
            const self = { x: p.worldX, z: p.worldZ, combatLevel: p.combatLevel };
            // Interlopers (dangerous players that are not the squad's targets) become targets, first: lowest health first among them. When they are dead or gone
            // the squad goes back to its own targets.
            // A peace account (pk-names.ts) is an interloper only after it attacks this account.
            const interlopers = new Set((threat && o.threats!.act ? threat.interlopers : []).filter(n => playerPolicy(n) !== 'peace' || skullGuard.canAttackSafely(n, now)).map(n => n.toLowerCase()));
            if (singleUntil >= 0 && interlopers.size > 0) singleUntil = Math.max(singleUntil, now + 120);
            curInterlopers = interlopers;
            const allTargets = interlopers.size ? new Set([...o.targets, ...interlopers]) : o.targets;
            const aim = o.aim ?? o.post;
            const aimInMulti = isMulti(aim.x, aim.z);
            const livingView = view.filter(q => !isDying(observePlayer(s.client, q.index)));
            const filteredView = o.pull !== false && aimInMulti && now >= singleUntil
                ? livingView.filter(q => !allTargets.has(q.name.toLowerCase()) || !splitFor(p, livingView, q, allTargets))
                : livingView;
            const focusArgs = { view: filteredView, targets: allTargets, priority: daggerPriority(filteredView, interlopers), health, skip: daggerSkip(view, now), me: self, inMulti: isMulti(p.worldX, p.worldZ), preferMulti: aimInMulti && now >= singleUntil, stunned, selfIndex: selfSlotIndex(), memberName: s.name, order: o.order };
            const target = o.focus ? o.focus.pick({ ...focusArgs, now }) : pickSquadFocus(focusArgs);
            if (!target) {
                // No prayer while it waits: an active prayer drains with no fight loop to flick it (in one live meeting
                // our prayer ran out at about tick 730), and the fight loop puts them on again. One input each 3 ticks.
                // A threat that can hit us keeps the protect prayer of its style on (holdProtect), at the cost of the drain.
                // The protect prayer stays on while a target of the squad stands within reach (a skipped gang member next to us) or we took damage
                // in the last 10 ticks (`keepPrayer`). Protect Item stays on while the survival helper keeps it on (`idlePrayersOff`).
                const holdNow = s.tick();
                if (protect) {
                    if (holdNow - holdPrayAt >= 3) { wildSurvival.protectNow(protect, holdNow); holdPrayAt = holdNow; }
                } else if (!keepPrayer({ view, targets: o.targets, now: holdNow, damagedAt, points: s.sdk.getSkill('Prayer')?.level, base: s.sdk.getSkill('Prayer')?.baseLevel }) && holdNow - holdPrayAt >= 3) {
                    const off = idlePrayersOff(s.sdk.getState()?.prayers.activePrayers ?? [], rescueOpts.protectItem());
                    if (off.length) {
                        wildSurvival.holdGuard();
                        for (const i of off) void s.sdk.sendTogglePrayer(i);
                        holdPrayAt = holdNow;
                    }
                }
                const left = o.pickup && p.hp > 65 && !view.some(q => allTargets.has(q.name.toLowerCase())) ? o.drops?.claim(s.name, { x: p.worldX, z: p.worldZ }) : undefined;
                if (left) {
                    const before = s.tick(), stop = () => o.stopped() || fallbackDue() || radarMove() || (me()?.hp ?? 99) <= 65
                        || (s.sdk.getState()?.nearbyPlayers ?? []).some(q => allTargets.has(q.name.toLowerCase()));
                    await locs.withLocs(() => walkPath(walker, [{ x: left.x, z: left.z, tol: 1 }], { maxTicks: 40, idleMs: 9000, stop }));
                    const got = stop() ? {} : await pickUp(s, new Set([...wanted, ...left.kit]), { radius: 3, maxTicks: 60, wait: Math.max(0, DROP_WAIT_TICKS - (o.drops!.clock() - left.tick)), stop });
                    if (stop() && !Object.keys(got).length) left.taken = undefined; // a fight came first: any member may go again
                    for (const [id, n] of Object.entries(got)) stats.picked[id] = (stats.picked[id] ?? 0) + n;
                    o.log(`[${s.name}] SQUAD picks up what ${left.name} lost: ${JSON.stringify(got)}`);
                    if (s.tick() === before && !await nextTick(s)) break;
                    continue;
                }
                // Back to the post between fights.
                // At least a tick each pass: a walk to a step that cannot be reached fails at once.
                if (now >= singleUntil && Math.max(Math.abs(p.worldX - o.post.x), Math.abs(p.worldZ - o.post.z)) > 2) {
                    const stepTarget = { ...o.post };
                    await locs.withLocs(() => walkPath(walker, [{ ...stepTarget, tol: 2 }], { maxTicks: 60, idleMs: 9000, stop: () => {
                        if (!going() || stepTarget.x !== o.post.x || stepTarget.z !== o.post.z || fallbackDue() || radarMove()) return true;
                        const q = me(), curView = s.sdk.getState()?.nearbyPlayers ?? [];
                        if (!q) return false;
                        const curSelf = { x: q.worldX, z: q.worldZ, combatLevel: q.combatLevel };
                        const tNow = s.tick();
                        const cand = pickSquadFocus({ view: curView, targets: allTargets, priority: daggerPriority(curView, interlopers), health, skip: daggerSkip(curView, tNow), me: curSelf, inMulti: isMulti(q.worldX, q.worldZ), preferMulti: aimInMulti && tNow >= singleUntil, stunned, selfIndex: selfSlotIndex() });
                        if (!cand) return false;
                        if (o.pull !== false && splitFor(q, curView, cand, allTargets)) return false;
                        if (o.pull !== false && aimInMulti && tNow >= singleUntil && !isMulti(q.worldX, q.worldZ)) return false;
                        return true;
                    } }));
                }
                if (!await nextTick(s)) break;
                continue;
            }
            // Pull: on a single-way tile with the post multi-way (and within PULL_RANGE tiles), walk on into multi-way and eat on the
            // way instead of fighting there; on a single-way tile the game lets one attacker at a time on each account,
            // so the squad cannot concentrate.
            // The pull aims at the march's goal (`aim`), not its current step, which can be a single-way tile.
            // A stretch of pull is 20 ticks and half a tick a tile of the distance at most, and 60 ticks at the most: an account that cannot get into multi-way
            // (stood on, blocked) fights where it is; one stuck pulling took hits without an answer for hundreds of ticks.
            if (isMulti(p.worldX, p.worldZ)) pullSince = -1;
            if (o.pull && now >= singleUntil && !isMulti(p.worldX, p.worldZ) && isMulti(aim.x, aim.z) && pullDistance(p, aim) <= PULL_RANGE
                && (pullSince < 0 || s.tick() - pullSince < pullTicks(pullDistance(p, aim)))) {
                if (pullSince < 0) pullSince = s.tick();
                const low = () => { const q = me(); return !!q && q.hp < q.maxHp * 0.6; };
                if (low()) {
                    const food = s.sdk.getInventory().find(f => f.optionsWithIndex.some(op => /^eat$/i.test(op.text))), op = food?.optionsWithIndex.find(x => /^eat$/i.test(x.text));
                    if (food && op) { await s.sdk.sendUseItem(food.slot, op.opIndex); if (!await nextTick(s)) break; }
                }
                stats.pulls++;
                await locs.withLocs(() => walkPath(walker, [{ ...aim, tol: 2 }], { maxTicks: 30, idleMs: 9000, stop: () => !going() || low() || fallbackDue() || radarMove() || (() => { const q = me(); return !!q && isMulti(q.worldX, q.worldZ); })() }));
                // At least a tick each pass: a walk that stops at once (low HP with no food) must not spin the loop.
                if (!await nextTick(s)) break;
                continue;
            }
            const began = s.tick();
            stats.fights++;
            const stunShare = o.stunShareFor?.(target.name.toLowerCase());
            const freezeShare = o.freezeShareFor?.(target.name.toLowerCase());
            const focusYield = () => {
                const stNow = s.sdk.getState(), pos = stNow?.player;
                if (!pos) return false;
                const curView = stNow?.nearbyPlayers ?? [];
                const curTarget = curView.find(q => q.name.toLowerCase() === target.name.toLowerCase());
                if (!curTarget) return false;
                const curSeen = observePlayer(s.client, curTarget.index);
                if (curSeen && curSeen.totalHealth > 0 && curSeen.health <= 0) return false;
                if (o.pull !== false && s.tick() > began && splitFor(pos, curView, curTarget, allTargets)) return true;
                if (o.dagger && o.targets.has(target.name.toLowerCase())) {
                    // The hold: the fight stops at the fraction while the target keeps its overhead on, and the attack click ends.
                    if (o.dagger.held(target.name, s.tick())) {
                        o.log(`[${s.name}] SQUAD dagger hold ${target.name}: skulled, overhead on, health ${curSeen && curSeen.totalHealth > 0 ? (curSeen.health / curSeen.totalHealth).toFixed(2) : '-'}`);
                        o.focus?.clear(target.name);
                        cancelAttack(s);
                        return true;
                    }
                    // A target that shows 0 prayer points comes first: a member on another one goes to it when the target
                    // choice would take it.
                    const tNow = s.tick();
                    if (tNow - began >= 2 && drainedSwitch({ current: target.name, watch: o.dagger, targets: o.targets, focus: {
                        view: o.pull !== false && aimInMulti && tNow >= singleUntil ? curView.filter(q => !allTargets.has(q.name.toLowerCase()) || !splitFor(pos, curView, q, allTargets)) : curView,
                        health, skip: daggerSkip(curView, tNow), me: { x: pos.worldX, z: pos.worldZ, combatLevel: pos.combatLevel }, inMulti: isMulti(pos.worldX, pos.worldZ),
                        preferMulti: aimInMulti && tNow >= singleUntil, stunned, priority: daggerPriority(curView, interlopers), selfIndex: selfSlotIndex(),
                    } })) return true;
                }
                if (!o.focus) return false;
                const snap = o.focus.snapshot(s.tick());
                if (!snap || snap.target === target.name.toLowerCase()) return false;
                if (o.dagger && o.targets.has(snap.target) && o.dagger.skipped([snap.target], s.tick()).length) return false;
                const snapTarget = curView.find(q => q.name.toLowerCase() === snap.target);
                if (!snapTarget || !attackable({ z: pos.worldZ, combatLevel: pos.combatLevel }, { z: snapTarget.z, combatLevel: snapTarget.combatLevel })) return false;
                const stunNow = new Set(curView.filter(q => observePlayer(s.client, q.index)?.spotanim === STUNNED_SHOVE_SPOTANIM).map(q => q.name.toLowerCase()));
                return shouldSwitchFocus({
                    inMulti: isMulti(pos.worldX, pos.worldZ),
                    currentName: target.name,
                    currentHp: health(curTarget),
                    currentInMulti: curTarget.x !== undefined && curTarget.z !== undefined ? isMulti(curTarget.x, curTarget.z) : isMulti(pos.worldX, pos.worldZ),
                    focusName: snap.target,
                    focusHp: health(snapTarget),
                    focusInMulti: snap.inMulti,
                    focusStunned: stunNow.has(snap.target) || snap.stunned,
                    elapsedTicks: s.tick() - began,
                });
            };
            const targetInSingle = target.x !== undefined && target.z !== undefined && !isMulti(target.x, target.z);
            const targetKey = target.name.toLowerCase();
            if (!targetFirstBegan.has(targetKey)) targetFirstBegan.set(targetKey, began);
            const singleHold = (now < singleUntil && !isMulti(p.worldX, p.worldZ) && target.x !== undefined && target.z !== undefined && isMulti(target.x, target.z))
                || (o.pull !== false && aimInMulti && now >= singleUntil && isMulti(p.worldX, p.worldZ) && targetInSingle);
            const singleStyles = singleHold ? (['ranged', 'magic'] as const).filter(stName => (o.options.kit[stName]?.length ?? 0) > 0) : [];
            let lastFreezeCastTick = -100, freezePending = false;
            scanKillMessages(began);
            o.focus?.assign(s.name, target.name);
            o.log(`[${s.name}] SQUAD picks ${target.name}`);
            inFight = true;
            const otherTargetsInView = filteredView.some(q => q.name.toLowerCase() !== targetKey && allTargets.has(q.name.toLowerCase()));
            const r = await fightPlayer(s, target.name, {
                ...o.options,
                // fightPlayer reads provokedBy when the never-skull gate is on: under NEVER_SKULL, or on a gang or peace account.
                provokedBy: (name: string) => skullGuard.canAttackSafely(name, s.tick()),
                ...(o.neverSkull ? {
                    neverSkull: true,
                    protectItem: o.options.protectItem === false ? true : o.options.protectItem,
                    onUnexpectedSkull: info => o.log(`[${s.name}] SQUAD NEVER_SKULL VIOLATION at ${info.at.x},${info.at.z} target=${info.target} lostValue=${info.lostValue}`),
                } : {}),
                ...(o.dagger && o.targets.has(targetKey) ? {
                    smiteBurst: () => o.dagger!.smiteReady(targetKey),
                    holdSpecForDrain: () => o.dagger!.holdSpecForDrain(targetKey, s.tick()),
                } : {}),
                ...(otherTargetsInView ? { stopOnDying: true } : {}),
                ...(singleStyles.length ? {
                    rotation: [...singleStyles],
                    chase: false,
                    ...(o.options.spec && o.options.spec.style !== 'ranged' && o.options.spec.style !== 'magic' ? { spec: undefined } : {}),
                } : {}),
                ...(o.threats?.act ? { threatPrayer: () => protectOf(o.threats!.step(s.tick()).actions, s.name) } : {}),
                ...(stunShare ? { stunShare } : {}),
                ...(freezeShare ? { freezeShare } : {}),
                ...(o.burstOnHold !== undefined ? { burstOnHold: o.burstOnHold } : {}),
                ...(o.burstOnStun !== undefined ? { burstOnStun: o.burstOnStun } : {}),
                ...(o.stunSpec ? { stunSpec: o.stunSpec } : {}),
                ...(o.volley ? { volley: o.volley } : {}),
                seenKillKeys, heads,
                onOtherKill: (victim, info) => creditSquadKill(victim, info.text, info.tick),
                allies: o.allies, cap: Math.max(1, o.deadline - s.tick()), stop: () => !going() || refusedAt > began || radarMove() || fallbackDue() || focusYield(),
                log: l => {
                    if (/^PK freeze cast\b/.test(l)) { lastFreezeCastTick = s.tick(); freezePending = true; }
                    else if (/^PK freeze held\b/.test(l)) { if (freezePending && s.tick() - lastFreezeCastTick <= 4) freezesLanded++; freezePending = false; }
                    else if (/^PK freeze missed\b/.test(l)) { freezePending = false; }
                    o.log(`[${s.name}] ${l}`);
                },
            }).finally(() => { inFight = false; o.focus?.unassign(s.name); });
            if (r.unexpectedSkull) {
                const rescued = await runRescue();
                if (!rescued) { retreatEnded(); break; }
                escapes++;
                continue;
            }
            // fightPlayer returns in the tick of the kill message.
            const foughtAt = s.tick(), tileAtEnd = me();
            scanKillMessages(s.tick());
            freezesCast += r.freezes ?? 0;
            if (r.outcome === 'escaped') escapes++;
            const urgentEscape = radarMove() || fallbackDue();
            // The armour that a freeze stripped goes back on (pk.ts rewearStart).
            if (going() && r.outcome !== 'session ended' && !urgentEscape) await rewearStart(s, wornAtStart.map(w => w.id), l => o.log(`[${s.name}] ${l}`));
            if (refusedAt > began) skip.set(targetKey, s.tick() + (targetInSingle ? 20 : 8));
            const gone = !(s.sdk.getState()?.nearbyPlayers ?? []).some(q => q.name.toLowerCase() === targetKey);
            if (r.outcome === 'kill' || gone) { o.focus?.clear(target.name); o.onClearTarget?.(target.name); targetFirstBegan.delete(targetKey); }
            if (r.outcome === 'kill') { stats.kills++; killTicks += r.ticks ?? 0; if (interlopers.has(targetKey)) stats.interlopers = (stats.interlopers ?? 0) + 1; o.dagger?.died(targetKey); skullGuard.recordDeath(targetKey); }
            if (r.receipt) stats.receipts.push(r.receipt);
            const activeInterlopers = o.threats?.act ? o.threats.step(s.tick()).interlopers.length : 0;
            const pickupSkip = !o.pickup ? 'off' : urgentEscape ? 'escape' : s.tick() < singleUntil ? 'single-way' : activeInterlopers > 0 ? `${activeInterlopers} interlopers` : null;
            const killDue = r.outcome === 'kill' && r.receipt ? {
                file: r.receipt, tick: foughtAt, stacks: new Map<string, KillItem>(), pickup: pickupSkip ? `skipped: ${pickupSkip}` : '',
                center: r.targetAt ?? (tileAtEnd ? { x: tileAtEnd.worldX, z: tileAtEnd.worldZ } : { x: 0, z: 0 }),
            } : null;
            let reads = 0;
            if (!pickupSkip && (r.outcome === 'kill' || gone)) {
                const got = await pickUp(s, wanted, { radius: 3, maxTicks: 30, wait: 6, onScan: g => { reads++; if (killDue) noteGround(g, killDue.stacks); }, stop: () => o.stopped() || fallbackDue() || radarMove() || (me()?.hp ?? 99) <= 65 });
                recordKillLoot(r, got);
                for (const [id, n] of Object.entries(got)) stats.picked[id] = (stats.picked[id] ?? 0) + n;
                checkPostLootBank(got);
            }
            // Dagger/weapon-vacuum mode: over single-way ground or interlopers, immediately vacuum ALL enemy weapons within 3 tiles.
            const daggerOnly = !!o.dagger && r.outcome === 'kill' && daggerPickup(pickupSkip) === 'daggers';
            if (daggerOnly) {
                const got = await pickUp(s, ENEMY_WEAPON_IDS, { radius: 3, maxTicks: 20, wait: 6, onScan: g => { reads++; if (killDue) noteGround(g, killDue.stacks); }, stop: () => o.stopped() || fallbackDue() || radarMove() || (me()?.hp ?? 99) <= 65 });
                recordKillLoot(r, got);
                for (const [id, n] of Object.entries(got)) stats.picked[id] = (stats.picked[id] ?? 0) + n;
                checkPostLootBank(got);
                o.log(`[${s.name}] SQUAD weapon pickup over ${pickupSkip}: ${JSON.stringify(got)}`);
            }
            if (postLootBankRequested) {
                postLootBankRequested = false;
                const banked = await runRescue();
                if (!banked) { retreatEnded(); break; }
                escapes++;
                continue;
            }
            if (killDue) {
                if (!pickupSkip) killDue.pickup = reads ? `ran: ${reads} reads` : 'ran: stopped before its first read';
                else if (daggerOnly) killDue.pickup = `ran: daggers only over ${pickupSkip}, ${reads} reads`;
                groundDue.push(killDue);
                flushGround(s.tick(), false);
            }
            if (r.outcome === 'died') { if (await recover()) continue; stats.died = true; break; }
            const qAfter = me();
            if (qAfter && diedNow(qAfter)) { if (await recover()) continue; stats.died = true; break; }
            if (urgentEscape && (s.tick() > began || r.outcome !== 'timeout')) continue;
            // Zero-tick-waste target switch: only wait a tick if fightPlayer consumed 0 ticks.
            if (s.tick() === began && !await nextTick(s)) break;
        }
        const endTile = me();
        if (!stats.died && endTile && wildernessLevel(endTile.worldZ) > 0 && !(o.exitStopped?.() ?? o.stopped())) {
            inRescue = true;
            try {
                const escaped = await locs.withLocs(() => rescue(s, o.log, o.exitStopped ?? o.stopped, false, rescueOpts));
                if (!escaped) retreatEnded();
            } finally {
                inRescue = false;
            }
        }
    } finally {
        const qEnd = me();
        if (!stats.died && qEnd && diedNow(qEnd)) stats.died = true;
        unwatch();
        wildSurvival.release();
        flushGround(s.tick(), true);
        o.cohesion?.remove(s.name);
        if (origSendUseItem) s.sdk.sendUseItem = origSendUseItem;
        if (origDirect) s.direct = origDirect;
    }
    stats.killTicks = killTicks;
    if (minHp !== undefined) stats.minHp = minHp;
    stats.sharksEaten = sharksEaten;
    stats.ammoUsed = ammoUsed; stats.runesUsed = runesUsed; stats.foodEaten = foodEaten;
    stats.karamEaten = karamEaten;
    stats.freezesCast = freezesCast;
    stats.freezesLanded = freezesLanded;
    stats.escapes = escapes;
    return stats;
}

// An account in the Wilderness at the end eats up and walks to the nearer bank (bankNear). `died`: it died on the way (a new
// life, or at the Lumbridge spawn), which the hold's stats did not see; `why`: why a living account is not out.
export async function leaveWilderness(s: Session, diedBefore: boolean): Promise<{ died: boolean; why: string | null }> {
    const me = () => s.sdk.getState()?.player;
    const p = me();
    if (!p) return { died: false, why: 'player state unavailable at squad exit' };
    if (diedBefore || wildernessLevel(p.worldZ) === 0) return { died: false, why: null };
    const life0 = p.lifeId;
    const died = () => { const q = me(); return !!q && ((life0 !== undefined && q.lifeId !== life0) || Math.max(Math.abs(q.worldX - 3222), Math.abs(q.worldZ - 3218)) <= 40); };
    for (let i = 0; i < 12 && !died(); i++) {
        const q = me(), food = s.sdk.getInventory().find(f => f.optionsWithIndex.some(op => /^eat$/i.test(op.text)));
        const op = food?.optionsWithIndex.find(x => /^eat$/i.test(x.text));
        if (!q || !food || !op || q.hp >= q.maxHp - 20) break;
        await s.sdk.sendUseItem(food.slot, op.opIndex);
        for (let t = 0; t < 3; t++) if (!await nextTick(s)) break;
    }
    const exitSurvival = createWildSurvival(s, { eatBelow: 76, comboBelow: 55 });
    const unwatchExit = typeof s.onTick === 'function' ? s.onTick(() => { if (!died()) exitSurvival.step(s.tick()); }) : () => {};
    let r: Awaited<ReturnType<typeof walkPath>> | null = null;
    try {
        r = died() ? null : await walkPath(await sessionWalker(s), [{ ...bankNear(me()?.worldX ?? p.worldX), tol: 2 }], { maxTicks: 400, idleMs: 9000, stop: died });
    } finally {
        unwatchExit();
        exitSurvival.release();
    }
    if (died()) return { died: true, why: 'died walking out of the Wilderness' };
    const q = me();
    return { died: false, why: q && wildernessLevel(q.worldZ) === 0 ? null : `still in the Wilderness at the end: ${r?.detail ?? 'walk stopped'}` };
}

export async function runPkSquadCli(
    args: readonly string[],
    env: Record<string, string | undefined> = process.env,
): Promise<number> {
    const kv = Object.fromEntries(args.filter(a => /^[A-Z_]+=/.test(a)).map(a => [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)]));
    const get = (k: string, d: string) => kv[k] ?? env[k] ?? d;
    env.LOOT_WATCH ??= '0';
    const names = args.filter(a => !/^[A-Z_]+=/.test(a) && !/^\d+$/.test(a));
    const gangSize = Number(get('SQUAD_GANG', '0'));
    const ours = names.slice(0, names.length - gangSize), gangNames = names.slice(names.length - gangSize);
    if (!ours.length) { console.log('RESULT fail usage: bun scripts/pk-squad.ts <account> [<account> ...] [KEY=value ...]'); return 2; }
    if (ours.some(n => MAIN.has(n.toLowerCase()))) { console.log('RESULT fail the main account is not a squad account'); return 2; }
    const [px, pz] = get('POST', `${SQUAD_POST.x},${SQUAD_POST.z}`).split(',').map(Number);
    const post = { x: px!, z: pz! };
    if (wildernessLevel(post.z) === 0 || (!isMulti(post.x, post.z) && get('ALLOW_SINGLE', '0') !== '1')) { console.log(`RESULT fail post ${post.x},${post.z} is not a multi-way Wilderness tile (ALLOW_SINGLE=1 for a single-way one)`); return 2; }
    const targetCount = Number(get('SQUAD_TARGET_COUNT', '-1'));
    const targets = new Set((gangSize ? (targetCount >= 0 ? gangNames.slice(0, targetCount) : gangNames) : get('TARGETS', GANG_ACCOUNTS.join(',')).split(',')).map(t => t.trim().toLowerCase()).filter(Boolean));
    // SQUAD_ORDER=ligma,goondelf,sugma: the kill order by name. On the bench (SQUAD_GANG) a gang name stands for the gang
    // account in its place (GANG order: the bench gang and the clones log in as Goondelf, Ligma, Sugma).
    const squadOrder = get('SQUAD_ORDER', '') ? get('SQUAD_ORDER', '').toLowerCase().split(',').map(t => t.trim()).filter(Boolean)
        .map(t => (gangSize && GANG.includes(t) ? gangNames[GANG.indexOf(t)]?.toLowerCase() ?? t : t)) : undefined;
    if (squadOrder) console.log(`SQUAD order ${squadOrder.join(',')}`);
    // ESCORT_HOLD=1: the escort hold (escort.ts). The squad holds the post to MAX_MINUTES or until the release file exists
    // (ESCORT_RELEASE, default <ESCORT_STATE>.release), also when the gang is out, and writes ESCORT_STATE each ESCORT_EVERY ticks.
    const holdMode = get('ESCORT_HOLD', '0') === '1', escortPath = get('ESCORT_STATE', '');
    if (holdMode && !escortPath) { console.log('RESULT fail ESCORT_HOLD=1 needs ESCORT_STATE=<file>'); return 2; }
    const releasePath = holdMode ? get('ESCORT_RELEASE', escortReleasePath(escortPath, {})) : '';
    let squadServer = '';
    try { squadServer = accountServerBeforeLogin(ours[0]!); } catch (e) { console.log(`RESULT fail no server for ${ours[0]}: ${String(e).replace(/\s+/g, ' ').slice(0, 160)}`); return 2; }
    const runDeaths = { deaths: 0, limit: pvpDeathLimits().perRun };
    if (!isLocalServer(squadServer)) {
        const gate = squadMemoryGate(os.freemem() / 2 ** 30, ours.length);
        if (!gate.ok) { console.log(`RESULT fail host memory: ${(os.freemem() / 2 ** 30).toFixed(1)} GiB free, ${gate.needGB} needed (floor ${FREE_FLOOR_GB} + ${SQUAD_BOT_GB} for each of ${ours.length} accounts)`); return HOST_DEFERRED_EXIT; }
    }
    const ledgerRefusal = pvpDeathRefusal({ accounts: ours, server: squadServer });
    if (ledgerRefusal) { console.log(`RESULT fail died ${ledgerRefusal}`); return 1; }
    const squadStop = isStopFilePresent(undefined, ['.practice/stop-pk-squad']);
    const paused = ours.filter(n => isStopFilePresent(n, ['.practice/stop-pk-squad']));
    if (squadStop || paused.length) { console.log(`RESULT fail stop file present: ${squadStop ? (isStopFilePresent(undefined) ? 'stop-all' : 'stop-pk-squad') : paused.map(n => `stop-${n}`).join(' ')}`); return 2; }
    let fightOverrides: Partial<FightOptions>, threatConfig: ReturnType<typeof threatOptions> | undefined, daggerOptions: ReturnType<typeof daggerOptionsOf>, neverSkull: boolean;
    try {
        neverSkull = neverSkullOf(get, true);
        daggerOptions = daggerOptionsOf(get);
        fightOverrides = squadFightOverrides(get);
        threatConfig = get('SQUAD_THREAT', '0') === '1'
            ? threatOptions(get('SQUAD_THREAT_OPTS', ''), (k, d) => get(k, k === 'SQUAD_THREAT_SINGLE' ? '1.1' : d))
            : undefined;
        sparOptions(get('SQUAD_PROFILE', 'gang-hunter'), get('SQUAD_OPTS', JSON.stringify(SQUAD_OPTS)), {}, 1200);
    } catch (e) { console.log(`RESULT fail ${e instanceof Error ? e.message : e}`); return 2; }
    const { openBot, finish } = await import('../../../core/src/bot');
    let halted: string | undefined;
    // A session that ends with no logout of ours (a dropped connection) stops that account only. openBot's default
    // finishes the process, and in the third live pilot one account's drop logged the other three out in the Wilderness.
    const dropped = new Map<string, string>();
    // RESCUE=1 (default): a member that drops is logged in again at once (`startRescue`), not at the end of the run: the others
    // fight on while it is in the Wilderness without a session.
    let startRescue: (name: string) => void = () => {};
    const { onStop, onSessionEnd } = squadStopHandlers(detail => { halted ??= detail; }, dropped, line => console.log(line), name => startRescue(name));
    let all: Session[];
    if (gangSize > 0) {
        const { tickWaits } = await import('../../../core/src/tick-stream');
        tickWaits.active++;
        try {
            all = await openSquad(names, name => openBot(name, { onStop, onSessionEnd, continueAfterDeath: true, patientClaim: true }), (sessions, detail) => finish(sessions, false, detail));
        } finally {
            tickWaits.active--;
        }
    } else {
        all = await openSquad(names, name => openBot(name, { onStop, onSessionEnd, continueAfterDeath: true, patientClaim: true }), (sessions, detail) => finish(sessions, false, detail));
    }
    const squad = all.slice(0, ours.length).map(squadWorkSession), gang = all.slice(ours.length).map(squadWorkSession);
    const pickup = get('PICKUP', '1') === '1';
    const squadLocs = new Map<Session, BenchLocController>(), gangLocs = new Map<Session, BenchLocController>();
    if (gang.length > 0) {
        for (const s of squad) squadLocs.set(s, configureBenchSession(s, { isGang: false, pickup }));
        for (const g of gang) gangLocs.set(g, configureBenchSession(g, { isGang: true, pickup: false, locs: Number(env.SQUAD_GANG_REPEAT ?? '0') > 0 }));
    }
    const rescuing = new Set<string>(), rescues: Promise<string[]>[] = [];
    startRescue = name => {
        // Only a member of ours: a gang account of the bench that ends its session is no one to rescue.
        if (get('RESCUE', '1') !== '1' || rescuing.has(name) || !ours.includes(name)) return;
        rescuing.add(name);
        rescues.push(rescueDropped([name], all, (n, onStopRescue) => openBot(n, { onStop: onStopRescue, onSessionEnd: (s, detail) => onStopRescue(s, detail) }), line => console.log(line)));
    };
    // Bench: a gang account is out when it died (a new life, or at the Lumbridge spawn) or left the Wilderness.
    const gangLife = new Map(gang.map(g => [g, g.sdk.getState()?.player?.lifeId] as const));
    const gangDead = (g: Session) => { const p = g.sdk.getState()?.player; return !!p && ((gangLife.get(g) !== undefined && p.lifeId !== gangLife.get(g)) || Math.max(Math.abs(p.worldX - 3222), Math.abs(p.worldZ - 3218)) <= 40); };
    // Bench: SQUAD_GANG_REPEAT=<n>: a gang account comes back n times after a death or a walk out of the Wilderness (the live
    // gang comes back to its post): after a death it re-kits from its bank (rekitAfterDeath), then a bank trip restocks the pack
    // it started with and walks back to its first tile. The gang is out when each account has used its returns (or a return
    // failed), and gangDied counts every death.
    const gangRepeat = Math.max(0, Number(env.SQUAD_GANG_REPEAT ?? '0') || 0);
    const gangDeaths = new Map<Session, number>(gang.map(g => [g, 0] as const)), gangDone = new Set<Session>();
    const gangOut = () => gang.length > 0 && (gangRepeat > 0 ? gang.every(g => gangDone.has(g)) : gang.every(g => { const p = g.sdk.getState()?.player; return !p || gangDead(g) || wildernessLevel(p.worldZ) === 0; }));
    let squadDone = false, released = false;
    // A stale release file of an earlier hold would end this one at once.
    if (holdMode) clearEscortRelease(releasePath);
    // Bench: SQUAD_GANG_OUT_GRACE=<ticks> keeps the squad on for that many ticks after the last gang account is out, so the
    // pickup of the last kill runs (default 0: the squad stops in the tick that the gang is out).
    const outGrace = Number(get('SQUAD_GANG_OUT_GRACE', '0'));
    let gangOutAt = -1;
    const gangGone = () => {
        if (!gangOut()) { gangOutAt = -1; return false; }
        if (!(outGrace > 0)) return true;
        const t = squad[0]!.tick();
        if (gangOutAt < 0) gangOutAt = t;
        return t - gangOutAt >= outGrace;
    };
    const stopped = () => squadDone || halted !== undefined || isStopFilePresent(undefined, ['.practice/stop-pk-squad']) || (holdMode ? released : gangGone());
    const deadline = squad[0]!.tick() + Math.round(Number(get('MAX_MINUTES', '30')) * 100);
    const maxKills = Number(get('MAX_KILLS', '0'));
    let kills = 0;
    const rawOpts = get('SQUAD_OPTS', '');
    const explicitOpts = rawOpts ? JSON.parse(rawOpts) as Record<string, unknown> : {};
    const optsJson = rawOpts || JSON.stringify(SQUAD_OPTS);
    const log = (l: string) => console.log(l);
    // Bench: the gang accounts each fight the nearest of ours in view until they walk out (profile ganker-live).
    // SQUAD_GANG_SPLIT=1: gang account i takes our account i (i mod the squad), as the live gang split on the first
    // pilot's walk-in, in place of the nearest of ours.
    // SQUAD_GANG_PREY=<member index>,...: gang account i takes the member that the list names for it (list[i mod its length]),
    // so a bench gang can pick the members that the live gang picked (in the first live squad run it attacked only the two
    // members in dragonhide). It implies the split.
    const preyList = (env.SQUAD_GANG_PREY ?? '').split(',').filter(x => /^\d+$/.test(x)).map(Number);
    const split = env.SQUAD_GANG_SPLIT === '1' || preyList.length > 0;
    const gangRuns = gang.map(async (g, gi) => {
        const preyAt = preyList.length ? preyList[gi % preyList.length]! % squad.length : gi % squad.length;
        const mine = squad[preyAt]!.name.toLowerCase();
        // SQUAD_GANG_KIT=<kit>+<kit>+...: the kit (packages/planner/src/pk-kits.ts) of gang account i is list[i mod its length], and
        // SQUAD_GANG_PROFILE the fight profile of the gang (default ganker-live, the dagger gang). Both turn the gang accounts into
        // the attacker of a bench threat: a mage, a ranger, a pure or a team (research/gang-clones.md, "The attackers").
        const gangKit = (env.SQUAD_GANG_KIT ?? '').split('+').filter(Boolean), kitName = gangKit.length ? gangKit[gi % gangKit.length]! : undefined;
        // SQUAD_GANG_PROFILES=<profile>+<profile>+...: the profile of gang account i, in place of SQUAD_GANG_PROFILE (the three clones
        // take clone-goondelf, clone-ligma and clone-sugma, each from its own record, and an attacker takes attacker-fight).
        const gangProfiles = (env.SQUAD_GANG_PROFILES ?? '').split('+').filter(Boolean);
        const opts = sparOptions(gangProfiles.length ? gangProfiles[gi % gangProfiles.length]! : env.SQUAD_GANG_PROFILE ?? 'ganker-live', env.SPAR_B_OPTS, kitName ? kitSwitches(kitName) : kitFrom(g.sdk.getState()?.equipment ?? [], g.sdk.getState()?.inventory ?? []), 1200, kitName ? kitOptions(kitName) : {});
        // The death line of a gang account: its skull, Protect Item and prayer points in the last tick before the respawn.
        // death.rs2 pvp_death_lose_items reads %pk_skull and %prayer8 in the tick of the kill message, 4 ticks after the
        // Hitpoints reach 0, and the respawn follows in that tick (fight.ts `PK died` gives the loop's intent, not the varp).
        // `fight`: the ticks in combat with prayer points left, and of those the ticks with Protect Item off and with no
        // overhead protect prayer on, and the longest run of ticks with no overhead.
        let lastAlive: { tick: number; skull: boolean | null; item: boolean; points: number; hp: number } | null = null, deathLogged = false, gangDied = false;
        const fight = { ticks: 0, itemOff: 0, overheadOff: 0, overheadRun: 0, longestOverheadOff: 0 };
        const unwatchGang = g.onTick(() => {
            if (deathLogged) return;
            const stG = g.sdk.getState(), q = stG?.player;
            if (!q) return;
            if (gangDead(g)) {
                deathLogged = true;
                gangDeaths.set(g, (gangDeaths.get(g) ?? 0) + 1);
                log(`SQUAD gang ${g.name} died: ${lastAlive ? `skull=${lastAlive.skull ? 1 : 0} protectItem=${lastAlive.item ? 1 : 0} prayer=${lastAlive.points} at tick ${lastAlive.tick}` : 'no view'} fight=${fight.ticks} itemOff=${fight.itemOff} overheadOff=${fight.overheadOff} longestOverheadOff=${fight.longestOverheadOff}`);
                return;
            }
            const active = stG?.prayers?.activePrayers ?? [], points = stG?.prayers?.prayerPoints ?? -1;
            lastAlive = { tick: g.tick(), skull: ownSkull(g.client), item: !!active[PRAYER.item], points, hp: q.hp };
            if (q.hp > 0 && points > 0 && q.combat?.inCombat) {
                fight.ticks++;
                if (!active[PRAYER.item]) fight.itemOff++;
                if (![PRAYER.magic, PRAYER.missiles, PRAYER.melee].some(p => active[p])) { fight.overheadOff++; fight.overheadRun++; fight.longestOverheadOff = Math.max(fight.longestOverheadOff, fight.overheadRun); }
                else fight.overheadRun = 0;
            }
        });
        // SQUAD_GANG_PRAYER=<points>: before its first fight each gang account holds its prayers on until it has at most that
        // many prayer points, and the engine drains them (prayer.rs2 prayer_drain: the counter gains the sum of the drain
        // effects x5 each 5 ticks, a point goes per 60 + 2 x the prayer bonus). It does not hunt while it drains; a hit on it
        // ends the drain at the points it has. The bench of a gang account that comes to the squad after other fights.
        const drainTo = Number(env.SQUAD_GANG_PRAYER ?? '-1');
        let draining = Number.isFinite(drainTo) && drainTo >= 0, drainPrayAt = -10;
        if (draining) log(`SQUAD gang ${g.name} drains its prayer to ${drainTo} points`);
        const st0 = g.sdk.getState(), p0 = st0?.player;
        const gangPack = packOf(st0?.inventory ?? [], st0?.equipment ?? [], { minArrows: MIN_TRIP_ARROWS, minRunes: true });
        const gangKitNow = kitFrom(st0?.equipment ?? [], st0?.inventory ?? []), gangWorn = (st0?.equipment ?? []).map(e => ({ id: e.id, count: e.count }));
        const gangHome = p0 ? { x: p0.worldX, z: p0.worldZ } : GANG_HOME;
        for (let life = 0; ; life++) {
            while (!stopped() && g.tick() < deadline) {
                const me = g.sdk.getState()?.player;
                if (!me || wildernessLevel(me.worldZ) === 0) break;
                if (draining) {
                    const prayers = g.sdk.getState()?.prayers, points = prayers?.prayerPoints ?? 0;
                    if (points <= drainTo || me.hp < me.maxHp) {
                        draining = false;
                        log(`SQUAD gang ${g.name} drain end: ${points} prayer points${me.hp < me.maxHp ? ` (hit at ${me.hp} HP)` : ''}`);
                        for (const [i, on] of (prayers?.activePrayers ?? []).entries()) if (on) void g.sdk.sendTogglePrayer(i);
                        // The fight loop reads the prayers of the next tick.
                        if (!await nextTick(g)) break;
                        continue;
                    } else {
                        // One input each 3 ticks: a toggle sent again before the client shows the first one turns it off.
                        if (g.tick() - drainPrayAt >= 3) { drainPrayAt = g.tick(); for (const p of GANG_DRAIN_PRAYERS) if (!prayers?.activePrayers?.[p]) void g.sdk.sendTogglePrayer(p); }
                        if (!await nextTick(g)) break;
                        continue;
                    }
                }
                const seenOurs = (g.sdk.getState()?.nearbyPlayers ?? []).filter(q => ours.some(n => n.toLowerCase() === q.name.toLowerCase())).sort((a, b) => a.distance - b.distance);
                const prey = split ? seenOurs.find(q => q.name.toLowerCase() === mine) ?? seenOurs[0] : seenOurs[0];
                if (!prey) {
                    // SQUAD_GANG_HUNT=1: like the live gang, which the world feed takes to its target (it met the first live
                    // pilot 30 tiles from the post), it walks toward the nearest of ours in the Wilderness.
                    if (env.SQUAD_GANG_HUNT === '1' && g.tick() % 4 === 0) {
                        const far = (split ? [squad[preyAt]!] : squad).map(q => q.sdk.getState()?.player).filter((q): q is NonNullable<typeof q> => !!q && wildernessLevel(q.worldZ) > 0)
                            .sort((a, b) => Math.max(Math.abs(a.worldX - me.worldX), Math.abs(a.worldZ - me.worldZ)) - Math.max(Math.abs(b.worldX - me.worldX), Math.abs(b.worldZ - me.worldZ)))[0];
                        if (far) void g.sdk.sendWalk(far.worldX, far.worldZ);
                    }
                    if (!await nextTick(g)) break; continue;
                }
                const r = await fightPlayer(g, prey.name, { ...opts, allies: gangNames.filter(n => n !== g.name).map(n => n.toLowerCase()), cap: Math.max(1, deadline - g.tick()), stop: stopped });
                if (r.outcome === 'died') gangDied = true;
                if (r.outcome === 'died' || r.outcome === 'escaped') break;
                if (!await nextTick(g)) break;
            }
            // A death respawns 4 ticks after the Hitpoints reach 0: the death line waits for it.
            for (let i = 0; i < 10 && !deathLogged && (gangDied || (g.sdk.getState()?.player?.hp ?? 1) <= 0); i++) if (!await nextTick(g)) break;
            if (life >= gangRepeat || stopped() || g.tick() >= deadline) break;
            // The return: a dead account re-kits at the bank, then the bank trip restocks the starting pack and walks back.
            const lastTile = (() => { const q = g.sdk.getState()?.player; return q ? { x: q.worldX, z: q.worldZ } : null; })();
            if (gangDied) {
                const rec = await (gangLocs.get(g) ?? PASSTHROUGH_LOCS).withLocs(() => rekitAfterDeath(g, { lifeBefore: gangLife.get(g), diedNear: lastTile, wornAtStart: gangWorn, stop: () => stopped() || g.tick() >= deadline, log: l => log(`[${g.name}] ${l}`), bank: GANG_REKIT_BANK }));
                if (rec.rekit !== 'ok') { log(`SQUAD gang ${g.name} no return: ${rec.rekit}`); break; }
                gangLife.set(g, rec.lifeAfter ?? gangLife.get(g));
            }
            // A walk out at a few Hitpoints with no food meets ground that the walk refuses (the skeletons at the edge): the
            // account waits for its Hitpoints to come back (1 a minute, 100 ticks) and tries again, up to 6 times.
            let fault: string | null = null;
            for (let tries = 0; tries < 6; tries++) {
                fault = await (gangLocs.get(g) ?? PASSTHROUGH_LOCS).withLocs(() => bankTrip(EDGEVILLE_BANK, gangHome, gangPack, gangKitNow, () => stopped() || g.tick() >= deadline, { eaten: 0 }, { log: l => log(`[${g.name}] SQUAD gang ${l}`) })(g));
                if (!fault || !/walk danger/.test(fault) || stopped()) break;
                for (let t = 0; t < 100 && !stopped(); t++) if (!await nextTick(g)) break;
            }
            if (fault) { log(`SQUAD gang ${g.name} no return: ${fault}`); break; }
            log(`SQUAD gang ${g.name} returns (${life + 1} of ${gangRepeat})`);
            gangDied = false; deathLogged = false; lastAlive = null;
            fight.ticks = 0; fight.itemOff = 0; fight.overheadOff = 0; fight.overheadRun = 0; fight.longestOverheadOff = 0;
        }
        gangDone.add(g);
        unwatchGang();
    });
    // The march: the post moves in steps of STEP tiles (default 12) toward its goal, and on to the next step only when
    // every account stands within 4 tiles of the step's tile, or after 60 ticks there. The squad then meets an attacker
    // together: in the first live pilot the gang met the accounts strung out on the walk from Edgeville (about 250 HP
    // lost a kill), and on the bench a squad that went straight to the gang lost about 81 HP a kill, 48 marching.
    const step = Number(get('STEP', '12')), aim = { ...post }, tripping = new Set<string>(), finished = new Set<string>();
    const initialOutside = squad.filter(q => wildernessLevel(q.sdk.getState()?.player?.worldZ ?? 0) === 0);
    const useRally = get('MARCH', '1') === '1' && get('RALLY', '1') === '1' && initialOutside.length > 0;
    const bankAtStart = bankNear(aim.x);
    const rallyWaiters = new Set(initialOutside.map(q => q.name));
    const ralliedSet = new Set<string>();
    const rallyMaxDist = initialOutside.reduce((mx, q) => {
        const p = q.sdk.getState()?.player;
        return p ? Math.max(mx, Math.max(Math.abs(p.worldX - bankAtStart.x), Math.abs(p.worldZ - bankAtStart.z))) : mx;
    }, 0);
    const rallyTimeoutTicks = Math.min(1200, Math.max(120, Math.round(rallyMaxDist * 1.6) + 80));
    let rallied = !useRally, rallyWaitStart = -1;
    let route: { x: number; z: number }[] = [], stepAt = 0;
    const centroid = (preferWilderness = false, customExempt?: ReadonlySet<string>) => {
        const exempt = customExempt ?? new Set([...dropped.keys(), ...tripping, ...finished]);
        return activeCentroid(
            squad.map(q => { const p = q.sdk.getState()?.player; return { name: q.name, at: p ? { x: p.worldX, z: p.worldZ } : undefined }; }),
            exempt,
            preferWilderness,
        ) ?? bankAtStart;
    };
    const march = (to: { x: number; z: number }, fromRallied = false) => {
        aim.x = to.x; aim.z = to.z;
        const from = fromRallied && ralliedSet.size
            ? centroid(false, new Set(squad.map(q => q.name).filter(n => !ralliedSet.has(n))))
            : centroid(wildernessLevel(to.z) > 0 && squad.some(q => !dropped.has(q.name) && !finished.has(q.name) && wildernessLevel(q.sdk.getState()?.player?.worldZ ?? 0) > 0));
        route = marchPlan(from, to, step);
        const next = route.shift() ?? to;
        post.x = next.x; post.z = next.z; stepAt = Math.max(...squad.map(s => s.tick()));
        log(`SQUAD march to ${to.x},${to.z} in ${route.length + 1} steps: ${[next, ...route].map(r => `${r.x},${r.z}`).join(' ')}`);
    };
    const tryReleaseRally = (tick: number): boolean => {
        if (rallied) return true;
        const missing = [...rallyWaiters].filter(n => !ralliedSet.has(n) && !dropped.has(n) && !finished.has(n));
        const timedOut = rallyWaitStart >= 0 && tick - rallyWaitStart >= rallyTimeoutTicks;
        if (missing.length > 0 && !timedOut) return false;
        rallied = true;
        const readyNames = [...ralliedSet];
        log(`SQUAD rallied ${readyNames.length}/${rallyWaiters.size} (${readyNames.join(',')})${timedOut && missing.length ? ` timeout waiting for ${missing.join(',')}` : ''}`);
        const c = centroid(false, ralliedSet.size ? new Set(squad.map(q => q.name).filter(n => !ralliedSet.has(n))) : undefined);
        if (Math.max(Math.abs(c.x - aim.x), Math.abs(c.z - aim.z)) > step) march({ ...aim }, true);
        return true;
    };
    const unwatchMarch = watchSquadTicks(squad, name => dropped.has(name), tick => {
        tryReleaseRally(tick);
        if (!route.length) return;
        // Every member within 4 tiles of the step, but a dropped one and one on a later trip: a member still at the bank outside the
        // Wilderness counted as close, and the first walkers went in alone.
        const close = marchClose(squad.map(q => { const p = q.sdk.getState()?.player; return { name: q.name, at: p ? { x: p.worldX, z: p.worldZ } : undefined }; }), post,
            new Set([...dropped.keys(), ...tripping, ...finished]));
        const stepLimit = post.z <= 3519 ? 180 : 60;
        if (!close && tick - stepAt < stepLimit) return;
        const next = route.shift()!;
        post.x = next.x; post.z = next.z; stepAt = tick;
        log(`SQUAD march step ${next.x},${next.z} at tick ${tick}${close ? '' : ` (waited ${stepLimit} ticks)`}`);
    });
    // FOLLOW=1: with no target in view of any of ours for FOLLOW_WAIT ticks (default 30), the squad marches to the
    // meeting tile by the targets that the world feed shows (meetTile), at Wilderness level MAX_WILD or less (default 20).
    let closeRadar: (() => void) | undefined, unwatchRadar: (() => void) | undefined, unwatchFollow: (() => void) | undefined;
    if (get('FOLLOW', '0') === '1') {
        const radar = new Radar(), maxWild = Number(get('MAX_WILD', '20')), wait = Number(get('FOLLOW_WAIT', '30'));
        if (gang.length) unwatchRadar = watchSquadTicks(squad, name => dropped.has(name), tick => radar.accept({ t: 'roster', k: tick, p: gang.flatMap((g, i) => { const q = g.sdk.getState()?.player; return q ? [[i, g.name, q.worldX, q.worldZ, 0, q.combatLevel] as [number, string, number, number, number, number]] : []; }) }));
        else closeRadar = connectRadar(accountServer(squad[0]!.name), radar);
        let unseen = 0, lastFollowReplan = -1;
        unwatchFollow = watchSquadTicks(squad, name => dropped.has(name), tick => {
            const seen = squad.some(s => (s.sdk.getState()?.nearbyPlayers ?? []).some(q => targets.has(q.name.toLowerCase())));
            unseen = seen ? 0 : unseen + 1;
            if (process.env.FOLLOW_TRACE === '1' && tick % 100 === 0) log(`SQUAD follow trace unseen=${unseen} fresh=${radar.fresh()} tracks=${radar.tracks.size}`);
            if (unseen < wait || tick % 10 !== 0) return;
            const where = radar.fresh() ? [...radar.tracks.values()].filter(t => targets.has(t.name.toLowerCase()) && wildernessLevel(t.z) > 0) : [];
            let tile = meetTile(where, maxWild);
            if (!tile && get('SCOUT_INTEL', '1') === '1') {
                const lead = squad.find(q => !dropped.has(q.name) && q.sdk.getState()?.player)?.sdk.getState()?.player;
                const intelPick = lead ? pickScoutTargetForSquad({ me: { x: lead.worldX, z: lead.worldZ, combat: lead.combatLevel }, intel: readScoutIntel(), maxWild, friends: new Set(ours.map(n => n.toLowerCase())) }) : null;
                if (intelPick) {
                    targets.add(intelPick.target.toLowerCase());
                    tile = { x: intelPick.x, z: intelPick.z };
                    log(`SQUAD follow scout intel: ${intelPick.target} at ${intelPick.x},${intelPick.z} (multi=${intelPick.multi}) from ${intelPick.scout}`);
                }
            }
            if (!tile || !shouldFollowReplan({ rallied, routePending: route.length > 0, currentAim: aim, nextTile: tile, tick, lastReplanTick: lastFollowReplan })) return;
            lastFollowReplan = tick;
            if (where.length) log(`SQUAD follow: targets at ${where.map(t => `${t.name} ${t.x},${t.z}`).join(' ')}`);
            march(tile);
        });
    }
    // Bench: SQUAD_DROP_AT=<ticks> closes the first account's session at that tick, as a dropped connection.
    const dropAt = Number(env.SQUAD_DROP_AT ?? 0);
    if (dropAt > 0) { const first = squad[0]!, start = first.tick(); let done = false; squad[1 % squad.length]!.onTick(() => { if (!done && first.tick() - start >= dropAt) { done = true; void first.close(); } }); }
    // Our accounts walk to the post first once any mainland rally finishes.
    if (rallied && get('MARCH', '1') === '1') {
        const c = centroid();
        if (Math.max(Math.abs(c.x - post.x), Math.abs(c.z - post.z)) > step) march({ ...post });
    }
    const squadHasSpear = squad.some(s => [...(s.sdk.getState()?.equipment ?? []), ...(s.sdk.getState()?.inventory ?? [])].some(i => /^dragon spear/i.test(i.name)));
    const spearLock = get('SPEAR_LOCK', squadHasSpear ? '1' : '0') === '1';
    const freezeShares = new Map<string, NonNullable<FightOptions['freezeShare']>>();
    // SQUAD_FREEZE_SHARE=1: the squad shares one freeze clock for each target (2-tick stagger proved optimal on Sweep E1/E2),
    // so members do not pile Entangle on the same tick while quickly re-casting on splashes.
    const freezeShareFor = (t: string) => {
        const key = t.toLowerCase();
        let share = freezeShares.get(key);
        if (!share) { share = { clock: () => squad[0]!.tick(), until: -1, stagger: Number(get('SQUAD_FREEZE_STAGGER', '2')) }; freezeShares.set(key, share); }
        return share;
    };
    const stunShares = new Map<string, NonNullable<FightOptions['stunShare']>>();
    const stunShareFor = (t: string) => {
        const key = t.toLowerCase();
        let share = stunShares.get(key);
        if (!share) { share = { clock: () => squad[0]!.tick(), until: -1, stunnedUntil: -1, overlap: 1 }; stunShares.set(key, share); }
        return share;
    };
    // SQUAD_THREAT=1: the threat radar (scripts/pk-threat.ts) reads every member's view and the world feed, logs each threat and decision,
    // and records each attacker. SQUAD_THREAT_ACT=0 only logs and records. The targets of the squad are expected: they get a protect prayer but no retreat (SQUAD_THREAT_EXPECTED=0: a target is a stranger too, for a bench whose attackers are also the targets).
    let closeThreatRadar: (() => void) | undefined, threats: ThreatWatch | undefined;
    if (get('SQUAD_THREAT', '0') === '1') {
        const radar = new Radar();
        if (!gang.length) closeThreatRadar = connectRadar(squadServer, radar);
        const to = threatConfig!;
        threats = new ThreatWatch({ sessions: () => squad, server: squadServer, friends: new Set(ours.map(n => n.toLowerCase())), radar, log, act: to.act, cooldown: to.cooldown, odds: to.odds,
            decide: { expected: to.expectedTargets ? targets : new Set<string>() } });
    }
    const tankList = (env.SQUAD_TANK ?? '').split(',').filter(x => /^[0-9]+$/.test(x)).map(Number);
    // SQUAD_SKULLED=<member index>,...: the listed members fight with no never-skull guard (they take a skull to hit any target,
    // in the SQUAD_ORDER), the others keep it. A gang that splits one account onto each of ours leaves the members past the
    // gang's size with no attacker, and so with no fight under the guard (research/gang-clones.md "Focus fire and the kill order").
    const skulledList = get('SQUAD_SKULLED', '').split(',').filter(x => /^[0-9]+$/.test(x)).map(Number);
    const dagger = daggerOptions ? createDaggerWatch(daggerOptions) : undefined;
    if (daggerOptions) log(`SQUAD dagger mode: ${JSON.stringify(daggerOptions)}`);
    const sharedFocus = createSquadFocus();
    const sharedCohesion = createSquadCohesion();
    const useFreezeShare = get('SQUAD_FREEZE_SHARE', ours.length >= 2 ? '1' : '0') === '1';
    const useBurstHold = get('SQUAD_BURST_HOLD', '0') === '1';
    const volleys = new Map<string, VolleyState>();
    const useVolley = get('SQUAD_VOLLEY', '0') === '1';
    const volleyMembers = Math.min(ours.length, Math.max(2, Number(get('SQUAD_VOLLEY_MEMBERS', '2'))));
    const volleyWindow = Math.max(1, Number(get('SQUAD_VOLLEY_WINDOW', '2')));
    const volleyBelowRaw = get('SQUAD_VOLLEY_BELOW', '');
    const volleyBelow = volleyBelowRaw !== '' ? Number(volleyBelowRaw) : undefined;
    if (volleyBelow !== undefined && (!Number.isFinite(volleyBelow) || volleyBelow <= 0 || volleyBelow > 1)) {
        throw new Error(`SQUAD_VOLLEY_BELOW must be in (0, 1], got ${volleyBelowRaw}`);
    }
    const specBelowRaw = get('SQUAD_SPEC_BELOW', '');
    const specBelowOverride = specBelowRaw !== '' ? Number(specBelowRaw) : undefined;
    if (specBelowOverride !== undefined && (!Number.isFinite(specBelowOverride) || specBelowOverride <= 0 || specBelowOverride > 1)) {
        throw new Error(`SQUAD_SPEC_BELOW must be in (0, 1], got ${specBelowRaw}`);
    }
    const squadVolley: FightOptions['volley'] = useVolley ? {
        state: (t: string) => volleys.get(t) ?? (volleys.set(t, newVolley()), volleys.get(t)!),
        members: volleyMembers,
        window: volleyWindow,
        clock: () => squad[0]!.tick(),
        ...(volleyBelow !== undefined ? { below: volleyBelow } : {}),
    } : undefined;
    const memberDrops = new MemberDrops(() => squad[0]!.tick());
    const waitForRally = async (member: Session, holdStopped: () => boolean) => {
        if (rallyWaitStart < 0) rallyWaitStart = member.tick();
        while (!tryReleaseRally(member.tick()) && !holdStopped() && !stopped() && !dropped.has(member.name)) {
            if (!await nextTick(member)) break;
        }
    };
    const explicitRotation = Object.prototype.hasOwnProperty.call(explicitOpts, 'rotation');
    // The escort state: each tick the gang accounts in the view of a member and the release file, each ESCORT_EVERY ticks a write.
    // The world feed gives where a gang account is out of view (on the bench the gang sessions feed it, as FOLLOW=1 does).
    const escort = holdMode ? createEscortTracker([...targets], { minSquad: Number(get('ESCORT_MIN_SQUAD', String(ESCORT_MIN_SQUAD))) }) : undefined;
    let unwatchEscort: (() => void) | undefined, closeEscortRadar: (() => void) | undefined, unwatchEscortRadar: (() => void) | undefined;
    const escortRadar = new Radar();
    const writeEscort = (tick: number, holding: boolean) => {
        if (!escort) return;
        const alive = squad.filter(q => { const p = q.sdk.getState()?.player; return !dropped.has(q.name) && !finished.has(q.name) && !!p && p.hp > 0 && wildernessLevel(p.worldZ) > 0; }).length;
        try {
            writeEscortState(escortPath, escort.state({ at: Date.now(), tick, post: { ...post }, squad: { size: squad.length, alive }, kills, holding,
                radar: { fresh: escortRadar.fresh(), at: name => { const t = escortRadar.tracks.get(name); return t ? { x: t.x, z: t.z } : null; } } }));
        } catch (error) { log(`SQUAD escort state write failed: ${String(error)}`); }
    };
    if (escort) {
        if (gang.length) unwatchEscortRadar = watchSquadTicks(squad, name => dropped.has(name), tick => escortRadar.accept({ t: 'roster', k: tick, p: gang.flatMap((g, i) => { const q = g.sdk.getState()?.player; return q ? [[i, g.name, q.worldX, q.worldZ, 0, q.combatLevel] as [number, string, number, number, number, number]] : []; }) }));
        else closeEscortRadar = connectRadar(squadServer, escortRadar);
        const every = Math.max(1, Number(get('ESCORT_EVERY', String(ESCORT_EVERY_TICKS))));
        unwatchEscort = watchSquadTicks(squad, name => dropped.has(name), tick => {
            released ||= escortReleased(releasePath);
            for (const q of squad) {
                if (dropped.has(q.name)) continue;
                for (const p of q.sdk.getState()?.nearbyPlayers ?? []) if (targets.has(p.name.toLowerCase())) escort.sight(p.name, p.x, p.z, tick, 'view');
            }
            if (tick % every === 0) writeEscort(tick, escortHolding(stopped(), tick, deadline));
        });
        writeEscort(squad[0]!.tick(), true);
        log(`SQUAD escort hold: state ${escortPath}, release ${releasePath}`);
    }
    const results = await Promise.all(squad.map(s => {
        const stNow = s.sdk.getState();
        const kit = kitFrom(stNow?.equipment ?? [], stNow?.inventory ?? []);
        const stunSpec = defaultStunSpec(kit);
        if (neverSkull && stNow) {
            const riskCheck = assessZeroRiskKit([...stNow.equipment, ...stNow.inventory], { cost: itemCostOf, nameOf: id => getObjNames().get(id), requireProtectItem: true });
            log(`[${s.name}] SQUAD never-skull=1 ${riskCheck.summary}`);
        }
        const memberOpts = {
            ...SQUAD_OPTS,
            ...squadEliteDefaults(stNow?.skills ?? [], stNow?.inventory ?? []),
            ...(neverSkull ? { protectItem: true, zeroDrainFlick: true } : {}),
            ...explicitOpts,
            ...(specBelowOverride !== undefined ? { specBelow: specBelowOverride } : {}),
        };
        const baseOpts = sparOptions(get('SQUAD_PROFILE', 'gang-hunter'), JSON.stringify(memberOpts), kit, 1200);
        return hold(s, {
            targets, post, threats, ...(dagger ? { dagger } : {}), neverSkull: neverSkull && !skulledList.includes(squad.indexOf(s)), focus: sharedFocus, cohesion: sharedCohesion, useRally, onRallyReady: name => { ralliedSet.add(name); }, waitForRally,
            // SQUAD_TANK=<member index>,...: the tank lock (bench only): the listed members hold melee and every other member holds
            // ranged. A gang account prays against the weapon of the member it faces (live run 3), so the faced member's melee turns
            // draw Protect from Melee and the bow shots of the others meet no overhead.
            options: { ...baseOpts, ...squadKitFightDefaults(stNow?.equipment ?? [], stNow?.inventory ?? [], baseOpts, undefined, explicitRotation), ...fightOverrides, ...(tankList.length ? { rotation: [tankList.includes(squad.indexOf(s)) ? 'melee' as const : 'ranged' as const] } : {}) },
            ...(useFreezeShare ? { freezeShareFor, burstOnHold: useBurstHold } : {}),
            ...(spearLock ? { stunShareFor, burstOnStun: true, ...(stunSpec && !defaultSpec(kit)?.stun ? { stunSpec } : {}) } : {}),
            ...(squadVolley ? { volley: squadVolley, onClearTarget: (t: string) => { volleys.delete(t.toLowerCase()); } } : {}),
            allies: ours.filter(n => n !== s.name).map(n => n.toLowerCase()), pickup, pull: get('PULL', '1') === '1', tripping, order: squadOrder, aim, trips: Number(get('TRIPS', '10')), maxDeaths: maxDeathsOf(get('SQUAD_MAX_DEATHS', '1'), 1), run: runDeaths,
            locs: squadLocs.get(s), drops: memberDrops,
            onDeath: near => { recordPvpDeath({ account: s.name, server: squadServer, at: Date.now(), script: 'scripts/pk-squad.ts', near }); }, deadline,
            stopped: () => stopped() || dropped.has(s.name) || isStopFilePresent(s.name), exitStopped: () => halted !== undefined || dropped.has(s.name) || isStopFilePresent(s.name, ['.practice/stop-pk-squad']), killsLeft: () => !maxKills || kills < maxKills, log: l => { if (isKillLine(l)) { kills++; const victim = killLineVictim(l); if (victim) escort?.kill(victim, s.tick()); } log(l); },
        }).finally(() => { finished.add(s.name); });
    }));
    squadDone = true;
    // The last write says the hold ended, so a route that waits at its entry does not go in.
    unwatchEscort?.(); unwatchEscortRadar?.(); closeEscortRadar?.();
    writeEscort(Math.max(...squad.map(s => s.tick())), false);
    await Promise.all(gangRuns);
    unwatchMarch(); unwatchRadar?.(); unwatchFollow?.();
    closeRadar?.(); closeThreatRadar?.();
    // Live: no account logs out in the Wilderness. The deadline or a stop can end an account's hold mid-fight with
    // its food gone, and a later login on that tile met a PKer: live, KnightRider logged out at the post with 4 HP and
    // died 31 ticks into its next session, skulled, with its whole kit.
    // A dropped account has no session to walk; its rescue (started when it dropped) logs it in again.
    const stranded: string[] = [];
    if (!gang.length) await Promise.all(squad.map(async (s, i) => { if (dropped.has(s.name)) return; const out = await leaveWilderness(s, results[i]!.died); if (out.died) results[i]!.died = true; if (out.why) { log(`[${s.name}] SQUAD ${out.why}`); stranded.push(s.name); } }));
    for (const r of results) console.log(`SQUAD ${JSON.stringify(r)}`);
    console.log(`SQUAD_METRICS ${JSON.stringify(squadMetrics(results))}`);
    const picked: Record<string, number> = {};
    for (const r of results) for (const [id, n] of Object.entries(r.picked)) picked[id] = (picked[id] ?? 0) + n;
    const weaponLoot = summarizeWeaponLoot(picked, id => getObjNames().get(id));
    if (weaponLoot.totalWeapons > 0) log(`SQUAD_WEAPONS_LOOTED total=${weaponLoot.totalWeapons} ${JSON.stringify(weaponLoot.weapons)}`);
    const sum = (f: (r: SquadStats) => number) => results.reduce((n, r) => n + f(r), 0);
    // RESCUE=1 (default): each dropped account logs in again, eats, and leaves the Wilderness by Camelot Teleport
    // (Wilderness 20 or less, runes held) or a walk to the Edgeville bank; one it cannot get out the RESULT names.
    if (get('RESCUE', '1') === '1') { for (const name of dropped.keys()) startRescue(name); stranded.push(...(await Promise.all(rescues)).flat()); }
    else stranded.push(...dropped.keys());
    const end = squadEnd({ accounts: results.length, kills: sum(r => r.kills), gangDied: gang.length ? (gangRepeat > 0 ? [...gangDeaths.values()].reduce((n, d) => n + d, 0) : gang.filter(gangDead).length) : undefined, deaths: results.filter(r => r.died).length,
        taken: sum(r => r.taken), trips: sum(r => r.trips), fights: sum(r => r.fights), picked, dropped: [...dropped.keys()], stranded, halted, rekits: results.reduce((n, r) => n + r.rekits, 0), ...(threats ? { interlopers: results.reduce((n, r) => n + (r.interlopers ?? 0), 0) } : {}), receiptProof: killReceiptProof(results.flatMap(r => r.receipts)), diedAccounts: results.filter(r => r.died).map(r => r.name), hold: holdMode });
    await settleKillFeed();
    if (gang.length) await settleBenchLogout(all.filter(s => !dropped.has(s.name)));
    await finish(all, end.ok, end.detail);
    return end.ok ? 0 : 1;
}

// The Wilderness bone yard (3200-3285, 3720-3755, Wilderness level 26 to 29): 40 bones that lie there and come back. The
// account takes a bone, buries it where it stands and runs to the next one. World spawns keep Iron Man status
// (rs-sdk Obj.ironmanReasonFor: a respawning item has no disqualify reason).
import { XP_RATE } from '../../../core/src/content-facts';
import { combatToken, siteToken } from '../../../core/src/site-census';
import { CONTESTED_WORD, waitOfflineText } from '../../../core/src/wait-offline';

export interface YardSpawn { x: number; z: number; id: number; xp: number; respawn: number }

export const BONE_YARD = { minX: 3200, maxX: 3285, minZ: 3720, maxZ: 3755 } as const;

/** The plain bones. Demon Slayer takes 25 of them for Traiborn's key. */
export const PLAIN_BONES = 526;

/** Prayer XP and respawn ticks (bones.obj bone_exp and respawnrate, 100 by default) of the bones in the yard. */
const YARD_BONES: Readonly<Record<number, { xp: number; respawn: number }>> = {
    [PLAIN_BONES]: { xp: 4.5 * XP_RATE, respawn: 100 },
    532: { xp: 15 * XP_RATE, respawn: 50 },
};

export function boneYardSpawns(spawns: ReadonlyMap<number, readonly { x: number; z: number; level: number }[]>): YardSpawn[] {
    return Object.entries(YARD_BONES).flatMap(([id, bone]) => (spawns.get(Number(id)) ?? [])
        .filter(t => t.level === 0 && t.x >= BONE_YARD.minX && t.x <= BONE_YARD.maxX && t.z >= BONE_YARD.minZ && t.z <= BONE_YARD.maxZ)
        .map(t => ({ x: t.x, z: t.z, id: Number(id), ...bone })));
}

/** The Prayer XP short of the goal, for each wanted bone, at which the pack starts to keep plain bones. */
const KEEP_FROM_XP = 300;
/**
 * The plain bones that stay in the pack now, of the `keep` that a later quest takes. They come last, so the pack is light for
 * most of the time: 25 bones take about 56 ticks more, against 428 and 1,296 for a chicken pen (hosted run 51764915080). One
 * slot stays free for the next burial until `shortXp` is 0.
 */
export const bonesToKeep = (keep: number, shortXp: number): number =>
    shortXp <= 0 ? keep : shortXp <= keep * KEEP_FROM_XP ? Math.max(0, keep - 1) : 0;

/**
 * The meals of a trip, the best food first and then the next kinds: the bank can hold one tuna and many salmon. The kept
 * bones come last (bonesToKeep) and take the slots of meals that are left (mealToDrop), so they take no meal off the kit.
 */
export function yardMeals(owned: Readonly<Record<number, number>>, foods: readonly number[], slots: number): { id: number; amount: number }[] {
    const out: { id: number; amount: number }[] = [];
    for (const id of foods) {
        const amount = Math.min(owned[id] ?? 0, slots);
        if (amount > 0) { out.push({ id, amount }); slots -= amount; }
    }
    return out;
}
/** The meal that makes room for the next bone in a full pack: the last kind of `foods` that the pack holds. */
export const mealToDrop = <T extends { id: number }>(pack: readonly T[], foods: readonly number[], packSlots: number): T | undefined =>
    pack.length < packSlots ? undefined : [...foods].reverse().map(id => pack.find(i => i.id === id)).find(Boolean);

/** Each of the 34 plain bones is back within 100 ticks. A trip at its Prayer level that gets none for so long leaves the rest to the quest. */
const KEEP_WAIT_TICKS = 100;
export const keepWaitOver = (shortXp: number, ticksWithoutBone: number): boolean => shortXp <= 0 && ticksWithoutBone >= KEEP_WAIT_TICKS;

/** How far from the yard another player still counts as a visitor, and how long after its last sight nothing is taken. */
const VISITOR_MARGIN = 16;
export const VISITOR_CLEAR_MS = 60_000;

/** The logged-out wait for a player who can attack, before the census of the site holds the login (gateRerunLogin). */
const HUNTER_OFFLINE_TICKS = 75;
/** A killer reads the same feed, so it comes to the yard after the account. The trip goes on after the wait. `combat` is
 *  the level of the account: the census counts the players who can attack it. */
export const yardHunterError = (players: readonly string[], combat: number): string =>
    `bone-yard: ${players.join(',')} near the yard ${waitOfflineText(HUNTER_OFFLINE_TICKS)} ${CONTESTED_WORD} ${combatToken(combat)} ${siteToken('bone-yard')}`;

/**
 * Other players in the yard, from the world feed. A bone that another player dropped on a spawn tile ends Iron Man status
 * when it is taken, and while the spawn itself is gone the pile looks like the spawn. World.addObj shows such a drop to all
 * players after 100 ticks (objRevealTicks), and by then the spawn is back (100 ticks at most). So 100 ticks (40 s) after the
 * last visitor each foreign bone lies beside its spawn, and the account takes no bone from a tile with two piles.
 */
export class YardVisitors {
    private blockedAt: number;
    /** `startMs` counts as a sight: a visitor can have left just before the first frame. */
    constructor(startMs: number, private readonly own: string) { this.blockedAt = startMs; }
    accept(players: Iterable<{ name: string; x: number; z: number }>, nowMs: number): void {
        for (const p of players) {
            if (p.name.toLowerCase() === this.own.toLowerCase()) continue;
            if (p.x >= BONE_YARD.minX - VISITOR_MARGIN && p.x <= BONE_YARD.maxX + VISITOR_MARGIN
                && p.z >= BONE_YARD.minZ - VISITOR_MARGIN && p.z <= BONE_YARD.maxZ + VISITOR_MARGIN) { this.blockedAt = nowMs; return; }
        }
    }
    /** `fresh`: the feed gave a frame a short time ago. Without one nobody can say that the yard is empty. */
    clear(nowMs: number, fresh: boolean): boolean {
        if (!fresh) this.blockedAt = nowMs;
        return nowMs - this.blockedAt >= VISITOR_CLEAR_MS;
    }
}

/** Input ticks that a bury takes (bury_bone.rs2 p_delay(0)), and the tick on which the server takes the next click. */
const BURY_TICKS = 2;

const tiles = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

/** The search ends a tour after this many ticks, and holds this many tours and next bones at each step. */
const TOUR_TICKS = 60, TOURS = 40, NEXT_BONES = 8;

/**
 * The spawn to run to: the first one of the tour of about 60 ticks that gives the most Prayer XP a tick. `due[i]` is the
 * tick on which spawn i is up, `speed` is in tiles a tick, and `scale` is the live cut of a respawn. Returns -1 without spawns.
 */
export function nextYardBone(spawns: readonly YardSpawn[], due: readonly number[], at: { x: number; z: number }, now: number, speed: number, scale = 1): number {
    type Tour = { at: { x: number; z: number }; t: number; xp: number; first: number; due: readonly number[] };
    let tours: Tour[] = [{ at, t: now, xp: 0, first: -1, due }], best = { rate: -1, first: -1 };
    while (tours.length) {
        const next: Tour[] = [];
        for (const tour of tours) {
            const near = spawns.map((spawn, i) => ({ i, got: Math.max(tour.t + Math.ceil(tiles(tour.at, spawn) / speed), tour.due[i] ?? 0) }))
                .sort((a, b) => spawns[b.i]!.xp / (b.got + BURY_TICKS - tour.t) - spawns[a.i]!.xp / (a.got + BURY_TICKS - tour.t)).slice(0, NEXT_BONES);
            for (const { i, got } of near) {
                const spawn = spawns[i]!, t = got + BURY_TICKS, xp = tour.xp + spawn.xp, first = tour.first < 0 ? i : tour.first;
                if (t - now >= TOUR_TICKS) { if (xp / (t - now) > best.rate) best = { rate: xp / (t - now), first }; continue; }
                next.push({ at: spawn, t, xp, first, due: tour.due.map((d, k) => (k === i ? got + Math.round(spawn.respawn * scale) : d)) });
            }
        }
        const rate = (tour: Tour) => tour.xp / (tour.t - now + BURY_TICKS), seen = new Set<string>();
        tours = next.sort((a, b) => rate(b) - rate(a)).filter(tour => {
            const key = `${tour.at.x},${tour.at.z},${tour.t},${tour.xp}`;
            return !seen.has(key) && !!seen.add(key);
        }).slice(0, TOURS);
    }
    return best.first;
}

/** The view of a client on ground items (StateCollector scans 15 tiles), one tile less for the step of this tick. */
const VIEW_TILES = 14;
/** How long a spawn that should be up, and is not, is left alone before the next look. */
const RECHECK_TICKS = 6;

/**
 * What the account knows of each spawn. The live server cuts a respawn by its player count
 * (World.scaleByPlayerCount), so the cut is learned from the spawns that come back in view.
 */
export class YardWatch {
    readonly due: number[];
    private readonly takenAt: (number | undefined)[];
    private readonly seenGone: boolean[];
    scale = 0.7;
    constructor(readonly spawns: readonly YardSpawn[]) {
        this.due = spawns.map(() => 0);
        this.takenAt = spawns.map(() => undefined);
        this.seenGone = spawns.map(() => false);
    }
    /** `up` tells whether the item lies on that tile now. */
    observe(at: { x: number; z: number }, now: number, up: (spawn: YardSpawn) => boolean): void {
        this.spawns.forEach((spawn, i) => {
            if (tiles(at, spawn) > VIEW_TILES) { this.seenGone[i] = false; return; }
            if (up(spawn)) {
                const taken = this.takenAt[i];
                if (taken !== undefined && this.seenGone[i]) this.scale = Math.min(1, Math.max(0.3, (now - taken) / spawn.respawn));
                this.takenAt[i] = undefined; this.seenGone[i] = false;
                this.due[i] = now;
            } else {
                this.seenGone[i] = true;
                if (this.due[i]! <= now) this.due[i] = now + RECHECK_TICKS;
            }
        });
    }
    /** The pickup of spawn i gave no bone: leave it for a few ticks. */
    missed(i: number, now: number): void { this.due[i] = now + RECHECK_TICKS; }
    taken(i: number, now: number): void {
        this.takenAt[i] = now; this.seenGone[i] = true;
        this.due[i] = now + Math.round(this.spawns[i]!.respawn * this.scale);
    }
}
